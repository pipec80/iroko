import { describe, it, expect, vi, beforeEach } from 'vitest';
import ExcelJS from 'exceljs';

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  createClient: vi.fn(),
  role: 'member' as string | null,
  roleError: null as { message: string } | null,
  storageUpload: vi.fn(),
  createSignedUrl: vi.fn(),
  storageList: vi.fn(),
  storageRemove: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient.mockResolvedValue({
    auth: { getClaims: mocks.getClaims },
    storage: {
      from: () => ({
        upload: mocks.storageUpload,
        createSignedUrl: mocks.createSignedUrl,
        list: mocks.storageList,
        remove: mocks.storageRemove,
      }),
    },
    rpc: (fn: string, args: unknown) =>
      fn === 'get_my_account_role' ?
        Promise.resolve({ data: mocks.role, error: mocks.roleError })
      : mocks.rpc(fn, args),
  }),
}));

vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    SUPABASE_SECRET_KEY: 'test-key',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-anon-key',
  },
}));

vi.mock('@/config/app.config', () => ({
  appConfig: { features: { verticals: { robot: true } } },
}));

import { appConfig } from '@/config/app.config';
import { MAX_UPLOAD_BYTES } from '@/lib/validation/upload-limits';
import { uploadRobotConfigAction, getDownloadUrl } from '../robot-config';

// ─── Helpers ────────────────────────────────────────────────────────────────

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ACCOUNT_ID = 'acct-uuid-1';
const PREV = {};

type SheetRows = Record<string, Array<Record<string, unknown>>>;

