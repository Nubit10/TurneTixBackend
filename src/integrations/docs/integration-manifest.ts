import { ERROR_CODES } from '../helpers/integration-error';
import { SCOPE_DESCRIPTIONS, SCOPES } from '../helpers/scopes';
import { RATE_LIMIT } from '../core/integration-auth.service';
import {
  DISABLE_AFTER_FAILURES,
  MAX_ATTEMPTS,
  RETRY_SECONDS,
  TIMEOUT_MS,
} from '../webhooks/webhook-dispatcher.service';
import { EVENT_RETENTION_DAYS } from '../events/integration-events.service';
import { MAX_BATCH } from '../dto/command.dto';
import { MAX_SOCKETS_PER_INTEGRATION } from '../ws/connections.registry';
import { IDEMPOTENCY_HOURS } from '../core/idempotency.service';

const professional = { id: '5b1c…', key: 'MED-0042', name: 'Ana Pérez' };
const service = { id: '9a0d…', key: 'CE', name: 'Consulta externa' };
const office = { id: '77c2…', key: 'CONS-03', name: 'CONS 03' };
const appointment = {
  id: '3f2b…',
  externalId: 'A-991',
  date: '2026-12-11',
  time: '09:20',
  startsAt: '2026-12-11T14:20:00.000Z',
  status: 'SCHEDULED',
  origin: 'INTEGRATION',
  procedure: 'Consulta medicina general',
  cups: '890201',
  professional,
  service,
};
const ticket = {
  id: 'c41e…',
  ticketId: 'c41e…',
  status: 'CALLED',
  date: '2026-12-11',
  service,
  professional,
  office,
  appointmentExternalId: 'A-991',
  arrivedAt: '2026-12-11T14:05:10.000Z',
  calledAt: '2026-12-11T14:31:02.000Z',
  firstCalledAt: '2026-12-11T14:31:02.000Z',
  servedAt: null,
  closedAt: null,
  timesCalled: 1,
  autoClosed: false,
  closedBy: null,
};

const upsertBody = {
  patient: { document: '1067890123', documentType: 'CC', name: 'Ana Pérez' },
  professionalKey: 'MED-0042',
  serviceKey: 'CE',
  date: '2026-12-11',
  time: '09:20',
  procedure: 'Consulta medicina general',
  cups: '890201',
};

/** Comandos: el mismo `type` por webhook y WebSocket; en REST, su ruta. */
export const COMMANDS = [
  {
    type: 'ping',
    scope: null,
    rest: 'GET /me',
    description: 'Probar la llave: la conexión, sus permisos y el negocio.',
    data: {},
  },
  {
    type: 'catalog.get',
    scope: 'catalog:read',
    rest: 'GET /catalog',
    description: 'Servicios, profesionales y consultorios con sus claves.',
    data: {},
  },
  {
    type: 'catalog.service.upsert',
    scope: 'catalog:write',
    rest: 'PUT /catalog/services/:key',
    description:
      'Crear o actualizar un servicio por su clave. "prefix" ya no se acepta.',
    data: {
      key: 'CE',
      name: 'Consulta externa',
      queueMode: 'BY_PROFESSIONAL',
    },
  },
  {
    type: 'catalog.professional.upsert',
    scope: 'catalog:write',
    rest: 'PUT /catalog/professionals/:key',
    description:
      'Crear o actualizar un profesional (nunca borra; isActive: false lo retira).',
    data: {
      key: 'MED-0042',
      name: 'Ana Pérez',
      serviceKey: 'CE',
      shift: 'FULL_DAY',
      officeKey: 'CONS-03',
    },
  },
  {
    type: 'catalog.office.upsert',
    scope: 'catalog:write',
    rest: 'PUT /catalog/offices/:key',
    description: 'Crear o actualizar un consultorio.',
    data: { key: 'CONS-03', name: 'CONS 03', serviceKey: 'CE' },
  },
  {
    type: 'appointment.upsert',
    scope: 'appointments:write',
    rest: 'PUT /appointments/:externalId',
    description: 'Crear o actualizar una cita. status: CANCELLED la cancela.',
    data: { externalId: 'A-991', ...upsertBody },
  },
  {
    type: 'appointment.batch',
    scope: 'appointments:write',
    rest: 'POST /appointments/batch',
    description: `Hasta ${MAX_BATCH} citas; una que falla no tumba las demás.`,
    data: { appointments: [{ externalId: 'A-991', ...upsertBody }] },
  },
  {
    type: 'appointment.replaceDay',
    scope: 'appointments:write',
    rest: 'PUT /appointments/day/:date',
    description:
      'La agenda COMPLETA de un día: cancela las de esta conexión que ya no vienen.',
    data: {
      date: '2026-12-11',
      appointments: [{ externalId: 'A-991', ...upsertBody }],
    },
  },
  {
    type: 'appointment.cancel',
    scope: 'appointments:write',
    rest: 'POST /appointments/:externalId/cancel',
    description: 'Cancelar una cita.',
    data: { externalId: 'A-991', reason: 'El paciente llamó a cancelar' },
  },
  {
    type: 'appointment.get',
    scope: 'appointments:read',
    rest: 'GET /appointments/:externalId',
    description: 'Una cita y su turno.',
    data: { externalId: 'A-991' },
  },
  {
    type: 'appointment.list',
    scope: 'appointments:read',
    rest: 'GET /appointments',
    description: 'Citas de un día o un periodo (≤ 31 días), paginadas.',
    data: { date: '2026-12-11', limit: 100, offset: 0 },
  },
  {
    type: 'appointment.arrival',
    scope: 'arrivals:write',
    rest: 'POST /appointments/:externalId/arrival',
    description: 'El paciente llegó: crea su turno (solo citas de hoy).',
    data: { externalId: 'A-991' },
  },
  {
    type: 'walkIn.create',
    scope: 'walk-in:write',
    rest: 'POST /walk-in-tickets',
    description:
      'Turno por orden de llegada, sin cita, con el nombre y el apellido de la persona: es como se la llama. Los dos son obligatorios.',
    data: { serviceKey: 'ADM', firstName: 'Ana', lastName: 'Pérez' },
  },
  {
    type: 'ticket.list',
    scope: 'tickets:read',
    rest: 'GET /tickets',
    description:
      'Turnos del día con su estado. Identifícalos por "ticketId": ya no hay código ni número de turno.',
    data: { date: '2026-12-11' },
  },
  {
    type: 'event.list',
    scope: 'events:read',
    rest: 'GET /events',
    description: 'Eventos después de un cursor.',
    data: { after: 'evt_01JF…', limit: 100 },
  },
];

