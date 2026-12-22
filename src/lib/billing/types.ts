import type { ProviderCapabilities } from './capabilities';
import type { NormalizedBillingEvent } from './events';

export type ProviderName = 'mock' | 'stripe' | 'paddle' | 'lemonsqueezy' | 'mercadopago';

export type SubscriptionStatus =
  'trialing' | 'active' | 'past_due' | 'canceled' | 'paused' | 'unpaid' | 'incomplete';

export type PlanInterval = 'month' | 'year';

export interface CheckoutParams {
  accountId: string;
  customerEmail: string;
  planSlug: string;
  interval: PlanInterval;
  successUrl: string;
  cancelUrl: string;
  /** Durable local correlation id when checkout creation is coordinated. */
  externalReference?: string;
}

export interface CheckoutResult {
  url: string;
  externalCheckoutId?: string;
  externalSubscriptionId?: string;
}

export type CheckoutStartResult =
  | { kind: 'redirect'; url: string; intentId: string }
  | { kind: 'processing'; intentId: string }
  | { kind: 'needs_review'; intentId: string };

export interface PortalParams {
  externalCustomerId: string;
  returnUrl: string;
}

export type CancellationTiming = 'immediate' | 'period_end';

export interface CancelSubscriptionParams {
  externalSubscriptionId: string;
  timing: CancellationTiming;
}

export interface ChangePlanParams {
  externalSubscriptionId: string;
  planName: string;
  amount: number;
  currency: string;
}

/** Context supplied by the HTTP receiver but not embedded in every provider body. */
export interface WebhookVerificationContext {
  /** Mercado Pago signs the `data.id` URL query parameter, when supplied. */
  dataId?: string;
  /** Provider notification identifier used as the durable delivery idempotency key. */
  webhookId?: string;
}

/** A verified notification that has no billing state to change in Iroko. */
export interface AcknowledgedWebhook {
  provider: ProviderName;
  type: 'webhook_acknowledged';
  reason:
    | 'unlinked_payment'
    | 'payment_pending'
    | 'payment_status_divergence'
    | 'unsupported_topic'
    | 'unrelated_resource';
  externalEventId: string;
  resourceType: 'payment' | 'subscription' | 'unknown';
  resourceId: string;
  observedStatus?: string;
  raw: unknown;
}

export type BillingAnomalyType =
  | 'refund'
  | 'partial_refund'
  | 'chargeback'
  | 'mediation'
  | 'status_divergence'
  | 'unresolved_payment'
  | 'claim';

/** Minimal, normalized financial evidence retained for separate manual review. */
export interface FinancialAnomalyObservation {
  anomalyType: BillingAnomalyType;
  externalResourceId: string;
  observedStatus?: string;
  originalAmount?: number;
  affectedAmount?: number;
  currency?: string;
}

/** A verified Mercado Pago financial observation that must not enter the billing reducer. */
export interface FinancialAnomalyWebhook {
  provider: 'mercadopago';
  type: 'financial_anomaly_observed';
  externalEventId: string;
  /** Null only for a claim that could not be tied to a subscription. */
  accountReference: string | null;
  externalSubscriptionId: string | null;
  observation: FinancialAnomalyObservation;
  raw: unknown;
}

/** A signed adverse Mercado Pago payment that lacks a durable local correlation identity. */
export interface WebhookCorrelationFailure {
  provider: 'mercadopago';
  type: 'webhook_correlation_failed';
  externalEventId: string;
  resourceType: 'payment';
  resourceId: string;
  reason: 'missing_external_reference' | 'missing_preapproval_id';
  raw: unknown;
}

/**
 * A signed notification whose fetched resource is malformed. Distinct from a
 * failed signature check so operators can tell the two apart in logs and codes.
 */
export interface WebhookRejected {
  provider: 'mercadopago';
  type: 'webhook_rejected';
  externalEventId: string;
  reason: 'invalid_resource';
  resourceType: 'subscription' | 'payment';
  resourceId: string;
}

export interface ProviderRecoveryInput {
  resourceType: 'payment';
  resourceId: string;
}

/** A bounded, opaque page request for invoices belonging to one subscription. */
export interface InvoiceDiscoveryInput {
  externalSubscriptionId: string;
  modifiedSince: string;
  pageSize: number;
  cursor?: string;
}

/** Provider-normalized invoice events plus scan-local paging progress. */
export interface InvoiceDiscoveryPage {
  events: NormalizedBillingEvent[];
  financialAnomalies?: FinancialAnomalyObservation[];
  nextCursor: string | null;
  providerWatermark: string | null;
}

export type ProviderRecoveryResult =
  | { kind: 'event'; event: NormalizedBillingEvent }
  | { kind: 'pending' }
  | { kind: 'unrelated' }
  | { kind: 'anomaly'; observation: FinancialAnomalyObservation };

export interface SubscriptionSnapshot {
  externalSubscriptionId: string;
  status: SubscriptionStatus;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd: boolean;
  providerModifiedAt?: string;
  providerVersion?: string;
}
export type ProviderWebhookResult =
  | NormalizedBillingEvent
  | AcknowledgedWebhook
  | FinancialAnomalyWebhook
  | WebhookCorrelationFailure
  | WebhookRejected;

export interface PaymentProvider {
  readonly name: ProviderName;
  readonly capabilities: ProviderCapabilities;
  createCheckout(params: CheckoutParams): Promise<CheckoutResult>;
  createPortalSession?(params: PortalParams): Promise<{ url: string }>;
  cancelSubscription?(params: CancelSubscriptionParams): Promise<void>;
  /** Provider-hosted page where the subscriber replaces the card. */
  getPaymentMethodUpdateUrl?(externalSubscriptionId: string): Promise<string>;
  /** Changes the price of the next charges; it never charges or prorates now. */
  changePlan?(params: ChangePlanParams): Promise<void>;
  verifyWebhook(
    rawBody: string,
    signature: string,
    context?: WebhookVerificationContext,
  ): Promise<ProviderWebhookResult | null>;
  recoverResource?(input: ProviderRecoveryInput): Promise<ProviderRecoveryResult>;
  discoverSubscriptionInvoices?(input: InvoiceDiscoveryInput): Promise<InvoiceDiscoveryPage>;
  getSubscriptionSnapshot?(externalSubscriptionId: string): Promise<SubscriptionSnapshot | null>;
}
