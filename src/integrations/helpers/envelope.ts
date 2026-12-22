/** El sobre de un evento: igual por webhook, WebSocket y consulta. */
export interface EventEnvelope {
  id: string;
  type: string;
  version: 1;
  occurredAt: string;
  business: { code: string };
  data: Record<string, unknown>;
}

export const toEnvelope = (
  event: {
    id: string;
    type: string;
    occurredAt: Date;
    data: Record<string, unknown>;
  },
  businessCode: string,
): EventEnvelope => ({
  id: event.id,
  type: event.type,
  version: 1,
  occurredAt: event.occurredAt.toISOString(),
  business: { code: businessCode },
  data: event.data,
});

/** ¿La conexión pidió este tipo de evento? */
export const wants = (subscribed: string[], type: string) =>
  type === 'ping' || subscribed.includes('*') || subscribed.includes(type);
