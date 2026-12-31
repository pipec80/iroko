import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/components/providers/query-provider', () => ({
  useIdentityScope: () => ({ accountId: 'acc-1' }),
}));

const mocks = vi.hoisted(() => ({
  getOrgLogo: vi.fn(),
  getOrgInfo: vi.fn(),
  updateOrgInfo: vi.fn(),
  updateOrgLogo: vi.fn(),
  removeOrgLogo: vi.fn(),
}));

vi.mock('@/app/[locale]/dashboard/org/settings/actions-logo', () => ({
  getOrgLogo: mocks.getOrgLogo,
  updateOrgLogo: mocks.updateOrgLogo,
  removeOrgLogo: mocks.removeOrgLogo,
}));

vi.mock('@/app/[locale]/dashboard/org/settings/actions-info', () => ({
  getOrgInfo: mocks.getOrgInfo,
  updateOrgInfo: mocks.updateOrgInfo,
}));

import { GeneralTab } from '../general-tab';
import es from '../../../../../messages/es.json';

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      {ui}
    </NextIntlClientProvider>,
  );
}

function formOf(element: HTMLElement): HTMLFormElement {
  const form = element.closest('form');
  if (!form) throw new Error('Expected the element to be inside a form');
  return form;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('GeneralTab logo section', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOrgInfo.mockResolvedValue({ data: null });
  });

  it('should render the logo heading and upload button', async () => {
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: null } });
    renderWithIntl(<GeneralTab />);
    await waitFor(() => expect(screen.getByText('Logo de la organización')).toBeDefined());
    expect(screen.getByText('Subir logo')).toBeDefined();
  });

  it('keeps the new saved preview after a rejected selection and clears it after removal', async () => {
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: null } });
    mocks.updateOrgLogo.mockResolvedValue({ success: 'logo_updated' });
    mocks.removeOrgLogo.mockResolvedValue({ success: 'logo_removed' });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:updated-logo',
    });
    renderWithIntl(<GeneralTab />);
    await act(async () => {});
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'new.png', { type: 'image/png' })] },
    });
    const form = formOf(input);
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByText('Logo actualizado.')).toBeDefined());
    expect(mocks.updateOrgLogo.mock.calls[0]?.[1].get('accountId')).toBe('acc-1');
    expect(screen.getByAltText('logo')).toBeDefined();
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'invalid.txt', { type: 'text/plain' })] },
    });
    expect((screen.getByAltText('logo') as HTMLImageElement).src).toContain('blob:updated-logo');
    fireEvent.click(screen.getByText('Quitar logo'));
    await waitFor(() => expect(screen.queryByAltText('logo')).toBeNull());
    expect(mocks.removeOrgLogo).toHaveBeenCalledExactlyOnceWith('acc-1');
    expect(screen.queryByText('Logo actualizado.')).toBeNull();
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'invalid.txt', { type: 'text/plain' })] },
    });
    expect(screen.queryByAltText('logo')).toBeNull();
  });

  it('keeps the logo and reports a transport error when removal rejects', async () => {
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: 'org-assets/account/logo.png' } });
    mocks.removeOrgLogo.mockRejectedValue(new Error('private transport detail'));
    renderWithIntl(<GeneralTab />);
    const remove = await screen.findByText('Quitar logo');
    fireEvent.click(remove);
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    expect(screen.getByAltText('logo')).toBeDefined();
    expect(screen.queryByText('private transport detail')).toBeNull();
    expect(remove.closest('button')?.disabled).toBe(false);
  });

  it('accepts a logo dropped onto the upload area', async () => {
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: null } });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:dropped-logo',
    });
    renderWithIntl(<GeneralTab />);
    await screen.findByText('Subir logo');
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, writable: true, value: null });
    const dropZone = screen.getByTestId('logo-drop-zone');
    const file = new File(['x'], 'dropped.png', { type: 'image/png' });

    fireEvent.dragOver(dropZone, { dataTransfer: { files: [file] } });
    expect(dropZone.dataset.dragging).toBe('true');
    fireEvent.drop(dropZone, { dataTransfer: { files: [file] } });

    expect(dropZone.dataset.dragging).toBe('false');
    expect(input.files?.[0]).toBe(file);
    expect(screen.getByAltText('logo').getAttribute('src')).toBe('blob:dropped-logo');
    expect(screen.getByRole('button', { name: 'Guardar cambios' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('keeps the saved logo and reports an inline error when the upload request is rejected', async () => {
    // O2.8-08: the platform can reject the request before the Server Action runs.
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: 'org-assets/account/logo.png' } });
    mocks.updateOrgLogo.mockRejectedValue(new Error('private transport detail'));
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:rejected-logo',
    });
    renderWithIntl(<GeneralTab />);
    await screen.findByAltText('logo');
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'large.png', { type: 'image/png' })] },
    });
    fireEvent.submit(formOf(input));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('No se pudo subir la imagen.'),
    );
    expect(screen.queryByText('private transport detail')).toBeNull();
    expect(screen.queryByText('Logo actualizado.')).toBeNull();
  });

  it('does not replace a newly selected preview when the initial logo fetch finishes late', async () => {
    const initial = deferred<{ data: { logoUrl: string } }>();
    mocks.getOrgLogo.mockReturnValue(initial.promise);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:selected-logo',
    });
    renderWithIntl(<GeneralTab />);
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'selected.png', { type: 'image/png' })] },
    });
    await act(async () => initial.resolve({ data: { logoUrl: 'org-assets/old/logo.png' } }));
    expect((screen.getByAltText('logo') as HTMLImageElement).src).toContain('blob:selected-logo');
  });

  it('ignores an initial logo response that arrives after a confirmed upload', async () => {
    const initial = deferred<{ data: { logoUrl: string } }>();
    mocks.getOrgLogo.mockReturnValue(initial.promise);
    mocks.updateOrgLogo.mockResolvedValue({ success: 'logo_updated' });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:new-logo',
    });
    renderWithIntl(<GeneralTab />);
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'new.png', { type: 'image/png' })] },
    });
    fireEvent.submit(formOf(input));
    await screen.findByText('Logo actualizado.');
    await act(async () => initial.resolve({ data: { logoUrl: 'org-assets/old/logo.png' } }));
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'invalid.txt', { type: 'text/plain' })] },
    });
    expect((screen.getByAltText('logo') as HTMLImageElement).src).toContain('blob:new-logo');
  });

  it('shows a successful pending upload after an invalid replacement and blocks removal meanwhile', async () => {
    const upload = deferred<{ success: 'logo_updated' }>();
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: 'org-assets/old/logo.png' } });
    mocks.updateOrgLogo.mockReturnValue(upload.promise);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:pending-logo',
    });
    renderWithIntl(<GeneralTab />);
    await screen.findByText('Quitar logo');
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'pending.png', { type: 'image/png' })] },
    });
    fireEvent.submit(formOf(input));
    await waitFor(() => expect(mocks.updateOrgLogo).toHaveBeenCalledOnce());
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'invalid.txt', { type: 'text/plain' })] },
    });
    await waitFor(() =>
      expect(screen.getByText('Quitar logo').closest('button')?.disabled).toBe(true),
    );
    await act(async () => upload.resolve({ success: 'logo_updated' }));
    await waitFor(() =>
      expect((screen.getByAltText('logo') as HTMLImageElement).src).toContain('blob:pending-logo'),
    );
    expect(screen.getByText('Quitar logo').closest('button')?.disabled).toBe(false);
  });

  it('does not show a previous success while a second upload is pending', async () => {
    const second = deferred<{ success: 'logo_updated' }>();
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: null } });
    mocks.updateOrgLogo
      .mockResolvedValueOnce({ success: 'logo_updated' })
      .mockReturnValueOnce(second.promise);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: (file: File) => `blob:${file.name}`,
    });
    renderWithIntl(<GeneralTab />);
    const input = document.querySelector('input[name="logo"]') as HTMLInputElement;
    const form = formOf(input);
    fireEvent.change(input, {
      target: { files: [new File(['a'], 'first.png', { type: 'image/png' })] },
    });
    fireEvent.submit(form);
    await screen.findByText('Logo actualizado.');
    fireEvent.change(input, {
      target: { files: [new File(['b'], 'second.png', { type: 'image/png' })] },
    });
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.updateOrgLogo).toHaveBeenCalledTimes(2));
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'invalid.txt', { type: 'text/plain' })] },
    });
    expect(screen.queryByText('Logo actualizado.')).toBeNull();
    await act(async () => second.resolve({ success: 'logo_updated' }));
    await waitFor(() =>
      expect((screen.getByAltText('logo') as HTMLImageElement).src).toContain('blob:second.png'),
    );
  });
});

