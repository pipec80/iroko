'use client';

import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import {
  cancelSubscription,
  changePlan,
  getCheckoutConfirmation,
  getBillingData,
  listInvoices,
  startCheckout,
  startPaymentMethodUpdate,
  type BillingOverview,
  type Invoice,
  type PlanRow,
} from '@/app/[locale]/dashboard/billing/actions';
import { PlanViewedTracker } from '@/components/analytics/plan-viewed-tracker';
import { BillingPaymentHealthNotice } from '@/components/dashboard/org/billing-payment-health-notice';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRouter } from '@/i18n/routing';
import { logClient } from '@/lib/logger-client';
import { getPlanItems } from '@/lib/billing/presentation';
import { canManageBilling, canReadBilling, type MembershipRole } from '@/lib/permissions';
import { cn } from '@/lib/utils';

type Interval = 'month' | 'year';

const SUBSCRIPTION_STATUS_KEYS: Record<string, string> = {
  trialing: 'status_trialing',
  active: 'status_active',
  past_due: 'status_past_due',
  canceled: 'status_canceled',
  paused: 'status_paused',
  unpaid: 'status_unpaid',
  incomplete: 'status_incomplete',
};

const INVOICE_STATUS_KEYS: Record<string, string> = {
  draft: 'invoice_status_draft',
  open: 'invoice_status_open',
  paid: 'invoice_status_paid',
  void: 'invoice_status_void',
  uncollectible: 'invoice_status_uncollectible',
};

/** States whose subscription still blocks a new purchase. */
const BLOCKING_STATUSES = ['trialing', 'active', 'past_due', 'paused'];

/** States that can still charge but give no paid access. */
const NO_ACCESS_STATUSES = ['past_due', 'paused'];

function toDisplayAmount(amount: number, currency: string): number {
  return currency === 'CLP' ? amount : amount / 100;
}

