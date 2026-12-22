import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getBillingData: vi.fn(),
  getCheckoutConfirmation: vi.fn(),
  startCheckout: vi.fn(),
  cancelSubscription: vi.fn(),
  changePlan: vi.fn(),
  startPaymentMethodUpdate: vi.fn(),
  listInvoices: vi.fn(),
  track: vi.fn(),
  searchParams: new URLSearchParams(),
  replace: vi.fn(),
}));

vi.mock('@/app/[locale]/dashboard/billing/actions', () => ({
  getBillingData: mocks.getBillingData,
  getCheckoutConfirmation: mocks.getCheckoutConfirmation,
  startCheckout: mocks.startCheckout,
  cancelSubscription: mocks.cancelSubscription,
  changePlan: mocks.changePlan,
  startPaymentMethodUpdate: mocks.startPaymentMethodUpdate,
  listInvoices: mocks.listInvoices,
}));

vi.mock('@/lib/analytics/client', () => ({ track: mocks.track }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock('@/i18n/routing', () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));

import { BillingTab } from '../billing-tab';
import es from '../../../../../messages/es.json';

const PLAN_FREE = {
  slug: 'free',
  name: 'Free',
  description: null,
  interval: 'month' as const,
  price: 0,
  currency: 'USD',
  trialDays: 0,
  features: {},
  limits: {},
};

const PLAN_PRO = { ...PLAN_FREE, slug: 'pro', name: 'Pro', price: 2900 };

const NO_CAPABILITIES = {
  customerPortal: false,
  cancelImmediately: false,
  cancelAtPeriodEnd: false,
  updatePaymentMethod: false,
  changePlan: false,
  pauseSubscription: false,
};

const ACTIVE_PRO_OVERVIEW = {
  planSlug: 'pro',
  planName: 'Pro',
  planInterval: 'month' as const,
  status: 'active',
  currentPeriodEnd: '2026-09-01T00:00:00.000Z',
  cancelAtPeriodEnd: false,
  trialEnd: null,
  provider: 'mercadopago',
  externalSubscriptionId: 'preapproval_1',
  pendingPlanSlug: null,
  pendingPlanName: null,
  capabilities: NO_CAPABILITIES,
};

function renderBillingTab(
  role: 'owner' | 'admin' | 'member' | 'viewer' | null,
  accountId = 'account-1',
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="es" messages={es}>
        <BillingTab currentUserRole={role} accountId={accountId} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

describe('BillingTab — role-awareness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchParams = new URLSearchParams();
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: null },
    });
    mocks.getCheckoutConfirmation.mockResolvedValue({
      data: {
        state: 'pending',
        externalSubscriptionId: 'preapproval_1',
        status: 'incomplete',
      },
    });
  });

  it('shows current catalog limits and capabilities alongside the provider price', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [
          {
            ...PLAN_PRO,
            name: 'Plus',
            price: 34567,
            currency: 'CLP',
            limits: { seats_max: 17, api_keys_max: 1 },
            features: { webhooks_enabled: true, priority_support: true },
          },
        ],
        overview: ACTIVE_PRO_OVERVIEW,
        checkoutAvailable: true,
      },
    });
    renderBillingTab('owner');
    const card = await screen.findByTestId('plan-card-pro');
    expect(card.textContent).toContain('34.567');
    expect(within(card).getByText('Miembros: 17')).toBeTruthy();
    expect(within(card).getByText('API keys: 1')).toBeTruthy();
    expect(within(card).getByText('Webhooks')).toBeTruthy();
    expect(within(card).queryByText('Soporte prioritario')).toBeNull();
  });

  it('should show the read-only notice for a member', async () => {
    renderBillingTab('member');
    await waitFor(() => expect(screen.getByTestId('subscribe-pro')).toBeDefined());
    expect(screen.getByText(es.Billing.readonly_notice)).toBeDefined();
  });

  it('should show billing history to an admin without mutation controls', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: {
          ...ACTIVE_PRO_OVERVIEW,
          capabilities: {
            ...NO_CAPABILITIES,
            cancelImmediately: true,
            cancelAtPeriodEnd: true,
          },
        },
      },
    });
    mocks.listInvoices.mockResolvedValue({ data: { entries: [], nextCursor: null } });
    renderBillingTab('admin');
    expect(await screen.findByTestId('current-plan')).toBeDefined();
    expect(screen.getByText(es.Billing.readonly_notice)).toBeDefined();
    expect(await screen.findByText(es.Billing.history_empty)).toBeDefined();
    expect(screen.queryByTestId('cancel-period-end')).toBeNull();
    expect(screen.queryByTestId('cancel-immediately')).toBeNull();
  });

  it.each([
    {
      name: 'the payment number when the provider gives no document',
      invoice: { hostedUrl: null, paymentReference: '196766278456' },
      text: 'Operación 196766278456',
      href: null,
    },
    {
      name: 'the document link when the provider gives one',
      invoice: { hostedUrl: 'https://provider.test/receipt', paymentReference: '196766278456' },
      text: 'PDF',
      href: 'https://provider.test/receipt',
    },
    {
      name: 'a dash when there is neither',
      invoice: { hostedUrl: null, paymentReference: null },
      text: '—',
      href: null,
    },
  ])('shows $name in the receipt column', async ({ invoice, text, href }) => {
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: ACTIVE_PRO_OVERVIEW },
    });
    mocks.listInvoices.mockResolvedValue({
      data: {
        entries: [
          {
            id: 'inv-1',
            number: null,
            status: 'paid',
            currency: 'CLP',
            total: 19990,
            amountPaid: 19990,
            pdfUrl: null,
            createdAt: '2026-12-22T01:27:17.000Z',
            ...invoice,
          },
        ],
        nextCursor: null,
      },
    });
    renderBillingTab('owner');

    await screen.findByRole('columnheader', { name: 'Comprobante' });
    const receipt = screen.getByRole('cell', { name: text });
    expect(within(receipt).queryByRole('link')?.getAttribute('href') ?? null).toBe(href);
  });

  it('says before paying that a paid plan is charged every month until canceled', async () => {
    renderBillingTab('owner');
    const card = await waitFor(() => screen.getByTestId('plan-card-pro'));
    expect(within(card).getByText('Se cobra cada mes hasta que canceles.')).toBeDefined();
    const freeCard = screen.getByTestId('plan-card-free');
    expect(within(freeCard).queryByText(/Se cobra cada/)).toBeNull();
  });

  it('should disable the subscribe button for a viewer', async () => {
    renderBillingTab('viewer');
    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));
    expect(button).toHaveProperty('disabled', true);
  });

  it('should enable the subscribe button for an owner', async () => {
    renderBillingTab('owner');
    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));
    expect(button).toHaveProperty('disabled', false);
  });

  it('loads a distinct billing query when the active account changes', async () => {
    const { rerender, client } = renderBillingTab('owner', 'account-1');
    await waitFor(() => expect(mocks.getBillingData).toHaveBeenCalledTimes(1));

    rerender(
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="es" messages={es}>
          <BillingTab currentUserRole="owner" accountId="account-2" />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(mocks.getBillingData).toHaveBeenCalledTimes(2));
  });

  it('keeps the catalog visible but disables checkout when the provider is unavailable', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: null, checkoutAvailable: false },
    });

    renderBillingTab('owner');

    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));
    expect(button).toHaveProperty('disabled', true);
    expect(screen.getByText(es.Billing.checkout_unavailable)).toBeDefined();
  });

  it('should render the checkout error instead of failing silently', async () => {
    // Antes, un not_authorized (el backend ya valida owner/admin) quedaba solo
    // en checkout.error sin que ningún JSX lo renderizara — el fallo
    // desaparecía en silencio y el usuario no se enteraba.
    mocks.startCheckout.mockResolvedValue({ data: null, error: 'not_authorized' });
    renderBillingTab('owner');
    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));

    button.click();

    await waitFor(() => expect(screen.getByText(es.Billing.checkout_error)).toBeDefined());
  });

  it('shows a redirecting message while a checkout is being created', async () => {
    mocks.startCheckout.mockReturnValue(new Promise(() => {}));
    renderBillingTab('owner');
    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));

    button.click();

    await waitFor(() => expect(screen.getByText('Redirigiendo a Mercado Pago…')).toBeDefined());
  });

  it.each([
    ['processing', 'El checkout ya se está procesando. Vuelve a comprobar en unos instantes.'],
    [
      'needs_review',
      'No pudimos confirmar si Mercado Pago creó el checkout. No se hará ningún cobro sin tu autorización. Vuelve a intentarlo en 30 minutos.',
    ],
  ] as const)('shows the durable %s checkout state without redirecting', async (kind, message) => {
    mocks.startCheckout.mockResolvedValue({ data: { kind, intentId: 'intent-123' } });
    renderBillingTab('owner');
    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));

    fireEvent.click(button);

    await waitFor(() => expect(screen.getByText(message)).toBeDefined());
    expect(window.location.pathname).not.toContain('mercadopago');
    expect(button).toHaveProperty('disabled', true);
  });

  it('keeps confirming a returned Mercado Pago checkout until the subscription activates', async () => {
    mocks.searchParams = new URLSearchParams('preapproval_id=preapproval_1');

    renderBillingTab('owner');

    await waitFor(() =>
      expect(
        screen.getByText('Estamos confirmando tu suscripción con Mercado Pago…'),
      ).toBeDefined(),
    );
    expect(mocks.getCheckoutConfirmation).toHaveBeenCalledWith({
      externalSubscriptionId: 'preapproval_1',
    });
  });

  it('does not confirm the return from an active overview for a different subscription', async () => {
    mocks.searchParams = new URLSearchParams('preapproval_id=preapproval_returned');
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: ACTIVE_PRO_OVERVIEW },
    });
    mocks.getCheckoutConfirmation.mockResolvedValue({
      data: {
        state: 'pending',
        externalSubscriptionId: 'preapproval_returned',
        status: 'incomplete',
      },
    });

    renderBillingTab('owner');

    await waitFor(() =>
      expect(
        screen.getByText('Estamos confirmando tu suscripción con Mercado Pago…'),
      ).toBeDefined(),
    );
  });

  it('stops polling, refreshes billing, and removes the exact id after pending becomes confirmed', async () => {
    vi.useFakeTimers();
    try {
      mocks.searchParams = new URLSearchParams('preapproval_id=preapproval_1');
      mocks.getCheckoutConfirmation
        .mockResolvedValueOnce({
          data: {
            state: 'pending',
            externalSubscriptionId: 'preapproval_1',
            status: 'incomplete',
          },
        })
        .mockResolvedValue({
          data: {
            state: 'confirmed',
            externalSubscriptionId: 'preapproval_1',
            status: 'active',
          },
        });
      const { client } = renderBillingTab('owner');
      const invalidate = vi.spyOn(client, 'invalidateQueries');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.getCheckoutConfirmation).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
        await Promise.resolve();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });

      expect(mocks.getCheckoutConfirmation).toHaveBeenCalledTimes(2);
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing', 'data', 'account-1'] });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing', 'invoices', 'account-1'] });
      expect(mocks.replace).toHaveBeenCalledWith('/dashboard/billing', { scroll: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not dispatch two checkout mutations after the subscribe button is disabled', async () => {
    mocks.startCheckout.mockReturnValue(new Promise(() => {}));
    renderBillingTab('owner');
    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));

    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(mocks.startCheckout).toHaveBeenCalledTimes(1));
    expect(button).toHaveProperty('disabled', true);
  });

  it('stops confirmation polling after 20 attempts and offers a recoverable retry', async () => {
    vi.useFakeTimers();
    try {
      mocks.searchParams = new URLSearchParams('preapproval_id=preapproval_1');
      mocks.getCheckoutConfirmation.mockResolvedValue({
        data: {
          state: 'pending',
          externalSubscriptionId: 'preapproval_1',
          status: 'incomplete',
        },
      });
      renderBillingTab('owner');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
        await Promise.resolve();
      });

      expect(mocks.getCheckoutConfirmation).toHaveBeenCalledTimes(20);
      expect(screen.getByText('La confirmación está tardando más de lo esperado.')).toBeDefined();

      fireEvent.click(screen.getByRole('button', { name: 'Volver a comprobar' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.getCheckoutConfirmation).toHaveBeenCalledTimes(21);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a failed return without presenting confirmation success', async () => {
    mocks.searchParams = new URLSearchParams('preapproval_id=preapproval_failed');
    mocks.getCheckoutConfirmation.mockResolvedValue({
      data: {
        state: 'failed',
        externalSubscriptionId: 'preapproval_failed',
        status: 'canceled',
      },
    });

    renderBillingTab('owner');

    await waitFor(() =>
      expect(screen.getByText('La suscripción no pudo confirmarse.')).toBeDefined(),
    );
    expect(screen.getByTestId('subscribe-pro')).toHaveProperty('disabled', false);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('shows an unmatched return without trusting another subscription', async () => {
    mocks.searchParams = new URLSearchParams('preapproval_id=preapproval_unknown');
    mocks.getCheckoutConfirmation.mockResolvedValue({
      data: {
        state: 'not_found',
        externalSubscriptionId: 'preapproval_unknown',
        status: null,
      },
    });

    renderBillingTab('owner');

    await waitFor(() =>
      expect(
        screen.getByText('No encontramos esta suscripción en la cuenta activa.'),
      ).toBeDefined(),
    );
    expect(screen.getByTestId('subscribe-pro')).toHaveProperty('disabled', false);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('does not offer a second paid checkout while a paid subscription is active', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: ACTIVE_PRO_OVERVIEW },
    });

    renderBillingTab('owner');

    const button = await waitFor(() => screen.getByTestId('subscribe-pro'));
    expect(button).toHaveProperty('disabled', true);
  });

  describe('managing a Mercado Pago subscription', () => {
    const PLAN_SCALE = { ...PLAN_FREE, slug: 'scale', name: 'Max', price: 9900 };
    const MANAGEABLE = {
      ...ACTIVE_PRO_OVERVIEW,
      capabilities: {
        ...NO_CAPABILITIES,
        cancelImmediately: true,
        updatePaymentMethod: true,
        changePlan: true,
      },
    };

    function showOverview(overview: object) {
      mocks.getBillingData.mockResolvedValue({
        data: { plans: [PLAN_FREE, PLAN_PRO, PLAN_SCALE], overview },
      });
    }

    it('explains a paused subscription and only lets the owner cancel it', async () => {
      showOverview({ ...MANAGEABLE, status: 'paused' });

      renderBillingTab('owner');

      const panel = await waitFor(() => screen.getByTestId('current-plan'));
      expect(within(panel).getByText(/Pausada/)).toBeDefined();
      expect(within(panel).getByTestId('paused-detail')).toBeDefined();
      expect(within(panel).queryByText(/Se renueva el/)).toBeNull();
      expect(within(panel).getByTestId('cancel-immediately')).toBeDefined();
      expect(within(panel).queryByTestId('update-payment-method')).toBeNull();
      expect(screen.getByTestId('subscribe-pro')).toHaveProperty('disabled', true);
      expect(screen.getByTestId('subscribe-scale')).toHaveProperty('disabled', true);
      expect(screen.getByTestId('plan-badge-free')).toBeDefined();
      expect(screen.queryByTestId('plan-badge-pro')).toBeNull();
    });

    it('asks the server for the card page', async () => {
      showOverview(MANAGEABLE);
      mocks.startPaymentMethodUpdate.mockResolvedValue({ data: null, error: 'operation_failed' });

      renderBillingTab('owner');
      fireEvent.click(await waitFor(() => screen.getByTestId('update-payment-method')));

      await waitFor(() =>
        expect(
          screen.getByText('No se pudo abrir Mercado Pago. Inténtalo de nuevo.'),
        ).toBeDefined(),
      );
      expect(mocks.startPaymentMethodUpdate).toHaveBeenCalledTimes(1);
    });

    it('changes plan only after the owner confirms the new price', async () => {
      showOverview(MANAGEABLE);
      mocks.changePlan.mockResolvedValue({ data: 'scheduled' });

      const { client } = renderBillingTab('owner');
      const invalidate = vi.spyOn(client, 'invalidateQueries');
      const button = await waitFor(() => screen.getByTestId('subscribe-scale'));
      expect(button.textContent).toBe('Cambiar a este plan');
      fireEvent.click(button);

      const dialog = await waitFor(() => screen.getByRole('dialog'));
      expect(dialog.textContent).toContain('Max');
      expect(dialog.textContent).toContain('99');
      expect(mocks.changePlan).not.toHaveBeenCalled();
      expect(mocks.startCheckout).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('plan-change-confirm'));
      await waitFor(() => expect(mocks.changePlan).toHaveBeenCalledWith({ planSlug: 'scale' }));
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing', 'data', 'account-1'] });
      await waitFor(() => expect(screen.queryByTestId('plan-change-confirm')).toBeNull());
    });

    it('shows a scheduled change and lets the owner undo it', async () => {
      showOverview({ ...MANAGEABLE, pendingPlanSlug: 'scale', pendingPlanName: 'Max' });
      mocks.changePlan.mockResolvedValue({ data: 'kept' });

      renderBillingTab('owner');

      const notice = await waitFor(() => screen.getByTestId('plan-change-scheduled'));
      expect(notice.textContent).toContain('Max');
      expect(screen.getByTestId('subscribe-scale')).toHaveProperty('disabled', true);
      expect(screen.getByTestId('subscribe-scale').textContent).toBe('Cambio programado');

      fireEvent.click(screen.getByTestId('plan-change-undo'));
      await waitFor(() => expect(mocks.changePlan).toHaveBeenCalledWith({ planSlug: 'pro' }));
    });

    it('does not offer a second plan change until the scheduled one is undone', async () => {
      showOverview({ ...MANAGEABLE, pendingPlanSlug: 'starter', pendingPlanName: 'Starter' });

      renderBillingTab('owner');

      const button = await waitFor(() => screen.getByTestId('subscribe-scale'));
      expect(button).toHaveProperty('disabled', true);
      expect(button.textContent).toBe('Cambiar a este plan');
      expect(screen.getByTestId('plan-change-undo')).toBeDefined();
    });

    it('says when a plan change fails', async () => {
      showOverview(MANAGEABLE);
      mocks.changePlan.mockResolvedValue({ data: null, error: 'operation_failed' });

      renderBillingTab('owner');
      fireEvent.click(await waitFor(() => screen.getByTestId('subscribe-scale')));
      fireEvent.click(await waitFor(() => screen.getByTestId('plan-change-confirm')));

      await waitFor(() => expect(screen.getByTestId('plan-change-error')).toBeDefined());
    });

    it('does not let an admin change the plan or the card', async () => {
      showOverview(MANAGEABLE);

      renderBillingTab('admin');

      const button = await waitFor(() => screen.getByTestId('subscribe-scale'));
      expect(button).toHaveProperty('disabled', true);
      expect(screen.queryByTestId('update-payment-method')).toBeNull();
    });
  });

  it('hides unsupported cancellation actions from provider capabilities', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: ACTIVE_PRO_OVERVIEW },
    });

    renderBillingTab('owner');

    await waitFor(() => expect(screen.getByTestId('current-plan')).toBeDefined());
    expect(screen.queryByTestId('cancel-period-end')).toBeNull();
    expect(screen.queryByTestId('cancel-immediately')).toBeNull();
  });

  it('renders immediate cancellation only when the provider advertises it', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: {
          ...ACTIVE_PRO_OVERVIEW,
          capabilities: { ...NO_CAPABILITIES, cancelImmediately: true },
        },
      },
    });

    renderBillingTab('owner');

    await waitFor(() => expect(screen.getByTestId('cancel-immediately')).toBeDefined());
    expect(screen.queryByTestId('cancel-period-end')).toBeNull();
  });

  it('refreshes the billing overview after a confirmed cancellation', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: {
          ...ACTIVE_PRO_OVERVIEW,
          capabilities: { ...NO_CAPABILITIES, cancelImmediately: true },
        },
      },
    });
    mocks.cancelSubscription.mockResolvedValue({ data: true });

    const { client } = renderBillingTab('owner');
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    fireEvent.click(await waitFor(() => screen.getByTestId('cancel-immediately')));
    fireEvent.click(await waitFor(() => screen.getByTestId('cancel-dialog-confirm')));

    await waitFor(() =>
      expect(mocks.cancelSubscription).toHaveBeenCalledWith({ timing: 'immediate' }),
    );
    // Regression: without this the dashboard kept showing the canceled
    // subscription as active until an unrelated navigation refetched it.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing', 'data', 'account-1'] });
    // The dialog closes itself once the mutation confirms.
    await waitFor(() => expect(screen.queryByTestId('cancel-dialog-confirm')).toBeNull());
  });

  it('reads the plan again when the checkout was already accepted', async () => {
    mocks.startCheckout.mockResolvedValue({ data: { kind: 'processing', intentId: 'intent-1' } });
    const { client } = renderBillingTab('owner');
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    fireEvent.click(await waitFor(() => screen.getByTestId('subscribe-pro')));

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['billing', 'data', 'account-1'] }),
    );
  });

  it('does not ask to fix a payment of a canceled subscription', async () => {
    const paymentHealth = {
      state: 'attention_required',
      lastAttemptAt: '2026-12-22T00:00:00Z',
      lastFailureCode: null,
    };
    const dataFor = (status: string) => ({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: { ...ACTIVE_PRO_OVERVIEW, status },
        paymentHealth,
      },
    });
    mocks.getBillingData.mockResolvedValue(dataFor('active'));
    const { unmount } = renderBillingTab('owner');
    await waitFor(() => expect(screen.getByText('El pago requiere atención')).toBeDefined());
    unmount();

    mocks.getBillingData.mockResolvedValue(dataFor('canceled'));
    renderBillingTab('owner');
    await waitFor(() => expect(screen.getByTestId('current-plan')).toBeDefined());
    expect(screen.queryByText('El pago requiere atención')).toBeNull();
  });

  it('explains inside the dialog that the cancellation failed', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: {
          ...ACTIVE_PRO_OVERVIEW,
          capabilities: { ...NO_CAPABILITIES, cancelImmediately: true },
        },
      },
    });
    mocks.cancelSubscription.mockResolvedValue({ data: null, error: 'cancel_failed' });

    renderBillingTab('owner');

    fireEvent.click(await waitFor(() => screen.getByTestId('cancel-immediately')));
    fireEvent.click(await waitFor(() => screen.getByTestId('cancel-dialog-confirm')));

    await waitFor(() =>
      expect(screen.getByTestId('cancel-error').textContent).toBe(
        'No pudimos confirmar la cancelación. Revisa el estado de tu suscripción antes de intentarlo de nuevo.',
      ),
    );
    expect(screen.getByTestId('cancel-dialog-confirm')).toBeDefined();
  });

  it('shows a loading state on the confirm dialog while the cancellation is in flight', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: {
          ...ACTIVE_PRO_OVERVIEW,
          capabilities: { ...NO_CAPABILITIES, cancelImmediately: true },
        },
      },
    });
    mocks.cancelSubscription.mockReturnValue(new Promise(() => {}));

    renderBillingTab('owner');

    fireEvent.click(await waitFor(() => screen.getByTestId('cancel-immediately')));
    const confirmButton = await waitFor(() => screen.getByTestId('cancel-dialog-confirm'));
    fireEvent.click(confirmButton);

    await waitFor(() => expect(confirmButton).toHaveProperty('disabled', true));
    expect(confirmButton.textContent).toContain('Cancelando');
  });

  it('shows the paid-through end date and no cancel actions once the subscription is canceled', async () => {
    // Regression: a canceled subscription that still has paid access kept
    // reading "Se renueva el …" and offering "Cancelar ahora", so it looked
    // as if it were still subscribed.
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: {
          ...ACTIVE_PRO_OVERVIEW,
          status: 'canceled',
          capabilities: { ...NO_CAPABILITIES, cancelImmediately: true, cancelAtPeriodEnd: true },
        },
      },
    });

    renderBillingTab('owner');

    const panel = await waitFor(() => screen.getByTestId('current-plan'));
    expect(panel.textContent).toContain('Cancelada');
    expect(panel.textContent).toContain('Acceso hasta el');
    expect(panel.textContent).not.toContain('Se renueva el');
    expect(screen.queryByTestId('cancel-immediately')).toBeNull();
    expect(screen.queryByTestId('cancel-period-end')).toBeNull();
    // Explains what happens next, so it does not read like an active plan.
    const detail = screen.getByTestId('canceled-access-detail').textContent;
    expect(detail).toContain('todos los beneficios de Pro');
    expect(detail).toContain('pasarás automáticamente al plan Free');
  });

  it('marks the plan card as canceled and explains when subscribing again is possible', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [PLAN_FREE, PLAN_PRO],
        overview: { ...ACTIVE_PRO_OVERVIEW, status: 'canceled' },
      },
    });

    renderBillingTab('owner');

    const badge = await waitFor(() => screen.getByTestId('plan-badge-pro'));
    expect(badge.textContent).toContain('Cancelado · hasta');
    expect(badge.textContent).not.toContain('Plan actual');
    const subscribe = screen.getByTestId('subscribe-pro');
    expect(subscribe.textContent).toContain('Podrás volver a suscribirte el');
    expect(subscribe).toHaveProperty('disabled', true);
    expect(screen.getByTestId('subscription-status-chip').textContent).toBe('Cancelada');
  });

  it('keeps announcing the renewal date while the subscription is active', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: { plans: [PLAN_FREE, PLAN_PRO], overview: ACTIVE_PRO_OVERVIEW },
    });

    renderBillingTab('owner');

    const panel = await waitFor(() => screen.getByTestId('current-plan'));
    expect(panel.textContent).toContain('Se renueva el');
    expect(panel.textContent).not.toContain('Acceso hasta el');
    // The amber "canceled" treatment must not leak onto an active plan.
    expect(screen.getByTestId('plan-badge-pro').textContent).toBe('Plan actual');
    expect(screen.queryByTestId('subscription-status-chip')).toBeNull();
    expect(screen.queryByTestId('canceled-access-detail')).toBeNull();
  });

  it('shows Chilean prices without offering an unavailable annual checkout', async () => {
    mocks.getBillingData.mockResolvedValue({
      data: {
        plans: [
          { ...PLAN_FREE, currency: 'CLP' },
          { ...PLAN_PRO, name: 'Plus', price: 19_990, currency: 'CLP' },
          {
            ...PLAN_PRO,
            slug: 'scale',
            name: 'Pro',
            price: 102_990,
            currency: 'CLP',
          },
        ],
        overview: null,
      },
    });

    renderBillingTab('owner');

    await waitFor(() => expect(screen.getByText(/19[.\s]990/)).toBeDefined());
    expect(screen.queryByText(es.Billing.toggle_yearly)).toBeNull();
  });
});
