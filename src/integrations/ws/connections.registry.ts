import { Injectable } from '@nestjs/common';
import type { WebSocket } from 'ws';
import { Integration } from '../entities/integration.entity';
import { EventEnvelope, wants } from '../helpers/envelope';

export const MAX_SOCKETS_PER_INTEGRATION = 3;
/** Canales abiertos a la vez, con llave o sin ella (SPEC-57). */
export const MAX_SOCKETS = 500;
export const MAX_SOCKETS_PER_NETWORK = 20;
/** Lo que se guarda para quien no lee; de ahí en adelante se corta. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

export interface SocketClient {
  socket: WebSocket;
  integration: Integration;
  openedAt: number;
}

/** Los WebSocket abiertos de cada conexión (memoria del proceso). */
@Injectable()
export class ConnectionsRegistry {
  private readonly byIntegration = new Map<string, Set<SocketClient>>();
  private readonly byNetwork = new Map<string, number>();
  private open = 0;

  /** Ocupa un lugar y devuelve cómo soltarlo; null si ya no caben más. */
  enter(network: string): (() => void) | null {
    const own = this.byNetwork.get(network) ?? 0;
    if (this.open >= MAX_SOCKETS || own >= MAX_SOCKETS_PER_NETWORK) return null;
    this.open += 1;
    this.byNetwork.set(network, own + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.open -= 1;
      const rest = (this.byNetwork.get(network) ?? 1) - 1;
      if (rest > 0) this.byNetwork.set(network, rest);
      else this.byNetwork.delete(network);
    };
  }

  add(client: SocketClient) {
    const set = this.byIntegration.get(client.integration.id) ?? new Set();
    // El cuarto cierra el más viejo (4009).
    while (set.size >= MAX_SOCKETS_PER_INTEGRATION) {
      const oldest = [...set].sort((a, b) => a.openedAt - b.openedAt)[0];
      set.delete(oldest);
      oldest.socket.close(4009, 'Reemplazada por una conexión más nueva.');
    }
    set.add(client);
    this.byIntegration.set(client.integration.id, set);
  }

  remove(client: SocketClient) {
    const set = this.byIntegration.get(client.integration.id);
    set?.delete(client);
    if (set && !set.size) this.byIntegration.delete(client.integration.id);
  }

  count(integrationId: string) {
    return this.byIntegration.get(integrationId)?.size ?? 0;
  }

  /** Cierra todos los de una conexión (apagada, borrada, llave nueva). */
  closeAll(integrationId: string, code: number, reason: string) {
    for (const client of this.byIntegration.get(integrationId) ?? [])
      client.socket.close(code, reason);
    this.byIntegration.delete(integrationId);
  }

  /** Cambió la suscripción: los abiertos la usan desde ya. */
  refresh(integration: Integration) {
    for (const client of this.byIntegration.get(integration.id) ?? [])
      client.integration = integration;
  }

  /** Empuja un evento a los canales de ese negocio que lo pidieron. */
  broadcast(businessId: string, event: EventEnvelope) {
    for (const set of this.byIntegration.values())
      for (const client of set) {
        const i = client.integration;
        if (i.businessId !== businessId) continue;
        if (!i.scopes.includes('events:read') || !wants(i.events, event.type))
          continue;
        send(client.socket, { type: 'event', event });
      }
  }
}

export function send(socket: WebSocket, message: unknown) {
  if (socket.readyState !== 1) return;
  // Conectado pero sin leer: lo pendiente se acumularía en la memoria.
  if (socket.bufferedAmount > MAX_BUFFERED_BYTES) return socket.terminate();
  socket.send(JSON.stringify(message));
}