export function BillingTab({
  currentUserRole,
  accountId,
}: {
  currentUserRole: MembershipRole | null;
  accountId: string;
}) {
  const t = useTranslations('Billing');
  const locale = useLocale();
  const searchParams = useSearchParams();
  const preapprovalId = searchParams.get('preapproval_id');
  const router = useRouter();
  const queryClient = useQueryClient();
  const checkoutInFlight = useRef(false);
  const [interval, setInterval] = useState<Interval>('month');
  const [confirmationRun, setConfirmationRun] = useState(0);
  const [confirmationAttempts, setConfirmationAttempts] = useState(0);
  const canManage = canManageBilling(currentUserRole);
  const [planToConfirm, setPlanToConfirm] = useState<PlanRow | null>(null);

  const { data, isPending, error } = useQuery({
    queryKey: ['billing', 'data', accountId],
    queryFn: async () => {
      const result = await getBillingData();
      if (result.error || !result.data) throw new Error(result.error ?? 'fetch_failed');
      return result.data;
    },
    retry: false,
  });

  const confirmation = useQuery({
    queryKey: ['billing', 'checkout-confirmation', accountId, preapprovalId, confirmationRun],
    queryFn: async () => {
      const result = await getCheckoutConfirmation({ externalSubscriptionId: preapprovalId ?? '' });
      if (result.error || !result.data) throw new Error(result.error ?? 'fetch_failed');
      setConfirmationAttempts((attempts) => attempts + 1);
      return result.data;
    },
    enabled: Boolean(preapprovalId),
    refetchInterval: (query) =>
      query.state.data?.state === 'pending' && query.state.dataUpdateCount < 20 ? 3_000 : false,
    retry: false,
  });

  const checkout = useMutation({
    mutationFn: async (plan: { slug: string; interval: Interval }) => {
      const result = await startCheckout({ planSlug: plan.slug, interval: plan.interval });
      if (result.error || !result.data) throw new Error(result.error ?? 'checkout_failed');
      return result.data;
    },
    onSuccess: (result) => {
      if (result.kind === 'redirect') {
        window.location.href = result.url;
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['billing', 'data', accountId] });
    },
    onSettled: () => {
      checkoutInFlight.current = false;
    },
    // Sin esto un not_authorized (el backend ya valida el rol Owner) quedaba
    // solo en checkout.error, que nada en este componente renderizaba — el
    // fallo desaparecía en silencio.
    onError: (err: unknown) => {
      logClient.error(
        { action: 'billing.checkout' },
        err instanceof Error ? err.message : 'checkout failed',
      );
    },
  });

  const planChange = useMutation({
    mutationFn: async (planSlug: string) => {
      const result = await changePlan({ planSlug });
      if (result.error) throw new Error(result.error);
    },
    onSettled: () => {
      setPlanToConfirm(null);
      return queryClient.invalidateQueries({ queryKey: ['billing', 'data', accountId] });
    },
    onError: (err: unknown) => {
      logClient.error(
        { action: 'billing.plan_change' },
        err instanceof Error ? err.message : 'plan change failed',
      );
    },
  });

  useEffect(() => {
    if (confirmation.data?.state !== 'confirmed') return;

    void queryClient.invalidateQueries({ queryKey: ['billing', 'data', accountId] });
    void queryClient.invalidateQueries({ queryKey: ['billing', 'invoices', accountId] });

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('preapproval_id');
    const suffix = nextParams.toString();
    router.replace(suffix ? `/dashboard/billing?${suffix}` : '/dashboard/billing', {
      scroll: false,
    });
  }, [accountId, confirmation.data?.state, queryClient, router, searchParams]);

  const beginCheckout = (plan: { slug: string; interval: Interval }) => {
    if (checkoutInFlight.current) return;
    checkoutInFlight.current = true;
    checkout.mutate(plan);
  };

  if (isPending) {
    return <p className="text-muted-foreground text-[13px]">{t('billing_loading')}</p>;
  }
  if (error) {
    return (
      <p className="text-[13px]" style={{ color: 'var(--color-poppy)' }}>
        {t('billing_error')}
      </p>
    );
  }

  const plans = data.plans.filter((p) => p.interval === interval || p.slug === 'free');
  const hasAnnualPlans = data.plans.some((plan) => plan.interval === 'year');
  const overview = data.overview;
  const planWithAccess =
    overview && !NO_ACCESS_STATUSES.includes(overview.status) ? overview.planSlug : 'free';
  const currentPlanSlug = canReadBilling(currentUserRole) || overview ? planWithAccess : null;
  const checkoutAvailable = data.checkoutAvailable ?? true;
  const isCheckoutConfirmationTimedOut = Boolean(
    preapprovalId && confirmation.data?.state === 'pending' && confirmationAttempts >= 20,
  );
  const isAwaitingCheckoutConfirmation = Boolean(
    preapprovalId &&
    !isCheckoutConfirmationTimedOut &&
    (confirmation.isPending || confirmation.data?.state === 'pending'),
  );
  const hasBlockingPaidSubscription = Boolean(
    overview && overview.planSlug !== 'free' && BLOCKING_STATUSES.includes(overview.status),
  );
  const canChangePlan = Boolean(
    overview?.status === 'active' &&
    !overview.cancelAtPeriodEnd &&
    overview.capabilities.changePlan,
  );
  const planChangeFor = (plan: PlanRow): PlanChangeState => {
    const isOtherPaidPlan = plan.slug !== 'free' && plan.slug !== overview?.planSlug;
    if (!canChangePlan || !isOtherPaidPlan || plan.interval !== overview?.planInterval) return null;
    if (!overview.pendingPlanSlug) return 'available';
    return overview.pendingPlanSlug === plan.slug ? 'scheduled' : 'blocked';
  };

  const formatPrice = (plan: PlanRow) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: plan.currency }).format(
      toDisplayAmount(plan.price, plan.currency),
    );

  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));

  // Fecha hasta la que sigue vigente el plan de una suscripción ya cancelada.
  const accessEndsOn =
    overview?.status === 'canceled' && overview.currentPeriodEnd ?
      formatDate(overview.currentPeriodEnd)
    : null;

  return (
    <div className="space-y-8">
      <PlanViewedTracker source="billing_page" />
      {!canManage && (
        <p
          role="status"
          className="rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>
          {t('readonly_notice')}
        </p>
      )}
      {checkout.isError && (
        <p
          role="alert"
          className="rounded-lg px-3 py-2 text-[13px] font-medium"
          style={{ background: 'var(--color-poppy-wash)', color: 'var(--color-poppy)' }}>
          {t('checkout_error')}
        </p>
      )}
      {planChange.isError && (
        <p
          role="alert"
          data-testid="plan-change-error"
          className="rounded-lg px-3 py-2 text-[13px] font-medium"
          style={{ background: 'var(--color-poppy-wash)', color: 'var(--color-poppy)' }}>
          {t('plan_change_error')}
        </p>
      )}
      {checkout.data?.kind === 'processing' && (
        <p
          role="status"
          className="rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--color-info-wash)', color: 'var(--color-info)' }}>
          {t('checkout_processing')}
        </p>
      )}
      {checkout.data?.kind === 'needs_review' && (
        <p
          role="alert"
          className="rounded-lg px-3 py-2 text-[13px] font-medium"
          style={{ background: 'var(--color-warning-wash)', color: 'var(--color-warning)' }}>
          {t('checkout_needs_review')}
        </p>
      )}
      {isAwaitingCheckoutConfirmation && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--color-info-wash)', color: 'var(--color-info)' }}>
          <Loader2 aria-hidden className="size-4 animate-spin" />
          {t('checkout_confirming')}
        </p>
      )}
      {isCheckoutConfirmationTimedOut && (
        <div
          role="status"
          className="rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--color-warning-wash)', color: 'var(--color-warning)' }}>
          <p>{t('checkout_confirmation_timeout')}</p>
          <button
            type="button"
            className="mt-2 font-semibold underline underline-offset-2"
            onClick={() => {
              setConfirmationAttempts(0);
              setConfirmationRun((run) => run + 1);
            }}>
            {t('checkout_confirmation_retry')}
          </button>
        </div>
      )}
      {confirmation.data?.state === 'failed' && (
        <p
          role="alert"
          className="rounded-lg px-3 py-2 text-[13px] font-medium"
          style={{ background: 'var(--color-poppy-wash)', color: 'var(--color-poppy)' }}>
          {t('checkout_confirmation_failed')}
        </p>
      )}
      {confirmation.data?.state === 'not_found' && (
        <p
          role="status"
          className="rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>
          {t('checkout_confirmation_not_found')}
        </p>
      )}
      {!checkoutAvailable && (
        <p
          role="status"
          className="rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>
          {t('checkout_unavailable')}
        </p>
      )}
      <section>
        <div className="mb-4 flex items-center justify-between">
          <span className="eyebrow">{t('current_plan')}</span>
          {hasAnnualPlans && (
            <div className="border-border flex rounded-lg border p-0.5">
              <button
                type="button"
                onClick={() => setInterval('month')}
                className={cn(
                  'rounded-md px-3 py-1 text-[12px] font-semibold transition-colors',
                  interval === 'month' ? 'text-white' : 'text-muted-foreground',
                )}
                style={interval === 'month' ? { background: 'var(--color-cobalt)' } : undefined}>
                {t('toggle_monthly')}
              </button>
              <button
                type="button"
                onClick={() => setInterval('year')}
                className={cn(
                  'rounded-md px-3 py-1 text-[12px] font-semibold transition-colors',
                  interval === 'year' ? 'text-white' : 'text-muted-foreground',
                )}
                style={interval === 'year' ? { background: 'var(--color-cobalt)' } : undefined}>
                {t('toggle_yearly')}
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard
              key={`${plan.slug}-${plan.interval}`}
              plan={plan}
              isCurrent={currentPlanSlug === plan.slug}
              accessEndsOn={overview?.planSlug === plan.slug ? accessEndsOn : null}
              price={formatPrice(plan)}
              onSubscribe={() => beginCheckout({ slug: plan.slug, interval })}
              isSubscribing={checkout.isPending}
              isProcessing={checkout.isPending && checkout.variables?.slug === plan.slug}
              canManage={canManage}
              planChange={planChangeFor(plan)}
              isChangingPlan={planChange.isPending}
              onChangePlan={() => setPlanToConfirm(plan)}
              isCheckoutBlocked={
                hasBlockingPaidSubscription ||
                !checkoutAvailable ||
                isAwaitingCheckoutConfirmation ||
                confirmation.data?.state === 'confirmed' ||
                checkout.data?.kind === 'processing' ||
                checkout.data?.kind === 'needs_review'
              }
            />
          ))}
        </div>
      </section>

      {overview?.status !== 'canceled' && (
        <BillingPaymentHealthNotice paymentHealth={data.paymentHealth} />
      )}

      {overview && (
        <SubscriptionStatusPanel
          overview={overview}
          formatDate={formatDate}
          accountId={accountId}
          canManage={canManage}
          isChangingPlan={planChange.isPending}
          onKeepPlan={() => planChange.mutate(overview.planSlug)}
        />
      )}

      <PlanChangeDialog
        plan={planToConfirm}
        price={planToConfirm ? formatPrice(planToConfirm) : ''}
        currentPlanName={overview?.planName ?? ''}
        nextChargeOn={overview?.currentPeriodEnd ? formatDate(overview.currentPeriodEnd) : null}
        isSaving={planChange.isPending}
        onDismiss={() => setPlanToConfirm(null)}
        onConfirm={(plan) => planChange.mutate(plan.slug)}
      />

      {overview && <InvoiceHistory accountId={accountId} />}
    </div>
  );
}

