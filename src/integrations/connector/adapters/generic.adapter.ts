/**
 * EL ADAPTADOR GENÉRICO (SPEC-34, movido a adaptador en SPEC-40 sin cambiar
 * su comportamiento): el administrador describe cómo entrar, qué pedir y en
 * qué ruta JSON está cada campo.
 */
import type {
  ConnectorAuth,
  ConnectorMapping,
  ConnectorRequest,
} from '../helpers/connector-config';
import { callJson, ConnectorFailure } from '../helpers/connector-http';
import {
  fillTemplate,
  formatDate,
  mapItem,
  type MappedAppointment,
  type MappingError,
  readPath,
} from '../helpers/connector-mapping';
import type { AdapterRun, AgendaAdapter, DayRead } from './agenda-adapter';

export const MAX_ITEMS_PER_DAY = 20_000;

const failureText = (error: unknown) =>
  error instanceof ConnectorFailure
    ? error.message
    : error instanceof Error
      ? error.message
      : String(error);

export class GenericAdapter implements AgendaAdapter {
  readonly kind = 'generic' as const;
  private readonly tokens = new Map<string, { token: string; until: number }>();

  constructor(private readonly dev: () => boolean) {}

  forget(connectorId: string) {
    this.tokens.delete(connectorId);
  }

  /** Todas las páginas de un día, leídas con el mapeo. */
  async readDay(
    run: AdapterRun,
    date: string,
    timeZone: string,
  ): Promise<DayRead> {
    const request = run.connector.request as ConnectorRequest;
    const mapping = run.connector.mapping as ConnectorMapping;
    const raw: unknown[] = [];
    let page = request.pagination.startAt;
    let cursor = '';
    for (let n = 0; n < request.pagination.maxPages; n += 1) {
      const json = await this.fetchPage(run, {
        ...request.variables,
        date,
        dateFormatted: formatDate(date, mapping.dateFormat),
        page: String(page),
        cursor,
      });
      const list = readPath(json, mapping.listPath);
      if (!Array.isArray(list))
        throw new ConnectorFailure(
          `No encontré la lista de citas en "${mapping.listPath}".`,
        );
      raw.push(...(list as unknown[]));
      if (raw.length > MAX_ITEMS_PER_DAY)
        throw new ConnectorFailure(
          `Trajo más de ${MAX_ITEMS_PER_DAY} citas en un día.`,
        );
      const type = request.pagination.type;
      if (type === 'none' || list.length === 0) break;
      if (type === 'page') page += 1;
      if (type === 'cursor') {
        const next = readPath(json, request.pagination.cursorPath ?? '$');
        if (typeof next !== 'string' && typeof next !== 'number') break;
        if (next === '') break;
        cursor = String(next);
      }
    }

    const byId = new Map<string, MappedAppointment>();
    const keep = new Set<string>();
    const errors: MappingError[] = [];
    let ignored = 0;
    let otherDay = 0;
    raw.forEach((item, index) => {
      const result = mapItem(item, index, mapping, timeZone);
      if (result.kind === 'ignored') {
        ignored += 1;
        if (result.externalId) keep.add(result.externalId);
      } else if (result.kind === 'error') {
        errors.push(result.error);
        if (result.error.externalId) keep.add(result.error.externalId);
      } else if (result.item.date !== date) otherDay += 1;
      else byId.set(result.item.externalId, result.item);
    });
    return {
      date,
      received: raw.length,
      items: [...byId.values()],
      keep: [...keep],
      ignored,
      otherDay,
      errors,
    };
  }

  /** Una página, con las credenciales; un 401 con token vencido reintenta una vez. */
  private async fetchPage(
    run: AdapterRun,
    values: Record<string, string>,
  ): Promise<unknown> {
    const request = run.connector.request as ConnectorRequest;
    const auth = run.connector.auth as ConnectorAuth;
    const call = async () => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(request.headers))
        headers[k] = fillTemplate(v, values, 'raw');
      Object.assign(headers, await this.authHeaders(run));
      return callJson(
        {
          method: request.method,
          url: fillTemplate(request.url, values, 'url'),
          headers,
          body: request.body
            ? fillTemplate(request.body, values, 'json')
            : null,
        },
        this.dev(),
      );
    };
    try {
      return (await call()).json;
    } catch (error) {
      const renewable = auth.type === 'login' || auth.type === 'oauth2';
      if (
        renewable &&
        error instanceof ConnectorFailure &&
        error.status === 401 &&
        this.tokens.has(run.connector.id)
      ) {
        this.tokens.delete(run.connector.id);
        return (await call()).json;
      }
      throw error;
    }
  }

  private async authHeaders(run: AdapterRun): Promise<Record<string, string>> {
    const auth = run.connector.auth as ConnectorAuth;
    const s = run.secrets;
    switch (auth.type) {
      case 'basic':
        return {
          Authorization: `Basic ${Buffer.from(`${auth.username}:${s.password ?? ''}`).toString('base64')}`,
        };
      case 'bearer':
        return { Authorization: `Bearer ${s.token ?? ''}` };
      case 'header':
        return { [auth.headerName!]: s.headerValue ?? '' };
      case 'login':
      case 'oauth2':
        return { Authorization: `Bearer ${await this.tokenOf(run)}` };
      default:
        return {};
    }
  }

  /** El token del login previo o de OAuth2, guardado hasta que venza. */
  private async tokenOf(run: AdapterRun): Promise<string> {
    const { id } = run.connector;
    const auth = run.connector.auth as ConnectorAuth;
    const cached = this.tokens.get(id);
    if (cached && cached.until > Date.now()) return cached.token;
    const s = run.secrets;
    let token: unknown;
    let ttlMs: number;
    if (auth.type === 'login') {
      const { json } = await callJson(
        {
          method: 'POST',
          url: auth.loginUrl!,
          headers: {},
          body: fillTemplate(
            auth.loginBody!,
            { username: auth.username ?? '', password: s.password ?? '' },
            'json',
          ),
        },
        this.dev(),
      ).catch((error: unknown) => {
        throw new ConnectorFailure(
          `El login falló: ${failureText(error)}`,
          error instanceof ConnectorFailure ? error.status : null,
        );
      });
      token = readPath(json, auth.tokenPath!);
      ttlMs = (auth.tokenTtlMinutes ?? 30) * 60_000;
    } else {
      const form = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: auth.clientId ?? '',
        client_secret: s.clientSecret ?? '',
        ...(auth.scope ? { scope: auth.scope } : {}),
      });
      const { json } = await callJson(
        {
          method: 'POST',
          url: auth.tokenUrl!,
          headers: {},
          body: form.toString(),
          form: true,
        },
        this.dev(),
      ).catch((error: unknown) => {
        throw new ConnectorFailure(
          `OAuth2 falló: ${failureText(error)}`,
          error instanceof ConnectorFailure ? error.status : null,
        );
      });
      token = readPath(json, '$.access_token');
      const expires = Number(readPath(json, '$.expires_in'));
      ttlMs =
        (Number.isFinite(expires) && expires > 60 ? expires - 30 : 300) * 1000;
    }
    if (typeof token !== 'string' || !token)
      throw new ConnectorFailure(
        auth.type === 'login'
          ? `El login no devolvió el token en "${auth.tokenPath}".`
          : 'OAuth2 no devolvió access_token.',
      );
    // Una configuración sin guardar ("Probar" con cuerpo) no deja su token.
    if (!id.startsWith('prueba:'))
      this.tokens.set(id, { token, until: Date.now() + ttlMs });
    return token;
  }
}