/** Construye un .xlsx real en memoria — el parseo del action se prueba de verdad. */
async function makeXlsxFile(
  sheets: SheetRows,
  name = 'config.xlsx',
  type = XLSX_MIME,
): Promise<File> {
  const wb = new ExcelJS.Workbook();
  for (const [sheetName, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(sheetName);
    if (rows.length > 0) {
      const headers = Object.keys(rows[0] ?? {});
      ws.addRow(headers);
      for (const row of rows) {
        ws.addRow(headers.map((h) => row[h] ?? null));
      }
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new File([buffer as ArrayBuffer], name, { type });
}

const validSheets: SheetRows = {
  Rutinas: [
    {
      Hora: 10 / 24,
      Tipo: 'Medicación',
      Descripcion: 'Pastilla azul',
      Mensaje: 'Hora de tu pastilla',
    },
    { Hora: '08:30', Tipo: 'Ejercicio', Descripcion: 'Caminata', Mensaje: 'A caminar' },
  ],
  Contactos: [{ Nombre: 'Ana', Relacion: 'Hija', Telefono: 56912345678, Prioridad: 2 }],
  Memoria: [{ Entidad: 'Mascota', Nombre: 'Firulais', Dato: 'Perro de la familia' }],
};

function makeUploadForm(file?: File): FormData {
  const fd = new FormData();
  if (file) fd.set('file', file);
  return fd;
}

function mockAuthenticated() {
  mocks.getClaims.mockResolvedValue({
    data: {
      claims: { sub: 'user-uuid-1', app_metadata: { account_id: ACCOUNT_ID, role: 'member' } },
    },
  });
}

// ─── uploadRobotConfigAction ─────────────────────────────────────────────────

describe('uploadRobotConfigAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appConfig.features.verticals.robot = true;
    mocks.role = 'member';
    mocks.roleError = null;
    mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'signed' }, error: null });
    mockAuthenticated();
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.storageList.mockResolvedValue({ data: [], error: null });
    mocks.storageRemove.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ error: null });
  });

  it('denies a valid upload when disabled before creating a client or parsing', async () => {
    appConfig.features.verticals.robot = false;
    const file = await makeXlsxFile(validSheets);
    const form = makeUploadForm(file);
    const readField = vi.spyOn(form, 'get');
    const result = await uploadRobotConfigAction(PREV, form);
    expect(result).toEqual({ error: 'module_disabled' });
    expect(readField).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.storageUpload).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(['viewer', null])(
    'denies upload for live role %s despite authenticated claims',
    async (role) => {
      mocks.role = role;
      const result = await uploadRobotConfigAction(
        PREV,
        makeUploadForm(await makeXlsxFile(validSheets)),
      );
      expect(result).toEqual({ error: 'not_authorized' });
      expect(mocks.storageUpload).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.storageList).not.toHaveBeenCalled();
      expect(mocks.storageRemove).not.toHaveBeenCalled();
    },
  );

  it.each(['owner', 'admin', 'member'])('allows upload for live editor %s', async (role) => {
    mocks.role = role;
    expect(
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets))),
    ).toEqual({ success: true });
  });

  it('fails closed when the live role lookup fails', async () => {
    mocks.roleError = { message: 'unavailable' };
    expect(
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets))),
    ).toEqual({ error: 'not_authorized' });
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  describe('security validation (OWASP)', () => {
    it('returns no_file when the field is missing', async () => {
      const result = await uploadRobotConfigAction(PREV, makeUploadForm());
      expect(result.error).toBe('no_file');
    });

    it('rejects files with a non-xlsx MIME type', async () => {
      const file = await makeXlsxFile(validSheets, 'config.xlsx', 'text/csv');
      const result = await uploadRobotConfigAction(PREV, makeUploadForm(file));
      expect(result.error).toBe('invalid_type');
    });

    it('rejects correct MIME with a non-.xlsx extension (double-extension trick)', async () => {
      const file = await makeXlsxFile(validSheets, 'config.xlsx.exe');
      const result = await uploadRobotConfigAction(PREV, makeUploadForm(file));
      expect(result.error).toBe('invalid_extension');
    });

    it('rejects files over the shared upload ceiling', async () => {
      const big = new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], 'config.xlsx', {
        type: XLSX_MIME,
      });
      const result = await uploadRobotConfigAction(PREV, makeUploadForm(big));
      expect(result.error).toBe('file_too_large');
    });

    it('returns not_authenticated when claims are missing', async () => {
      mocks.getClaims.mockResolvedValue({ data: null });
      const result = await uploadRobotConfigAction(
        PREV,
        makeUploadForm(await makeXlsxFile(validSheets)),
      );
      expect(result.error).toBe('not_authenticated');
      expect(mocks.storageUpload).not.toHaveBeenCalled();
    });
  });

  /** Pulls the args object passed to replace_robot_config. */
  function rpcArgs() {
    const call = mocks.rpc.mock.calls.find(([fn]) => fn === 'replace_robot_config');
    return call?.[1] as {
      p_account_id: string;
      p_routines: Array<Record<string, unknown>>;
      p_contacts: Array<Record<string, unknown>>;
      p_memories: Array<Record<string, unknown>>;
    };
  }

  describe('parsing', () => {
    it('reports which required sheets are missing', async () => {
      const file = await makeXlsxFile({ Rutinas: validSheets['Rutinas'] ?? [] });
      const result = await uploadRobotConfigAction(PREV, makeUploadForm(file));
      expect(result.error).toContain('missing_sheets');
      expect(result.error).toContain('Contactos');
      expect(result.error).toContain('Memoria');
    });

    it('converts Excel time fractions and keeps text times as-is', async () => {
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets)));

      expect(rpcArgs().p_routines).toEqual([
        expect.objectContaining({ time: '10:00:00', activity_type: 'Medicación' }),
        expect.objectContaining({ time: '08:30', activity_type: 'Ejercicio' }),
      ]);
    });

    it('coerces contact phone to string and applies fallbacks for empty cells', async () => {
      const sheets: SheetRows = {
        ...validSheets,
        Contactos: [{ Telefono: 56911112222 }],
      };
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(sheets)));

      expect(rpcArgs().p_contacts).toEqual([
        expect.objectContaining({ name: 'Desconocido', phone: '56911112222', priority: 1 }),
      ]);
    });
  });

  describe('persistence', () => {
    it('returns upload_failed when the storage backup fails — nothing is parsed', async () => {
      mocks.storageUpload.mockResolvedValue({ error: { message: 'bucket unavailable' } });
      const result = await uploadRobotConfigAction(
        PREV,
        makeUploadForm(await makeXlsxFile(validSheets)),
      );
      expect(result.error).toBe('upload_failed');
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('stores the original under the account folder with a random name', async () => {
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets)));
      const [path] = mocks.storageUpload.mock.calls[0] ?? [];
      expect(path).toMatch(new RegExp(`^${ACCOUNT_ID}/[0-9a-f-]{36}\\.xlsx$`));
    });

    it('replaces data atomically via the account-scoped RPC (single transaction)', async () => {
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets)));
      expect(mocks.rpc).toHaveBeenCalledWith(
        'replace_robot_config',
        expect.objectContaining({ p_account_id: ACCOUNT_ID }),
      );
    });

    it('returns processing_failed when the RPC errors — no DB detail leaked', async () => {
      mocks.rpc.mockResolvedValue({ error: new Error('violates foreign key') });
      const result = await uploadRobotConfigAction(
        PREV,
        makeUploadForm(await makeXlsxFile(validSheets)),
      );
      expect(result.error).toBe('processing_failed');
    });

    it('returns success with routines, contacts and memories in the RPC payload', async () => {
      const result = await uploadRobotConfigAction(
        PREV,
        makeUploadForm(await makeXlsxFile(validSheets)),
      );
      expect(result.success).toBe(true);
      const args = rpcArgs();
      expect(args.p_routines).toHaveLength(2);
      expect(args.p_contacts).toHaveLength(1);
      expect(args.p_memories).toHaveLength(1);
    });

    describe('when saving fails after the upload', () => {
      it.each<{ failure: string; error: string; arrange: () => Promise<File> }>([
        {
          failure: 'the RPC returns an error',
          error: 'processing_failed',
          arrange: () => {
            mocks.rpc.mockResolvedValue({ error: { message: 'violates foreign key' } });
            return makeXlsxFile(validSheets);
          },
        },
        {
          failure: 'the RPC throws',
          error: 'processing_failed',
          arrange: () => {
            mocks.rpc.mockRejectedValue(new Error('connection reset'));
            return makeXlsxFile(validSheets);
          },
        },
        {
          failure: 'the workbook cannot be parsed',
          error: 'processing_failed',
          arrange: () =>
            Promise.resolve(new File(['not a workbook'], 'config.xlsx', { type: XLSX_MIME })),
        },
        {
          failure: 'required sheets are missing',
          error: 'missing_sheets: Contactos, Memoria',
          arrange: () => makeXlsxFile({ Rutinas: validSheets['Rutinas'] ?? [] }),
        },
      ])('removes only the new file when $failure', async ({ error, arrange }) => {
        mocks.storageList.mockResolvedValue({ data: [{ name: 'previous.xlsx' }], error: null });
        const file = await arrange();

        expect(await uploadRobotConfigAction(PREV, makeUploadForm(file))).toEqual({ error });

        const uploadedPath = mocks.storageUpload.mock.calls[0]?.[0] as string;
        expect(mocks.storageRemove.mock.calls).toEqual([[[uploadedPath]]]);
      });

      it.each([
        ['returns an error', () => Promise.resolve({ error: { message: 'storage down' } })],
        ['throws', () => Promise.reject(new Error('storage down'))],
      ])('keeps the original error when the cleanup %s', async (_case, remove) => {
        mocks.rpc.mockResolvedValue({ error: { message: 'violates foreign key' } });
        mocks.storageRemove.mockImplementation(remove);

        expect(
          await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets))),
        ).toEqual({ error: 'processing_failed' });
        expect(mocks.storageRemove).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps the new file when the config was applied but pruning throws', async () => {
      mocks.storageList.mockRejectedValue(new Error('storage down'));

      expect(
        await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets))),
      ).toEqual({ success: true });
      expect(mocks.storageRemove).not.toHaveBeenCalled();
    });

    it('prunes stale uploads, keeping the just-stored file', async () => {
      const [uploadPath] = [`${ACCOUNT_ID}/new.xlsx`];
      mocks.storageUpload.mockImplementation((p: string) => {
        void p;
        return Promise.resolve({ error: null });
      });
      mocks.storageList.mockResolvedValue({
        data: [{ name: 'old-1.xlsx' }, { name: 'old-2.xlsx' }],
        error: null,
      });
      // capture the real generated path
      await uploadRobotConfigAction(PREV, makeUploadForm(await makeXlsxFile(validSheets)));
      const generatedPath = (mocks.storageUpload.mock.calls[0]?.[0] as string) ?? uploadPath;
      const keepName = generatedPath.split('/').pop();
      expect(mocks.storageRemove).toHaveBeenCalledWith(
        expect.not.arrayContaining([`${ACCOUNT_ID}/${keepName}`]),
      );
      expect(mocks.storageRemove).toHaveBeenCalledWith([
        `${ACCOUNT_ID}/old-1.xlsx`,
        `${ACCOUNT_ID}/old-2.xlsx`,
      ]);
    });
  });
});