/** Eventos: los mismos por webhook, WebSocket y consulta. */
export const EVENTS_CATALOG = [
  {
    type: 'appointment.created',
    when: 'Cita nueva, venga de donde venga (panel, archivo, integración).',
    data: { appointment },
  },
  {
    type: 'appointment.updated',
    when: 'Cambió la hora, el día, el profesional o el servicio.',
    data: {
      appointment,
      changes: ['time'],
      previous: {
        date: '2026-12-11',
        startsAt: '2026-12-11T14:00:00.000Z',
        professional,
      },
    },
  },
  {
    type: 'appointment.cancelled',
    when: 'Se canceló.',
    data: {
      appointment: { ...appointment, status: 'CANCELLED' },
      reason: 'El paciente llamó a cancelar',
    },
  },
  {
    type: 'appointment.arrived',
    when: 'El paciente registró su llegada; trae su turno.',
    data: {
      appointment: { ...appointment, status: 'ARRIVED' },
      ticket: {
        ...ticket,
        status: 'WAITING',
        calledAt: null,
        firstCalledAt: null,
        timesCalled: 0,
      },
    },
  },
  {
    type: 'ticket.created',
    when: 'Turno nuevo (llegada de una cita o por orden de llegada).',
    data: {
      ticket: {
        ...ticket,
        status: 'WAITING',
        calledAt: null,
        firstCalledAt: null,
        timesCalled: 0,
      },
    },
  },
  {
    type: 'ticket.called',
    when: 'Lo llamaron a un consultorio (también al repetir el llamado: attempt sube).',
    data: { ticket, attempt: 1 },
  },
  {
    type: 'ticket.attended',
    when: 'Fue atendido.',
    data: {
      ticket: {
        ...ticket,
        status: 'ATTENDED',
        closedAt: '2026-12-11T14:49:40.000Z',
      },
      durationSeconds: 1118,
    },
  },
  {
    type: 'ticket.absent',
    when: 'No se presentó al llamado.',
    data: {
      ticket: {
        ...ticket,
        status: 'ABSENT',
        closedAt: '2026-12-11T14:40:00.000Z',
      },
    },
  },
  {
    type: 'ticket.cancelled',
    when: 'Se canceló o lo cerró el fin de jornada.',
    data: {
      ticket: { ...ticket, status: 'CANCELLED', autoClosed: true },
      closedBy: 'system:end-of-day',
    },
  },
  { type: 'ping', when: 'Solo al pulsar "Probar" en el panel.', data: {} },
];

