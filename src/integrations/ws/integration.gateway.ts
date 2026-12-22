import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import type { RawData, WebSocket } from 'ws';
import { CommandsService, Envelope } from '../core/commands.service';
import {
  IntegrationAuthService,
  IntegrationContext,
} from '../core/integration-auth.service';
import { IntegrationEventsService } from '../events/integration-events.service';
import {
  ConnectionsRegistry,
  send,
  SocketClient,
} from './connections.registry';

export const WS_PATH = '/api/v1/integration/ws';
const AUTH_TIMEOUT_MS = 10_000;
const PING_EVERY_MS = 30_000;
const MAX_MESSAGE_CHARS = 1024 * 1024;

/**
 * WebSocket de integración (SPEC-32, sección D): comandos y eventos por el
 * mismo canal. Mensajes JSON; el sobre del comando es el mismo de la API.
 *
 *   cliente → { type: 'auth', apiKey, after? }     (o Authorization en el handshake)
 *   servidor → { type: 'ready', integration, business, resumedFrom }
 *   cliente → { id, type: '<comando>', data }       servidor → { type: 'reply', id, ok, status, data | error }
 *   servidor → { type: 'event', event }             (si tiene events:read)
 */
@WebSocketGateway({ path: WS_PATH })
export class IntegrationGateway implements OnGatewayConnection {
  private readonly logger = new Logger(IntegrationGateway.name);

  constructor(
    private readonly auth: IntegrationAuthService,
    private readonly commands: CommandsService,
    private readonly events: IntegrationEventsService,
    private readonly connections: ConnectionsRegistry,
  ) {}

  handleConnection(socket: WebSocket, request: IncomingMessage) {
    const ip = request.socket.remoteAddress ?? null;
    const url = new URL(request.url ?? '/', 'http://localhost');
    let ctx: IntegrationContext | null = null;
    let client: SocketClient | null = null;
    let alive = true;
    // Un mensaje a la vez: las respuestas salen en el orden de llegada.
    let queue: Promise<void> = Promise.resolve();
    const enqueue = (job: () => Promise<void>) => {
      queue = queue
        .then(job)
        .catch((error) =>
          this.logger.error(
            error instanceof Error ? error.stack : String(error),
          ),
        );
    };

    const authTimer = setTimeout(() => {
      if (!ctx) socket.close(4001, 'Falta autenticarse (mensaje auth).');
    }, AUTH_TIMEOUT_MS);
    const pinger = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, PING_EVERY_MS);
    socket.on('pong', () => {
      alive = true;
    });

    const authenticate = async (
      apiKey: string | undefined,
      after: string | null,
    ) => {
      try {
        ctx = await this.auth.byApiKey(apiKey, ip);
      } catch (error) {
        send(socket, { type: 'error', error: this.commands.errorBody(error) });
        socket.close(4001, 'Llave inválida.');
        return;
      }
      clearTimeout(authTimer);
      client = { socket, integration: ctx.integration, openedAt: Date.now() };
      // Primero se registra y después se reanuda: mejor repetido que perdido.
      this.connections.add(client);
      const ready = await this.commands.execute(ctx, { type: 'ping' });
      send(socket, {
        type: 'ready',
        ...(ready.data as object),
        resumedFrom: after,
      });
      if (after && ctx.integration.scopes.includes('events:read')) {
        try {
          for (const event of await this.events.since(ctx, after))
            send(socket, { type: 'event', event });
        } catch (error) {
          send(socket, {
            type: 'error',
            error: this.commands.errorBody(error),
          });
        }
      }
    };

    const header = request.headers.authorization;
    if (header)
      enqueue(() =>
        authenticate(
          header.replace(/^Bearer\s+/i, ''),
          url.searchParams.get('after'),
        ),
      );

    socket.on('message', (raw: RawData, isBinary: boolean) =>
      enqueue(async () => {
        const message = parse(raw, isBinary);
        if (!message) {
          send(socket, {
            type: 'error',
            error: {
              statusCode: 400,
              code: 'validation_failed',
              message: 'El mensaje tiene que ser un objeto JSON (texto).',
            },
          });
          return;
        }
        if (!ctx) {
          if (message.type !== 'auth') {
            send(socket, {
              type: 'error',
              error: {
                statusCode: 401,
                code: 'invalid_api_key',
                message:
                  'El primer mensaje es { "type": "auth", "apiKey": "dtk_live_…" }.',
              },
            });
            socket.close(4001, 'Falta autenticarse.');
            return;
          }
          await authenticate(
            typeof message.apiKey === 'string' ? message.apiKey : undefined,
            typeof message.after === 'string' ? message.after : null,
          );
          return;
        }
        if (message.type === 'auth') return;
        let reply;
        try {
          this.auth.hit(ctx);
          reply = await this.commands.execute(
            ctx,
            message as unknown as Envelope,
          );
        } catch (error) {
          reply = this.commands.failure(
            typeof message.id === 'string' ? message.id : null,
            error,
          );
        }
        send(socket, { type: 'reply', ...reply });
      }),
    );

    socket.on('close', () => {
      clearTimeout(authTimer);
      clearInterval(pinger);
      if (client) this.connections.remove(client);
    });
    socket.on('error', () => undefined);
  }
}

function parse(
  raw: RawData,
  isBinary: boolean,
): Record<string, unknown> | null {
  if (isBinary) return null;
  const text = Buffer.isBuffer(raw)
    ? raw.toString('utf8')
    : Array.isArray(raw)
      ? Buffer.concat(raw).toString('utf8')
      : Buffer.from(raw).toString('utf8');
  if (text.length > MAX_MESSAGE_CHARS) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
