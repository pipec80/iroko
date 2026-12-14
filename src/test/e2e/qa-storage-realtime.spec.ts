import { requireUserUuid } from '../local-auth-cleanup';
import { test, expect } from './fixtures/auth';
import { selectValidFile } from './file-selection';
import {
  createConfirmedUser,
  createTeamViaUi,
  deleteUserById,
  execSqlAsPostgres,
  fetchInvitationLinkTo,
  loginViaUi,
  querySqlAsPostgres,
  SUPABASE_URL,
} from './helpers';

/**
 * QA de tres features implementadas pero nunca probadas end-to-end: avatar,
 * notificaciones en tiempo real y presence. No se construye nada nuevo, solo
 * se verifica que lo que existe funciona de verdad (Plan 009 / PR 7).
 *
 * Pre-reqs: `supabase start` on :54321 + servidor Next en :3000, MAILPIT_URL
 * seteada para el test de notificaciones (reusa el flujo de invitación).
 * Escriben datos — NO llevan @smoke.
 */

// Un PNG 1x1 válido, sin necesidad de un fixture binario en el repo.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

test.describe('QA — avatar', () => {
  test.setTimeout(60_000);

  test('should reject invalid selections and persist two successive avatar uploads', async ({
    authenticatedPage: page,
    request,
  }) => {
    await page.goto('/es/dashboard/account?tab=security');
    await page.waitForURL(/\/es\/dashboard\/account/);

    const email = await page
      .locator('strong')
      .filter({ hasText: /^e2e\+settings\+/ })
      .textContent();
    if (!email || !/^e2e\+settings\+\d+@saasboilerplate\.local$/.test(email)) {
      throw new Error('Expected the owned authenticated fixture');
    }
    const userId = querySqlAsPostgres(`SELECT id FROM auth.users WHERE email='${email}'`);
    if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error('Owned avatar user missing');
    await page.goto('/es/dashboard/account?tab=profile');
    const avatarForm = page.getByTestId('avatar-form');
    const submitButton = avatarForm.locator('button[type="submit"]');
    try {
      await selectValidFile(avatarForm.locator('input[name="avatar"]'), submitButton, {
        name: 'valid-before-invalid.png',
        mimeType: 'image/png',
        buffer: TINY_PNG,
      });
      await avatarForm.locator('input[name="avatar"]').setInputFiles({
        name: 'invalid.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('not an image'),
      });
      await expect(avatarForm.getByRole('alert')).toContainText('Formato no permitido.');
      await expect(submitButton).toBeDisabled();
      await avatarForm.locator('input[name="avatar"]').setInputFiles({
        name: 'oversized.png',
        mimeType: 'image/png',
        buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
      });
      await expect(avatarForm.getByRole('alert')).toContainText('El archivo supera los 2 MB.');
      await expect(submitButton).toBeDisabled();

      const boundaryImage = Buffer.concat([
        TINY_PNG,
        Buffer.alloc(2 * 1024 * 1024 - TINY_PNG.length),
      ]);
      await selectValidFile(avatarForm.locator('input[name="avatar"]'), submitButton, {
        name: 'avatar.png',
        mimeType: 'image/png',
        buffer: boundaryImage,
      });

      await submitButton.click();

      await expect(page.getByText('Foto actualizada.')).toBeVisible({ timeout: 15_000 });

      // Keep this form mounted for both equal success codes. A reload here
      // would conceal a stale action-state/selection bug on the second upload.
      await expect(submitButton).toBeDisabled();
      await expect(avatarForm.locator('input[name="avatar"]')).toHaveValue('');
      const avatarImg = page.locator('img[alt="avatar"]');
      await expect(avatarImg).toBeVisible();
      // The mounted form may keep its blob preview after a successful save.
      // Read the owned persisted object directly; reload is checked after both saves.
      const firstPath = querySqlAsPostgres(
        `SELECT avatar_url FROM public.profiles WHERE id='${userId}'`,
      );
      expect(firstPath).toMatch(new RegExp(`^avatars/${userId}/avatar-[a-f0-9-]+\\.png$`));
      const boundaryStored = await request.get(
        `${SUPABASE_URL}/storage/v1/object/public/${firstPath}`,
      );
      expect(boundaryStored.ok()).toBe(true);
      expect(await boundaryStored.body()).toEqual(boundaryImage);
      const secondBytes = Buffer.concat([TINY_PNG, Buffer.from('second-upload')]);
      await selectValidFile(avatarForm.locator('input[name="avatar"]'), submitButton, {
        name: 'second.png',
        mimeType: 'image/png',
        buffer: secondBytes,
      });
      await expect(avatarForm.getByRole('status')).toHaveCount(0);
      await submitButton.click();
      await expect(avatarForm.getByRole('status')).toContainText('Foto actualizada.');
      await expect(submitButton).toBeDisabled();
      await expect(avatarForm.locator('input[name="avatar"]')).toHaveValue('');
      await expect(submitButton).toBeDisabled();
      await page.reload();
      const source = await page.locator('img[alt="avatar"]').getAttribute('src');
      if (!source) throw new Error('Persisted avatar URL missing');
      const avatarUrl = new URL(source, page.url());
      expect(['localhost', '127.0.0.1']).toContain(avatarUrl.hostname);
      expect(avatarUrl.pathname).not.toContain(firstPath);
      expect(avatarUrl.pathname).toMatch(new RegExp(`/avatars/${userId}/avatar-[a-f0-9-]+\\.png$`));
      const stored = await request.get(avatarUrl.href);
      expect(stored.ok()).toBe(true);
      expect(await stored.body()).toEqual(secondBytes);
    } finally {
      const serviceKey = process.env.SUPABASE_SECRET_KEY ?? '';
      const names = querySqlAsPostgres(
        `SELECT name FROM storage.objects WHERE bucket_id='avatars' AND name LIKE '${userId}/avatar-%'`,
      )
        .split(/\r?\n/)
        .filter(Boolean);
      const cleanup = await request.delete(`${SUPABASE_URL}/storage/v1/object/avatars`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        data: { prefixes: names },
      });
      expect(cleanup.ok(), 'owned avatar bytes cleanup').toBe(true);
    }
  });
});

