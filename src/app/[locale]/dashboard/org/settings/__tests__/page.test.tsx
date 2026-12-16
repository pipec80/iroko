import { fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/dashboard/org-settings/general-tab', () => ({
  GeneralTab: () => <p>general-panel</p>,
}));
vi.mock('@/components/dashboard/org-settings/api-keys-tab', () => ({
  ApiKeysTab: () => <p>api-keys-panel</p>,
}));
vi.mock('@/components/dashboard/org-settings/webhooks-tab', () => ({
  WebhooksTab: () => <p>webhooks-panel</p>,
}));

import es from '../../../../../../../messages/es.json';
import OrgSettingsPage from '../page';

function renderPage() {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      <OrgSettingsPage />
    </NextIntlClientProvider>,
  );
}

describe('OrgSettingsPage navigation', () => {
  it('should group the tabs into organization, connections and danger zone', () => {
    renderPage();
    const nav = screen.getByRole('navigation', { name: es.OrgSettings.page_title });
    const groups = [...nav.children].map((group) =>
      within(group as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    );

    expect(groups).toEqual([
      [es.OrgSettings.tab_general, es.OrgSettings.tab_security],
      [es.OrgSettings.tab_integrations, es.OrgSettings.tab_api_keys, es.OrgSettings.tab_webhooks],
      [es.OrgSettings.tab_danger],
    ]);
  });

  it('should mark the active tab and switch the panel when another tab is chosen', () => {
    renderPage();
    const general = screen.getByRole('button', { name: es.OrgSettings.tab_general });
    expect(general.getAttribute('aria-current')).toBe('page');
    expect(screen.getByText('general-panel')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: es.OrgSettings.tab_api_keys }));

    expect(screen.getByText('api-keys-panel')).toBeDefined();
    expect(general.getAttribute('aria-current')).toBeNull();
  });
});
