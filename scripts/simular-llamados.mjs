#!/usr/bin/env node
/**
 * Simula llamados en la cartelera, SOLO EN LOCAL, por la API real: así el
 * televisor los recibe en vivo (`ticket.called`), con su voz, igual que en la
 * sala.
 *
 * Por cada médico (uno por consultorio, con citas hoy y sin turno abierto):
 *   1. registra la llegada de su primera cita pendiente   (POST /appointments/:id/arrival)
 *   2. usa su PIN o le sortea uno si no tiene             (GET /professional-pins, POST /professionals/:id/pin)
 *   3. entra como médico                                  (POST /doctor/session)
 *   4. llama al siguiente (confirma si es antes de hora)  (POST /doctor/tickets/next)
 *   5. cierra la sesión del médico                        (DELETE /doctor/session)
 *
 * No borra nada. Lo que crea es lo de un día normal: llegadas y turnos de hoy
 * (los cierra solo el fin de jornada) y, a los médicos sin PIN, un PIN nuevo.
 *
 * Uso:  npm run simular:llamados -- [--usuario admin.prueba] [--cantidad 10] [--pausa 4]
 *   --usuario   la cuenta del negocio (contraseña: SEED_BUSINESS_ADMIN_PASSWORD
 *               o --clave)
 *   --cantidad  cuántos llamados (por defecto 10)
 *   --pausa     segundos entre un llamado y otro, para verlos llegar (4)
 *   --api       por defecto http://localhost:<PORT>/api
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Z_][A-Z0-9_]*\s*=/.test(l))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, '')];
    }),
);

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

if (env.STAGE !== 'dev') {
  console.error('Solo en local (STAGE=dev).');
  process.exit(1);
}

const API = arg('api', `http://localhost:${env.PORT ?? 3010}/api`);
const USERNAME = arg('usuario', env.SEED_BUSINESS_ADMIN_USERNAME ?? 'admin.prueba');
const PASSWORD = arg('clave', env.SEED_BUSINESS_ADMIN_PASSWORD);
const COUNT = Number(arg('cantidad', 10));
const PAUSE = Number(arg('pausa', 4)) * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(method, path, { token, body, headers } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, ok: res.ok, data };
}

function must(r, what) {
  if (!r.ok) {
    const msg = typeof r.data === 'object' ? r.data?.message : r.data;
    throw new Error(`${what}: ${r.status} ${JSON.stringify(msg)}`);
  }
  return r.data;
}

async function main() {
  const login = must(
    await http('POST', '/auth/login', {
      body: { username: USERNAME, password: PASSWORD },
    }),
    'Entrar',
  );
  const admin = login.token ?? login.accessToken;
  const businessCode = login.user?.business?.code ?? login.business?.code;
  if (!admin || !businessCode)
    throw new Error(`No reconozco la respuesta del login: ${Object.keys(login)}`);

  // Los médicos con PIN (y su valor) y si atienden hoy.
  const doctors = must(
    await http('GET', '/professional-pins', { token: admin }),
    'Leer los PIN',
  );

  // La agenda de hoy: las citas por médico.
  const list = must(
    await http('GET', '/appointments', { token: admin }),
    'Leer las citas de hoy',
  );
  const appointments = Array.isArray(list) ? list : (list.items ?? list.data ?? []);
  const pendingOf = new Map();
  const busy = new Set();
  for (const a of appointments) {
    if (a.status === 'SCHEDULED') {
      const mine = pendingOf.get(a.professionalId) ?? [];
      mine.push(a);
      pendingOf.set(a.professionalId, mine);
    }
  }
  // Médicos con un turno abierto hoy (ya llamaron a alguien): no se tocan.
  const board = must(await http('GET', '/tickets/board', { token: admin }), 'Leer la cartelera');
  for (const s of board.slots ?? []) if (s.code && s.professionalId) busy.add(s.professionalId);

  // Uno por consultorio, los de más citas primero.
  const seenOffice = new Set();
  const chosen = doctors
    .filter((d) => d.isActive && d.attendsToday && pendingOf.has(d.professionalId))
    .filter((d) => !busy.has(d.professionalId))
    .filter((d) => !d.pin || (d.pin.isActive && d.pin.value))
    .sort((a, b) => pendingOf.get(b.professionalId).length - pendingOf.get(a.professionalId).length)
    .filter((d) => {
      const key = d.office ?? d.professionalId;
      if (seenOffice.has(key)) return false;
      seenOffice.add(key);
      return true;
    })
    .slice(0, COUNT);

  if (chosen.length < COUNT)
    console.warn(`Solo hay ${chosen.length} médicos libres con citas hoy (de ${COUNT}).`);

  console.log(`Negocio "${businessCode}": ${chosen.length} llamados, cada ${PAUSE / 1000} s.\n`);

  let done = 0;
  for (const doctor of chosen) {
    const name = doctor.name;
    try {
      const pending = pendingOf
        .get(doctor.professionalId)
        .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)));
      must(
        await http('POST', `/appointments/${pending[0].id}/arrival`, { token: admin }),
        'Registrar la llegada',
      );

      let pin = doctor.pin?.value;
      if (!pin)
        pin = must(
          await http('POST', `/professionals/${doctor.professionalId}/pin`, { token: admin }),
          'Sortear el PIN',
        ).pin;

      const device = { 'x-device-id': `simulador-${randomUUID()}` };
      const session = must(
        await http('POST', '/doctor/session', {
          body: { businessCode, pin },
          headers: device,
        }),
        'Entrar como médico',
      );
      const token = session.token ?? session.accessToken;

      let call = await http('POST', '/doctor/tickets/next', {
        token,
        headers: device,
        body: { openTicketId: null },
      });
      if (call.status === 409 && call.data?.code === 'confirm_call')
        call = await http('POST', '/doctor/tickets/next', {
          token,
          headers: device,
          body: { openTicketId: null, confirmedFor: call.data.confirmation.ticketId },
        });
      const ticket = must(call, 'Llamar');
      const t = ticket.ticket ?? ticket;
      done += 1;
      console.log(
        `${String(done).padStart(2)}. ${t.code ?? '?'}  ${t.patientName ?? ''}  →  ${doctor.office} (${name})`,
      );

      await http('DELETE', '/doctor/session', { token, headers: device });
    } catch (error) {
      console.error(`   ✗ ${name}: ${error.message}`);
    }
    if (doctor !== chosen.at(-1)) await sleep(PAUSE);
  }
  console.log(`\nListo: ${done} llamados. Mira la cartelera.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
