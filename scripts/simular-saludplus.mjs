#!/usr/bin/env node
// Simulador de la API de Salud Plus (SPEC-40), SOLO para desarrollo.
// Imita: POST /api/auth/token, GET citas-rango (paginado) y GET detalle.
// La API de DigiTurno lo usa con el ambiente "local" del conector cuando
// STAGE=dev y SALUDPLUS_DEV_URL=http://127.0.0.1:3099 en .env.
//
//   node scripts/simular-saludplus.mjs [--puerto 3099] [--citas 12]
//
// Credenciales de prueba del simulador (no son de Salud Plus real):
//   clientId: digiturno   secreto: s3cr3t-de-prueba   idInstitucion: 1
//
// Trae citas de HOY (hora de Bogotá) para tres médicos del negocio "prueba"
// (se enlazan solos por nombre) y uno que no existe (sale "sin enlazar",
// idUsuario 103). Algunas vienen Cancelada, Admisionada o Incumplida, y la
// cita 3 viene sin paciente en el detalle.
import http from 'node:http';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const PORT = Number(arg('puerto', 3099));
const COUNT = Number(arg('citas', 12));
const CLIENT = { id: 'digiturno', secret: 's3cr3t-de-prueba' };
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

const DOCTORS = [
  { id: 101, name: 'Alvaro Javier Macea Zabala' },
  { id: 102, name: 'ASTRID CAROLINA FADUL ALVAREZ' },
  { id: 104, name: 'Carlos Ramón De León Castillo' },
  { id: 103, name: 'MEDICO QUE NO EXISTE EN DIGITURNO' },
];
const FIRST = ['ANA', 'LUIS', 'MARIA', 'JORGE', 'SOFIA', 'PEDRO', 'LAURA', 'DIEGO'];
const LAST = ['PEREZ', 'GOMEZ', 'DIAZ', 'RUIZ', 'TORRES', 'VARGAS', 'ROJAS'];
const ESTADOS = { 4: 'Admisionada', 7: 'Cancelada', 9: 'Incumplida' };
const seed = Math.floor(Date.now() / 1000) % 100000;

const citas = [];
const patients = {};
for (let i = 0; i < COUNT; i++) {
  const doctor = DOCTORS[i % DOCTORS.length];
  const minutes = 7 * 60 + i * 20;
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  const idCita = 900000 + seed * 100 + i;
  citas.push({
    idCita,
    fechaHoraInicio: `${TODAY}T${hh}:${mm}:00`,
    fechaHoraFin: null,
    estado: ESTADOS[i] ?? 'Asignada',
    tipoAtencion: 'Consulta',
    idUsuario: doctor.id,
    profesional: doctor.name,
    idConsultorio: 1,
    consultorio: 'CONSULTORIO 01',
    sede: 'PRINCIPAL',
    idProcedimiento: '890201',
    consulta: 'CONSULTA DE PRIMERA VEZ POR MEDICINA GENERAL',
    entidad: 'PARTICULAR',
  });
  if (i !== 3)
    patients[idCita] = {
      doc: String(1_000_000_000 + seed * 100 + i),
      name: `${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]}`,
    };
}

const tokens = new Set();
let n = 0;
const env = (result, meta = null) => ({ errorMessage: null, isError: false, isSuccessful: true, successfulMessage: null, messages: [], meta, result });
const send = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { return send(res, 400, { isError: true, errorMessage: 'JSON inválido' }); }

      if (req.method === 'POST' && url.pathname === '/api/auth/token') {
        const ok = body?.clientId === CLIENT.id && body?.clientSecret === CLIENT.secret;
        log(`token ${ok ? 'OK' : '401'} (clientId ${body?.clientId}, institución ${body?.idInstitucion})`);
        if (!ok) return send(res, 401, { isError: true, isSuccessful: false, errorMessage: 'No autorizado' });
        const token = `tok-${++n}`;
        tokens.add(token);
        return send(res, 200, env({ token, expiresIn: 86400 }));
      }
      const auth = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!tokens.has(auth)) {
        log(`${url.pathname} → 401 (token vencido o ausente)`);
        return send(res, 401, { isError: true, isSuccessful: false, errorMessage: 'Token vencido' });
      }
      if (url.pathname === '/api/citas/asignar-citas/citas-rango') {
        const from = url.searchParams.get('fechaInicial');
        const size = Math.min(500, Number(url.searchParams.get('PageSize') ?? 20));
        const page = Number(url.searchParams.get('PageNumber') ?? 1);
        const all = citas.filter((c) => c.fechaHoraInicio.slice(0, 10) === from);
        const slice = all.slice((page - 1) * size, page * size);
        const totalPages = Math.max(1, Math.ceil(all.length / size));
        log(`citas-rango ${from} página ${page}: ${slice.length}`);
        return send(res, 200, env(slice, { totalCount: all.length, pageSize: size, currentPage: page, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1 }));
      }
      if (url.pathname === '/api/citas/asignar-citas/detalle') {
        const id = url.searchParams.get('idCita');
        const p = patients[id];
        log(`detalle ${id}${p ? '' : ' (sin paciente)'}`);
        return send(res, 200, env({ idCita: Number(id), documentoPaciente: p?.doc ?? null, nombrePaciente: p?.name ?? null }));
      }
      send(res, 404, { isError: true, errorMessage: 'No existe' });
    });
  })
  .listen(PORT, '127.0.0.1', () =>
    log(`Simulador de Salud Plus en http://127.0.0.1:${PORT} — ${citas.length} citas de ${TODAY}`),
  );