/** `blocked`: another change is already scheduled and must be undone first. */
type PlanChangeState = 'available' | 'scheduled' | 'blocked' | null;

function PlanChangeDialog({
  plan,
  price,
  currentPlanName,
  nextChargeOn,
  isSaving,
  onDismiss,
  onConfirm,
}: {
  plan: PlanRow | null;
  price: string;
  currentPlanName: string;
  nextChargeOn: string | null;
  isSaving: boolean;
  onDismiss: () => void;
  onConfirm: (plan: PlanRow) => void;
}) {
  const t = useTranslations('Billing');

  return (
    <Dialog
      open={plan !== null}
      onOpenChange={(open) => {
        if (!open && !isSaving) onDismiss();
      }}>
      {plan && (
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('plan_change_title', { plan: plan.name })}</DialogTitle>
            <DialogDescription>
              {t('plan_change_body', {
                plan: plan.name,
                price,
                current: currentPlanName,
                hasDate: nextChargeOn ? 'yes' : 'no',
                date: nextChargeOn ?? '',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              disabled={isSaving}
              onClick={onDismiss}
              className="border-border text-foreground rounded-lg border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50">
              {t('cancel_dialog_dismiss')}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => onConfirm(plan)}
              data-testid="plan-change-confirm"
              className="btn-iron items-center justify-center gap-2">
              {isSaving && <Loader2 aria-hidden className="size-4 animate-spin" />}
              {isSaving ? t('plan_change_saving') : t('plan_change_confirm')}
            </button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function PlanCard({
  plan,
  isCurrent,
  accessEndsOn,
  price,
  onSubscribe,
  isSubscribing,
  isProcessing,
  canManage,
  planChange,
  isChangingPlan,
  onChangePlan,
  isCheckoutBlocked,
}: {
  plan: PlanRow;
  isCurrent: boolean;
  /** Fecha formateada hasta la que dura el plan si ya fue cancelado; null si sigue activo. */
  accessEndsOn: string | null;
  price: string;
  onSubscribe: () => void;
  isSubscribing: boolean;
  isProcessing: boolean;
  canManage: boolean;
  /** Set when this card changes the active subscription instead of starting a checkout. */
  planChange: PlanChangeState;
  isChangingPlan: boolean;
  onChangePlan: () => void;
  isCheckoutBlocked: boolean;
}) {
  const t = useTranslations('Billing');
  const catalogLabels = useTranslations('PublicCatalog');
  const locale = useLocale();
  const items = getPlanItems(plan, catalogLabels, locale);
  const isFree = plan.slug === 'free';
  const isCanceledWithAccess = isCurrent && accessEndsOn !== null;
  const isUnavailable =
    planChange ? planChange !== 'available' || isChangingPlan : isSubscribing || isCheckoutBlocked;

  return (
    <div
      className="card relative p-6"
      style={isCanceledWithAccess ? { borderColor: 'var(--color-warning)' } : undefined}
      data-testid={`plan-card-${plan.slug}`}>
      {isCurrent && (
        <div
          className="absolute -top-3 left-1/2 z-10 -translate-x-1/2 rounded-full px-3 py-1 text-[10px] font-black tracking-widest whitespace-nowrap text-white uppercase"
          style={{
            background: isCanceledWithAccess ? 'var(--color-warning)' : 'var(--color-cobalt)',
          }}
          data-testid={`plan-badge-${plan.slug}`}>
          {isCanceledWithAccess ?
            t('plan_canceled_badge', { date: accessEndsOn })
          : t('plan_current_badge')}
        </div>
      )}
      <h3 className="display-italic mb-1 text-2xl">{plan.name}</h3>
      <p className="text-muted-foreground mb-4 text-sm">{plan.description}</p>
      <div className="mb-4 flex items-baseline gap-1">
        <span className="mono text-foreground text-2xl font-bold">{price}</span>
        {!isFree && (
          <span className="text-muted-foreground text-sm">/{t(`interval_${plan.interval}`)}</span>
        )}
      </div>
      {plan.trialDays > 0 && !isCurrent && (
        <p className="text-muted-foreground mb-4 text-[12px]">
          {t('plan_trial', { days: plan.trialDays })}
        </p>
      )}
      {items.length > 0 && (
        <ul className="text-muted-foreground mb-4 space-y-1 text-sm">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
      {!isFree && !isCurrent && (
        <p className="text-muted-foreground mb-2 text-[12px]">
          {t('plan_recurring_notice', { interval: plan.interval })}
        </p>
      )}
      <button
        type="button"
        disabled={isCurrent || isFree || !canManage || isUnavailable}
        onClick={planChange ? onChangePlan : onSubscribe}
        data-testid={`subscribe-${plan.slug}`}
        className={cn(
          'w-full items-center justify-center gap-2',
          isCurrent || isFree ? 'btn-outline' : 'btn-iron',
        )}>
        {isProcessing && <Loader2 aria-hidden className="size-4 animate-spin" />}
        {isProcessing ?
          t('checkout_redirecting')
        : isCanceledWithAccess ?
          t('plan_canceled_btn', { date: accessEndsOn })
        : isCurrent ?
          t('plan_current_badge')
        : isFree ?
          t('plan_free_btn')
        : planChange === 'scheduled' ?
          t('plan_change_scheduled_btn')
        : planChange ?
          t('plan_change_btn')
        : t('plan_subscribe_btn')}
      </button>
    </div>
  );
}

function periodEndMessageKey(overview: { status: string; cancelAtPeriodEnd: boolean }) {
  if (overview.status === 'canceled') return 'access_until';
  return overview.cancelAtPeriodEnd ? 'cancels_on' : 'renews_on';
}

function SubscriptionStatusPanel({
  overview,
  formatDate,
  accountId,
  canManage,
  isChangingPlan,
  onKeepPlan,
}: {
  overview: BillingOverview;
  formatDate: (value: string) => string;
  accountId: string;
  canManage: boolean;
  isChangingPlan: boolean;
  onKeepPlan: () => void;
}) {
  const t = useTranslations('Billing');
  const queryClient = useQueryClient();
  const [pendingTiming, setPendingTiming] = useState<'immediate' | 'period_end' | null>(null);

  const cancel = useMutation({
    mutationFn: async (timing: 'immediate' | 'period_end') => {
      const result = await cancelSubscription({ timing });
      if (result.error) throw new Error(result.error);
    },
    onSuccess: () => {
      setPendingTiming(null);
    },
    // También tras un error: el proveedor pudo cancelar aunque no lo confirmara.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['billing', 'data', accountId] });
    },
    onError: (err: unknown) => {
      logClient.error(
        { action: 'billing.cancel' },
        err instanceof Error ? err.message : 'cancel failed',
      );
    },
  });

  const openCancelDialog = (timing: 'immediate' | 'period_end') => {
    cancel.reset();
    setPendingTiming(timing);
  };

  const updatePaymentMethod = useMutation({
    mutationFn: async () => {
      const result = await startPaymentMethodUpdate();
      if (result.error || !result.data) throw new Error(result.error ?? 'operation_failed');
      return result.data.url;
    },
    onSuccess: (url) => {
      window.location.href = url;
    },
    onError: (err: unknown) => {
      logClient.error(
        { action: 'billing.payment_method_update' },
        err instanceof Error ? err.message : 'payment method update failed',
      );
    },
  });

  const statusLabel = t((SUBSCRIPTION_STATUS_KEYS[overview.status] ?? overview.status) as never);
  // Una suscripción ya cancelada conserva el plan hasta el fin del período
  // pagado: no se renueva ni se puede volver a cancelar.
  const isCanceled = overview.status === 'canceled';
  const isPaused = overview.status === 'paused';
  const isActive = overview.status === 'active';
  const nextChargeOn = overview.currentPeriodEnd ? formatDate(overview.currentPeriodEnd) : null;

  return (
    <section
      className="card relative overflow-hidden p-7"
      style={{
        background: 'var(--color-night)',
        color: 'var(--color-bone)',
        border: isCanceled ? '1px solid var(--color-warning)' : 0,
      }}
      data-testid="current-plan">
      <div className="iroko-grid pointer-events-none absolute inset-0 opacity-30" />
      <div className="relative">
        <span className="eyebrow-sm" style={{ color: 'var(--color-gold)' }}>
          {t('current_plan')}
        </span>
        <h3 className="display-italic mt-1 text-[32px]" style={{ color: 'var(--color-bone)' }}>
          {overview.planName}
        </h3>
        <p
          className="mt-2 flex items-center gap-2 text-sm"
          style={{ color: 'rgba(245,236,218,0.7)' }}>
          {t('status_label')}:
          {isCanceled ?
            <span
              className="chip chip-sm"
              style={{ background: 'var(--color-warning-wash)', color: 'var(--color-warning)' }}
              data-testid="subscription-status-chip">
              {statusLabel}
            </span>
          : statusLabel}
        </p>
        {overview.currentPeriodEnd && !isPaused && (
          <p
            className={cn('mt-1', isCanceled ? 'text-[15px] font-semibold' : 'text-[13px]')}
            style={{ color: isCanceled ? 'var(--color-gold)' : 'rgba(245,236,218,0.55)' }}>
            {t(periodEndMessageKey(overview), { date: formatDate(overview.currentPeriodEnd) })}
          </p>
        )}
        {isCanceled && overview.currentPeriodEnd && (
          <p
            className="mt-1 max-w-prose text-[13px]"
            style={{ color: 'rgba(245,236,218,0.7)' }}
            data-testid="canceled-access-detail">
            {t('access_until_detail', { plan: overview.planName })}
          </p>
        )}
        {isPaused && (
          <p
            className="mt-1 max-w-prose text-[13px]"
            style={{ color: 'rgba(245,236,218,0.7)' }}
            data-testid="paused-detail">
            {t('paused_detail')}
          </p>
        )}
        {isActive && overview.pendingPlanName && (
          <p
            className="mt-3 max-w-prose text-[13px]"
            style={{ color: 'var(--color-gold)' }}
            data-testid="plan-change-scheduled">
            {t('plan_change_scheduled', {
              plan: overview.pendingPlanName,
              hasDate: nextChargeOn ? 'yes' : 'no',
              date: nextChargeOn ?? '',
            })}
            {canManage && (
              <button
                type="button"
                disabled={isChangingPlan}
                onClick={onKeepPlan}
                data-testid="plan-change-undo"
                className="ml-2 font-semibold underline underline-offset-2 disabled:opacity-50">
                {t('plan_change_undo', { plan: overview.planName })}
              </button>
            )}
          </p>
        )}
        {updatePaymentMethod.isError && (
          <p role="alert" className="mt-3 text-[13px]" style={{ color: 'var(--color-gold)' }}>
            {t('payment_method_error')}
          </p>
        )}
        {canManage && isActive && overview.capabilities.updatePaymentMethod && (
          <button
            type="button"
            disabled={updatePaymentMethod.isPending}
            onClick={() => updatePaymentMethod.mutate()}
            data-testid="update-payment-method"
            className="mt-5 mr-3 rounded-lg border px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
            style={{ borderColor: 'rgba(245,236,218,0.25)', color: 'var(--color-bone)' }}>
            {updatePaymentMethod.isPending ? t('checkout_redirecting') : t('payment_method_btn')}
          </button>
        )}
        {canManage &&
          !isCanceled &&
          !overview.cancelAtPeriodEnd &&
          overview.capabilities.cancelAtPeriodEnd && (
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => openCancelDialog('period_end')}
              data-testid="cancel-period-end"
              className="mt-5 mr-3 rounded-lg border px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
              style={{ borderColor: 'rgba(245,236,218,0.25)', color: 'var(--color-bone)' }}>
              {t('cancel_btn')}
            </button>
          )}
        {canManage && !isCanceled && overview.capabilities.cancelImmediately && (
          <button
            type="button"
            disabled={cancel.isPending}
            onClick={() => openCancelDialog('immediate')}
            data-testid="cancel-immediately"
            className="mt-5 rounded-lg border px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
            style={{ borderColor: 'rgba(245,236,218,0.25)', color: 'var(--color-bone)' }}>
            {t('cancel_now_btn')}
          </button>
        )}
      </div>

      <Dialog
        open={pendingTiming !== null}
        onOpenChange={(open) => {
          if (!open && !cancel.isPending) setPendingTiming(null);
        }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('cancel_dialog_title')}</DialogTitle>
            <DialogDescription>
              {pendingTiming === 'immediate' ? t('cancel_now_confirm') : t('cancel_confirm')}
            </DialogDescription>
          </DialogHeader>
          {cancel.isError && (
            <p
              role="alert"
              data-testid="cancel-error"
              className="text-[13px] font-medium"
              style={{ color: 'var(--color-poppy)' }}>
              {t('cancel_error')}
            </p>
          )}
          <DialogFooter>
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => setPendingTiming(null)}
              className="border-border text-foreground rounded-lg border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50">
              {t('cancel_dialog_dismiss')}
            </button>
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => pendingTiming && cancel.mutate(pendingTiming)}
              data-testid="cancel-dialog-confirm"
              className="flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              style={{ border: 0, background: 'var(--color-poppy)' }}>
              {cancel.isPending && <Loader2 aria-hidden className="size-4 animate-spin" />}
              {cancel.isPending ? t('cancel_dialog_canceling') : t('cancel_dialog_confirm')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function InvoiceHistory({ accountId }: { accountId: string }) {
  const t = useTranslations('Billing');
  const locale = useLocale();

  const { data, isPending, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ['billing', 'invoices', accountId],
      queryFn: async ({ pageParam }) => {
        const result = await listInvoices({ cursor: pageParam ?? undefined });
        if (result.error || !result.data) throw new Error(result.error ?? 'fetch_failed');
        return result.data;
      },
      initialPageParam: null as { createdAt: string; id: string } | null,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      retry: false,
    });

  if (error?.message === 'not_authorized') return null;

  const entries: Invoice[] = data?.pages.flatMap((page) => page.entries) ?? [];

  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  const formatAmount = (invoice: Invoice) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: invoice.currency }).format(
      toDisplayAmount(invoice.amountPaid, invoice.currency),
    );

  return (
    <section>
      <span className="eyebrow mb-3 block">{t('history_title')}</span>

      {isPending ?
        <p className="text-muted-foreground text-[12px]">{t('billing_loading')}</p>
      : entries.length === 0 ?
        <p className="text-muted-foreground text-[12px]">{t('history_empty')}</p>
      : <div className="card overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left">
            <thead>
              <tr className="col-header table-header-row bg-surface-2">
                <th scope="col" className="px-[22px] py-3">
                  {t('col_date')}
                </th>
                <th scope="col" className="py-3 text-right">
                  {t('col_amount')}
                </th>
                <th scope="col" className="py-3 text-right">
                  {t('col_status')}
                </th>
                <th scope="col" className="px-[22px] py-3 text-right">
                  {t('col_receipt')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y text-sm">
              {entries.map((invoice) => (
                <tr key={invoice.id} className="hover:bg-surface-2 transition-colors">
                  <td className="mono text-muted-foreground px-[22px] py-[14px] text-[12px]">
                    {formatDate(invoice.createdAt)}
                  </td>
                  <td className="mono text-foreground py-[14px] text-right text-[13px] font-bold">
                    {formatAmount(invoice)}
                  </td>
                  <td className="py-[14px] text-right">
                    <span
                      className="chip chip-sm"
                      style={
                        invoice.status === 'paid' ?
                          { background: 'var(--color-success-wash)', color: 'var(--color-success)' }
                        : { background: 'var(--surface-2)', color: 'var(--text-secondary)' }
                      }>
                      {t((INVOICE_STATUS_KEYS[invoice.status] ?? invoice.status) as never)}
                    </span>
                  </td>
                  <td className="px-[22px] py-[14px] text-right">
                    {invoice.hostedUrl ?
                      <a
                        href={invoice.hostedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] font-black tracking-widest uppercase hover:underline"
                        style={{ color: 'var(--color-cobalt)' }}>
                        PDF
                      </a>
                    : <span className="mono text-muted-foreground text-[12px]">
                        {invoice.paymentReference ?
                          t('receipt_payment', { number: invoice.paymentReference })
                        : '—'}
                      </span>
                    }
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
      {hasNextPage && (
        <button
          type="button"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
          className="border-border text-foreground mt-4 rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50">
          {t('load_more')}
        </button>
      )}
    </section>
  );
}
