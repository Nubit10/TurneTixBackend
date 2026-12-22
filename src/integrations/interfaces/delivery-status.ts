/** Estado de la entrega de un evento al webhook (SPEC-32). */
export enum DeliveryStatus {
  PENDING = 'PENDING',
  DELIVERED = 'DELIVERED',
  FAILED = 'FAILED',
}