test.describe('QA — notifications realtime', () => {
  test.setTimeout(120_000);

  test('should notify the inviter without a page reload when the invite is accepted', async ({
    authenticatedPage: page,
    request,
    browser,
  }) => {
    const serviceKey = process.env.SUPABASE_SECRET_KEY ?? '';
    const stamp = Date.now();
    const teamName = `Equipo Notif ${stamp}`;
    const inviteeEmail = `e2e+notif-invitee+${stamp}@saasboilerplate.local`;
    const password = 'TestPass123!';

    await createTeamViaUi(page, teamName);
    const bell = page.getByRole('button', { name: 'Notificaciones' });

    await page.goto('/es/dashboard/members');
    await page.waitForURL(/\/es\/dashboard\/members/);
    await page.getByRole('button', { name: /invitar miembro/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.locator('textarea[name="emails"]').fill(inviteeEmail);
    await page.getByRole('button', { name: /enviar invitación/i }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 15_000 });

    const invitationLink = await fetchInvitationLinkTo(request, inviteeEmail);

    const inviteeId = requireUserUuid(
      await createConfirmedUser(request, inviteeEmail, password, serviceKey),
    );
    execSqlAsPostgres(
      `UPDATE public.profiles SET onboarding_completed = true WHERE id = '${inviteeId}'`,
    );

    const inviteeContext = await browser.newContext();
    const inviteePage = await inviteeContext.newPage();

    try {
      await loginViaUi(inviteePage, inviteeEmail, password);

      // accept_invitation dispara notify(inviterId, ...) en el servidor — la
      // página de A no se recarga. useNotifications guarda el push en estado
      // de React aunque el dropdown esté cerrado, así que abrirlo recién ACÁ
      // (después del accept) igual muestra el item: el broadcast ya llegó al
      // hook mientras la suscripción seguía activa, aunque el dropdown
      // estuviera cerrado en ese momento.
      await inviteePage.goto(invitationLink);
      await inviteePage.waitForURL(/\/es\/dashboard$/, { timeout: 20_000 });

      await bell.click();
      const menu = page.getByRole('menu', { name: 'Notificaciones' });
      const title = `${inviteeEmail} aceptó tu invitación`;
      const notification = menu.getByText(title, { exact: true });
      await expect(notification).toBeVisible({
        timeout: 15_000,
      });
      const refreshed = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/rest/v1/notifications' &&
          response.request().method() === 'GET',
      );
      await page.reload();
      const response = await refreshed;
      expect(response.ok()).toBe(true);
      const stored: { title: string }[] = await response.json();
      expect(stored.some((item) => item.title === title)).toBe(true);
      await expect(async () => {
        if (!(await menu.isVisible())) await bell.click();
        await expect(menu).toBeVisible({ timeout: 1_500 });
      }).toPass({ timeout: 15_000 });
      await expect(notification).toBeVisible();
    } finally {
      await inviteeContext.close();
      execSqlAsPostgres(
        `DELETE FROM public.accounts WHERE id = '${inviteeId}' OR created_by = '${inviteeId}'`,
      );
      await deleteUserById(request, inviteeId, serviceKey);
      expect(querySqlAsPostgres(`SELECT count(*) FROM auth.users WHERE id = '${inviteeId}'`)).toBe(
        '0',
      );
    }
  });
});