describe('GeneralTab info section', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOrgLogo.mockResolvedValue({ data: { logoUrl: null } });
  });

  it('should render the info form pre-filled once loaded', async () => {
    mocks.getOrgInfo.mockResolvedValue({
      data: {
        accountId: 'acc-1',
        name: 'Acme',
        slug: 'acme',
        website: 'https://acme.com',
        country: 'Chile',
      },
    });
    renderWithIntl(<GeneralTab />);
    const nameInput = await screen.findByLabelText('Nombre');
    expect((nameInput as HTMLInputElement).value).toBe('Acme');
    expect((screen.getByLabelText('Sitio web') as HTMLInputElement).value).toBe('acme.com');
    expect(screen.getByText('https://')).toBeTruthy();
  });

  it('shows the organization identifier read-only and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    mocks.getOrgInfo.mockResolvedValue({
      data: { accountId: 'acc-1', name: 'Acme', slug: 'acc-1', website: '', country: '' },
    });
    renderWithIntl(<GeneralTab />);
    const identifier = (await screen.findByLabelText('Identificador')) as HTMLInputElement;
    expect(identifier.value).toBe('acc-1');
    expect(identifier.readOnly).toBe(true);
    expect(identifier.name).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Copiar identificador' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('acc-1'));
    expect(await screen.findByText('Copiado')).toBeTruthy();
  });

  it('lets the owner search a country and stores its ISO code', async () => {
    mocks.getOrgInfo.mockResolvedValue({
      data: { accountId: 'acc-1', name: 'Acme', slug: 'acc-1', website: '', country: 'CL' },
    });
    renderWithIntl(<GeneralTab />);
    const trigger = await screen.findByRole('combobox', { name: 'País' });
    expect(trigger.textContent).toContain('Chile');

    fireEvent.click(trigger);
    fireEvent.change(await screen.findByPlaceholderText('Buscar país…'), {
      target: { value: 'peru' },
    });
    fireEvent.click(await screen.findByRole('option', { name: /Perú/ }));

    const form = formOf(trigger);
    expect((form.elements.namedItem('country') as HTMLInputElement).value).toBe('PE');
    expect(trigger.textContent).toContain('Perú');
  });

  it('recognizes a legacy country name and submits its ISO code', async () => {
    mocks.getOrgInfo.mockResolvedValue({
      data: { accountId: 'acc-1', name: 'Acme', slug: 'acc-1', website: '', country: 'Chile' },
    });
    renderWithIntl(<GeneralTab />);
    const trigger = await screen.findByRole('combobox', { name: 'País' });
    expect(trigger.textContent).toContain('Chile');
    expect((formOf(trigger).elements.namedItem('country') as HTMLInputElement).value).toBe('CL');
  });

  it('lets the owner remove the country', async () => {
    mocks.getOrgInfo.mockResolvedValue({
      data: { accountId: 'acc-1', name: 'Acme', slug: 'acc-1', website: '', country: 'CL' },
    });
    renderWithIntl(<GeneralTab />);
    const trigger = await screen.findByRole('combobox', { name: 'País' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('option', { name: 'Sin país' }));
    expect((formOf(trigger).elements.namedItem('country') as HTMLInputElement).value).toBe('');
    expect(trigger.textContent).toContain('Selecciona un país');
  });

  it('selects the highlighted country with the keyboard', async () => {
    mocks.getOrgInfo.mockResolvedValue({
      data: { accountId: 'acc-1', name: 'Acme', slug: 'acc-1', website: '', country: '' },
    });
    renderWithIntl(<GeneralTab />);
    const trigger = await screen.findByRole('combobox', { name: 'País' });
    fireEvent.click(trigger);
    const search = await screen.findByPlaceholderText('Buscar país…');
    fireEvent.change(search, { target: { value: 'per' } });
    const listbox = screen.getByRole('listbox');
    expect(search.getAttribute('aria-controls')).toBe(listbox.id);
    expect(screen.getAllByRole('option').every((option) => option.tabIndex === -1)).toBe(true);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    const country = formOf(trigger).elements.namedItem('country') as HTMLInputElement;
    expect(country.value).not.toBe('');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows the confirmed organization fields immediately after saving', async () => {
    mocks.getOrgInfo.mockResolvedValue({
      data: {
        accountId: 'acc-1',
        name: 'Acme',
        slug: 'acme',
        website: 'https://acme.com',
        country: 'Chile',
      },
    });
    const saved = { name: 'Nuevo nombre', website: '', country: 'PE' };
    mocks.updateOrgInfo.mockResolvedValue({ success: 'info_updated', data: saved });
    renderWithIntl(<GeneralTab />);
    const name = (await screen.findByLabelText('Nombre')) as HTMLInputElement;
    fireEvent.change(name, { target: { value: ' Nuevo nombre ' } });
    const form = name.form;
    if (!form) throw new Error('Organization form missing');
    fireEvent.submit(form);

    await waitFor(() => expect(name.value).toBe(saved.name));
    for (const field of ['website', 'country'] as const) {
      expect((form.elements.namedItem(field) as HTMLInputElement).value).toBe(saved[field]);
    }
  });
});