export function integrationManifest(baseUrl: string) {
  return {
    name: 'DigiTurno — API de integración',
    version: 'v1',
    baseUrl: `${baseUrl}/api/v1/integration`,
    openapi: `${baseUrl}/api/v1/integration/openapi.json`,
    swaggerUi: `${baseUrl}/api/v1/integration/docs`,
    websocket: `${baseUrl.replace(/^http/, 'ws')}/api/v1/integration/ws`,
    quickstart: [
      'El administrador del negocio crea una conexión en DigiTurno (menú Integraciones) y le entrega la llave dtk_live_… y los secretos.',
      'GET /me con Authorization: Bearer <llave> para probarla.',
      'Mande la agenda: PUT /appointments/:externalId por cita, o PUT /appointments/day/:date con el día completo.',
      'Reciba los eventos por webhook (URL HTTPS que valide la firma), por WebSocket, o consultando GET /events?after=.',
    ],
    needs: {
      once: 'Las claves de sus profesionales, servicios y consultorios (o créelos con catalog:write).',
      perAppointment: [
        'externalId (el id de la cita en su sistema)',
        'patient.document y patient.name',
        'professionalKey',
        'date (AAAA-MM-DD) y time (HH:MM) en la hora local del negocio',
        'opcional: serviceKey, procedure, cups, patient.documentType',
      ],
      toReceiveEvents:
        'Una URL HTTPS pública que responda 2xx en menos de 10 s y valide la firma, o un proceso con el WebSocket abierto, o consultar GET /events cada pocos segundos.',
      privacy:
        'DigiTurno recibe el documento y el nombre del paciente, pero NUNCA los devuelve: ni en eventos ni en lecturas. Cruce por externalId.',
    },
    authentication: {
      api: 'Authorization: Bearer dtk_live_<12>_<32>. La llave se ve una sola vez al crearla o rotarla.',
      inboundWebhook:
        'POST /webhook con X-DigiTurno-Integration: <id de la conexión> y X-DigiTurno-Signature: t=<unix>,v1=<hex hmac-sha256(secretoEntrada, "<t>.<cuerpo crudo>")>. Tolerancia 5 minutos.',
      websocket:
        'Primer mensaje { "type": "auth", "apiKey": "dtk_live_…", "after": "<evento opcional>" } en menos de 10 s, o Authorization: Bearer en el handshake.',
      outboundWebhook:
        'Cada POST lleva X-DigiTurno-Signature: t=<unix>,v1=<hex hmac-sha256(secretoWebhook, "<t>.<cuerpo crudo>")>, X-DigiTurno-Event y X-DigiTurno-Event-Id.',
    },
    envelopes: {
      command: {
        id: 'c7a1d2e0-… (lo genera usted; idempotencia)',
        type: 'appointment.upsert',
        data: { externalId: 'A-991', ...upsertBody },
      },
      reply: {
        id: 'c7a1d2e0-…',
        ok: true,
        status: 201,
        data: { appointment, created: true, changed: true },
      },
      replyError: {
        id: 'c7a1d2e0-…',
        ok: false,
        status: 404,
        error: {
          statusCode: 404,
          code: 'professional_not_found',
          message: 'No existe un profesional con la clave "MED-0042".',
          field: 'professionalKey',
        },
      },
      event: {
        id: 'evt_01JF3Q9W8X0000000000000000',
        type: 'ticket.called',
        version: 1,
        occurredAt: '2026-12-11T14:31:02.120Z',
        business: { code: 'hospital-chinu' },
        data: { ticket, attempt: 1 },
      },
    },
    commands: COMMANDS,
    events: EVENTS_CATALOG,
    scopes: SCOPES.map((scope) => ({
      scope,
      description: SCOPE_DESCRIPTIONS[scope],
    })),
    errors: Object.entries(ERROR_CODES).map(([code, v]) => ({
      code,
      status: v.status,
      description: v.description,
    })),
    limits: {
      requestsPerMinute: RATE_LIMIT.perMinute,
      batchMaxItems: MAX_BATCH,
      idempotencyHours: IDEMPOTENCY_HOURS,
      eventRetentionDays: EVENT_RETENTION_DAYS,
      webhookTimeoutSeconds: TIMEOUT_MS / 1000,
      webhookRetrySeconds: RETRY_SECONDS,
      webhookMaxAttempts: MAX_ATTEMPTS,
      webhookDisableAfterFailures: DISABLE_AFTER_FAILURES,
      websocketMaxConnections: MAX_SOCKETS_PER_INTEGRATION,
      websocketCloseCodes: {
        4001: 'Sin autenticar o llave inválida',
        4009: 'Reemplazada por una conexión más nueva',
        4010: 'Conexión apagada, borrada o con llave nueva',
      },
    },
    rules: [
      'La hora de la cita la manda su sistema (como la carga del reporte): no pasa por la parrilla ni el cupo de DigiTurno.',
      'No se crean ni mueven citas a días pasados. Una cita con turno (ARRIVED/ATTENDED) no cambia de hora, profesional ni documento (409 appointment_in_progress).',
      'Si ya existe la misma cita (mismo paciente, profesional y hora) cargada por archivo o en el panel, se adopta y queda con su externalId.',
      'Los eventos llegan en orden de id dentro de cada canal; con reintentos de webhook pueden llegar desordenados: ordene por id y deduplique por X-DigiTurno-Event-Id.',
      'Ignore los campos que no conozca: se suman campos sin cambiar de versión.',
    ],
  };
}
