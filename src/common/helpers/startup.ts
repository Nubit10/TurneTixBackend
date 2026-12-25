type Read = (name: string) => string | undefined;

const MIN_SECRET_CHARS = 32;

export interface StartupReview {
  /** Con esto no se arranca en producción. */
  errors: string[];
  warnings: string[];
}

/**
 * Lo que hay que tener puesto para salir a internet (SPEC-57). En desarrollo
 * todo queda en aviso.
 */
export function reviewSettings(read: Read): StartupReview {
  const isProd = read('STAGE') === 'prod';
  const errors: string[] = [];
  const warnings: string[] = [];
  const secret = read('JWT_SECRET') ?? '';
  if (secret.length < MIN_SECRET_CHARS)
    (isProd ? errors : warnings).push(
      `JWT_SECRET tiene menos de ${MIN_SECRET_CHARS} caracteres: con una clave corta se pueden falsificar sesiones. Genera otra con: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
    );
  if (!isProd) return { errors, warnings };
  if (!read('SECRETS_KEY'))
    warnings.push(
      'SECRETS_KEY está vacía: los secretos se cifran con JWT_SECRET, y al cambiarla dejarían de leerse.',
    );
  if (read('TRUST_PROXY') !== '1')
    warnings.push(
      'TRUST_PROXY no está en 1: todas las personas se ven con la misma dirección, comparten los frenos y el registro de seguridad no sirve. Ponlo en 1 con nginx delante.',
    );
  if ((read('CORS_ORIGINS') ?? '').trim() === '*')
    warnings.push(
      'CORS_ORIGINS=* acepta peticiones desde cualquier página. Pon la dirección del panel.',
    );
  return { errors, warnings };
}

const isLocal = (host: string | undefined) =>
  !host || ['localhost', '127.0.0.1', '::1'].includes(host);

/**
 * SSL con la base. Antes, en producción se pedía siempre y sin revisar el
 * certificado: con la base en la misma VPS no arrancaba, y con una de afuera
 * cualquiera en el camino podía hacerse pasar por ella.
 */
export function databaseSsl(
  read: Read,
): false | { rejectUnauthorized: boolean } {
  const chosen = (read('DB_SSL') ?? '').trim().toLowerCase();
  if (chosen === 'no') return false;
  if (chosen === 'verificar') return { rejectUnauthorized: true };
  if (chosen === 'si') return { rejectUnauthorized: false };
  return read('STAGE') === 'prod' && !isLocal(read('DB_HOST'))
    ? { rejectUnauthorized: false }
    : false;
}

const DEFAULT_POOL = 20;

/** Conexiones a la base y cuánto se espera por ellas. */
export function databaseLimits(read: Read) {
  const declared = Number(read('DB_POOL'));
  return {
    max: Number.isInteger(declared) && declared > 0 ? declared : DEFAULT_POOL,
    // Sin esto, con la base caída cada petición esperaba para siempre.
    connectionTimeoutMillis: 10_000,
    // Una consulta de más de un minuto ya no la espera nadie.
    statement_timeout: 60_000,
    idle_in_transaction_session_timeout: 60_000,
  };
}

/** En producción, solo para esta máquina: a la API se entra por nginx. */
export const listenHost = (read: Read): string | undefined =>
  read('HOST')?.trim() || (read('STAGE') === 'prod' ? '127.0.0.1' : undefined);