test.describe('QA — presence', () => {
  test.setTimeout(90_000);

  test('should show a teammate online and remove the indicator when they leave', async ({
    authenticatedPage: page,
    request,
    browser,
  }) => {
    const serviceKey = process.env.SUPABASE_SECRET_KEY ?? '';
    const stamp = Date.now();
    const teamName = `Equipo Presence ${stamp}`;
    const teammateEmail = `e2e+presence-mate+${stamp}@saasboilerplate.local`;
    const password = 'TestPass123!';

    await createTeamViaUi(page, teamName);

    // El nombre es único por el timestamp — no hace falta el slug (que sí
    // lleva un sufijo aleatorio) para resolver el id de la cuenta recién creada.
    const accountId = querySqlAsPostgres(
      `SELECT id FROM public.accounts WHERE name = '${teamName}'`,
    );
    // authenticatedPage crea al owner con un email interno a la fixture, sin
    // exponerlo al test — se resuelve por SQL para poder aislar su fila con el
    // mismo data-testid que la del teammate, en vez de un selector de clase.
    const ownerEmail = querySqlAsPostgres(
      `SELECT u.email FROM auth.users u JOIN public.accounts_memberships m ON m.user_id = u.id ` +
        `WHERE m.account_id = '${accountId}' AND m.role = 'owner'`,
    );

    // Teammate seedeado directo vía SQL (mismo patrón que teamMgmtTest en
    // team.spec.ts): más rápido que el ciclo completo de invitación, y acá lo
    // que se prueba es presence, no invitar. El fallback del hook JWT resuelve
    // la cuenta activa del teammate a este team porque, tras el signup, esta
    // membresía es la más reciente de las dos que tiene (su personal + esta) —
    // por eso el INSERT va ANTES del login, no después.
    //
    // La creación del usuario vive dentro de este try/finally (y no antes)
    // para que cualquier falla posterior — incluidas las assertions de
    // presence — siempre limpie el usuario sembrado, sin dejarlo huérfano en
    // la DB local.
    const mateId = await createConfirmedUser(request, teammateEmail, password, serviceKey);
    let teammateContext: Awaited<ReturnType<typeof browser.newContext>> | undefined;

    try {
      execSqlAsPostgres(
        `UPDATE public.profiles SET onboarding_completed = true WHERE id = '${mateId}'`,
      );
      execSqlAsPostgres(
        `INSERT INTO public.accounts_memberships (account_id, user_id, role) ` +
          `VALUES ('${accountId}', '${mateId}', 'member')`,
      );

      // La tabla se resuelve server-side una sola vez (RSC): sin este reload,
      // el owner seguiría viendo la lista de miembros de antes de sembrar al
      // teammate por SQL.
      await page.goto('/es/dashboard/members');
      await page.waitForURL(/\/es\/dashboard\/members/);

      const teammateRowOnOwnerPage = page
        .getByRole('main')
        .getByTestId(`member-row-${teammateEmail}`);
      await expect(teammateRowOnOwnerPage).toBeVisible();
      // Antes de que el teammate se conecte, su fila no tiene el punto "En línea".
      await expect(teammateRowOnOwnerPage.getByLabel('En línea')).not.toBeVisible();

      teammateContext = await browser.newContext();
      const teammatePage = await teammateContext.newPage();

      await loginViaUi(teammatePage, teammateEmail, password);
      await teammatePage.goto('/es/dashboard/members');
      await teammatePage.waitForURL(/\/es\/dashboard\/members/);

      // El canal es por cuenta (`account:{id}:presence`), no por request: no
      // hace falta recargar la página del owner para que el punto aparezca.
      await expect(teammateRowOnOwnerPage.getByLabel('En línea')).toBeVisible({
        timeout: 15_000,
      });

      // El teammate también ve online al owner — presence es simétrico dentro
      // del mismo canal de cuenta.
      const ownerRowOnTeammatePage = teammatePage
        .getByRole('main')
        .getByTestId(`member-row-${ownerEmail}`);
      await expect(ownerRowOnTeammatePage.getByLabel('En línea')).toBeVisible();

      // Navegar fuera de /members desmonta MembersTable → usePresence limpia
      // el canal (supabase.removeChannel en el cleanup del efecto) → sync de
      // presence real, no un cierre abrupto de conexión que dependería de un
      // timeout de servidor para notarse.
      await teammatePage.goto('/es/dashboard');
      await expect(teammateRowOnOwnerPage.getByLabel('En línea')).not.toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await teammateContext?.close();
      execSqlAsPostgres(`DELETE FROM public.accounts WHERE id='${mateId}'`);
      await deleteUserById(request, mateId, serviceKey);
    }
  });
});