// ─── getDownloadUrl ──────────────────────────────────────────────────────────

describe('getDownloadUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appConfig.features.verticals.robot = true;
    mocks.role = 'member';
    mocks.roleError = null;
    mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'signed' }, error: null });
    mockAuthenticated();
  });

  it('denies downloads when disabled without creating a client', async () => {
    appConfig.features.verticals.robot = false;
    expect(await getDownloadUrl(`${ACCOUNT_ID}/file.xlsx`)).toEqual({ error: 'module_disabled' });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.createSignedUrl).not.toHaveBeenCalled();
  });

  it('denies downloads for a removed membership', async () => {
    mocks.role = null;
    expect(await getDownloadUrl(`${ACCOUNT_ID}/file.xlsx`)).toEqual({ error: 'not_authorized' });
    expect(mocks.createSignedUrl).not.toHaveBeenCalled();
  });

  it('allows viewers to download their own files', async () => {
    mocks.role = 'viewer';
    mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'signed' }, error: null });
    expect(await getDownloadUrl(`${ACCOUNT_ID}/file.xlsx`)).toEqual({ url: 'signed' });
  });

  it('returns not_authenticated when claims are missing', async () => {
    mocks.getClaims.mockResolvedValue({ data: null });
    const result = await getDownloadUrl(`${ACCOUNT_ID}/file.xlsx`);
    expect(result.error).toBe('not_authenticated');
  });

  it('rejects paths belonging to another account (IDOR guard)', async () => {
    const result = await getDownloadUrl('other-account/file.xlsx');
    expect(result.error).toBe('unauthorized');
    expect(mocks.createSignedUrl).not.toHaveBeenCalled();
  });

  it('returns failed_to_generate_url when signing fails', async () => {
    mocks.createSignedUrl.mockResolvedValue({ data: null, error: { message: 'not found' } });
    const result = await getDownloadUrl(`${ACCOUNT_ID}/file.xlsx`);
    expect(result.error).toBe('failed_to_generate_url');
  });

  it('returns a short-lived signed URL for own files', async () => {
    mocks.createSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://storage/signed?token=abc' },
      error: null,
    });
    const result = await getDownloadUrl(`${ACCOUNT_ID}/file.xlsx`);
    expect(result.url).toBe('https://storage/signed?token=abc');
    expect(mocks.createSignedUrl).toHaveBeenCalledWith(`${ACCOUNT_ID}/file.xlsx`, 60);
  });
});
