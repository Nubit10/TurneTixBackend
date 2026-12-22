import { Integration } from '../entities/integration.entity';

/** Lo que ve el panel: nunca la llave ni los secretos. */
export function toPublicIntegration(i: Integration, connected = 0) {
  return {
    id: i.id,
    name: i.name,
    isActive: i.isActive,
    scopes: i.scopes,
    keyPrefix: i.keyPrefix,
    events: i.events,
    webhook: {
      url: i.webhookUrl,
      failures: i.webhookFailures,
      disabled: i.webhookDisabled,
    },
    websocketConnections: connected,
    lastUsedAt: i.lastUsedAt,
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  };
}
