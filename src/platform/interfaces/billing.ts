/** Cada cuánto paga un cliente (SPEC-56). */
export enum BillingPeriod {
  MONTHLY = 'MONTHLY',
  QUARTERLY = 'QUARTERLY',
  SEMIANNUAL = 'SEMIANNUAL',
  ANNUAL = 'ANNUAL',
}

/** De qué tipo es: cambia los días de plazo después del vencimiento. */
export enum ClientKind {
  PRIVATE = 'PRIVATE',
  PUBLIC = 'PUBLIC',
}

export enum ClientStatus {
  NO_PLAN = 'NO_PLAN',
  /** En su periodo gratuito: usa todo y todavía no paga (SPEC-64). */
  TRIAL = 'TRIAL',
  ACTIVE = 'ACTIVE',
  EXPIRING = 'EXPIRING',
  /** Venció y corre el plazo: todo funciona. */
  OVERDUE = 'OVERDUE',
  /** Terminó el plazo: se sigue llamando, pero no se crea nada nuevo. */
  RESTRICTED = 'RESTRICTED',
  /** Solo por orden del dueño: nadie entra. */
  SUSPENDED = 'SUSPENDED',
}

export enum PaymentConcept {
  SUBSCRIPTION = 'SUBSCRIPTION',
  OTHER = 'OTHER',
}

export enum PaymentTiming {
  ADVANCE = 'ADVANCE',
  ON_TIME = 'ON_TIME',
  LATE = 'LATE',
}
