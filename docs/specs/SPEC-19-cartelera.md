# SPEC-19 — La cartelera de la sala: qué se ve y cómo se configura

Estado: verificada (2026-12-09, v2; aprobada el 2026-12-08: D1 fábrica, liso o URL `https`; D2 programa y especialidad del médico, sí; D3 `GET /tickets/board` con esas cuatro secciones). Alcance: módulo 9, parte 1/3. La foto de
la cartelera del día (las casillas de cada consultorio) para las pantallas
del personal, los ajustes de la cartelera (columnas, abreviaturas, fondo) y
los datos del paciente en el aviso `ticket.called` según esas columnas.
**No** incluye vincular televisores ni su canal (SPEC-20), los grupos de TV
(SPEC-21), la voz (módulo 10) ni el logo y la galería de fondos (spec propia).

## Problema

El médico ya llama y el canal en vivo ya avisa (SPEC-15 y 18), pero no hay
nada que **pintar**: ninguna ruta dice qué consultorios se ven hoy en la sala,
quién atiende en cada uno, a quién llamó y quién sigue. Tampoco hay dónde
decidir qué columnas lleva la cartelera, y de eso depende qué datos del
paciente pueden salir a la sala: en el monolito, el nombre del paciente
**solo viaja** si la columna "Paciente" está activa. Sin esta pieza, los
televisores (SPEC-20) no tienen qué mostrar.

## Solución

```
GET /api/tickets/board  (personal) ──► BoardService.photo(businessId)
                                          │  caché de 1,5 s por negocio,
                                          │  se tira con cualquier aviso del negocio
                                          ▼
                       { slots: BoardSlot[], settings: BoardSettings, now }

GET/PUT /api/settings/board  (admin) ──► columnas, abreviaturas, fondo
                                          └─► settings.changed
ticket.called.slot  ──► + patientName / documentLast4 / program / specialty,
                         solo si una columna activa los pide (regla 13)
```

### Modelo de datos

Tres columnas nuevas en `business_settings` (SPEC-07), con su valor de
partida al leer si están vacías:

| Campo | Tipo | De partida | Notas |
| --- | --- | --- | --- |
| `boardColumns` | `jsonb` | Paciente, Servicio, N.º (activas) | Una por campo, en orden; ver regla 8 |
| `abbreviations` | `jsonb` | `[]` | `{ name, short }`, hasta 80 |
| `background` | `text` | `''` | `''` = la de fábrica, `none` = liso, o una URL (D1) |

Sin tablas nuevas. La versión de `business_settings` (SPEC-07) cubre también
estos campos: dos administradores no se pisan.

### Contrato de API

| Verbo | Ruta | Quién | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/tickets/board` | Personal con una de las secciones `tickets`, `display`, `open-screen`, `arrivals` | — | `{ slots, settings, now }` | 401, 403 |
| GET | `/settings/board` | Sección `settings` | — | `{ columns, abbreviations, background, version, fields }` | 401, 403 |
| PUT | `/settings/board` | Sección `settings` | `{ columns, abbreviations, background, version }` | igual que el GET | 400 (validación), 409 (otra versión) |

```ts
interface BoardSlot {
  officeId: string;
  officeName: string;
  officeNumber: number | null;      // número efectivo (SPEC-04)
  seat: string;                     // `${officeId}:${professionalId}` u `officeId`
  serviceId: string;
  serviceName: string;              // ya abreviado si hay abreviatura (regla 10)
  professionalId: string | null;
  professionalName: string | null;
  code: string | null;              // null = consultorio libre
  calledAt: string | null;
  timesCalled: number;
  nextCode: string | null;          // previsión, no promesa
  // Solo si una columna activa lo pide (regla 13); si no, la clave no viene:
  patientName?: string;
  documentLast4?: string;
  program?: string;                 // si el médico tiene UNO solo
  specialty?: string;               // ídem
}

interface BoardSettings {          // lo que la cartelera necesita para pintarse
  columns: BoardColumn[];           // solo las activas, en orden
  background: string;
  soundEnabled: boolean;            // de SPEC-07
  volume: number;
  footerMessage: string;
}

interface BoardColumn {
  field: 'patient' | 'document' | 'service' | 'office' | 'professional'
       | 'code' | 'calledAt' | 'program' | 'specialty';
  title: string;                    // 1–24 letras
  active: boolean;
  serviceIcon?: boolean;            // solo `office`: icono del servicio junto al N.º
  show?: 'program' | 'specialty' | 'programOrSpecialty';   // solo `service`
  showByOffice?: Record<string, 'service' | 'program' | 'specialty' | 'programOrSpecialty'>; // solo `service`, hasta 60
}
```

`fields` (en `GET /settings/board`): el catálogo de campos para la pantalla de
Ajustes, con su título de partida, su descripción y si es un dato personal
del paciente (`patient`, `document`).

Cambia el aviso de SPEC-18: `ticket.called.slot` toma la forma de `BoardSlot`
(con `code` siempre presente), y por tanto lleva los datos de la regla 13.

### Reglas de negocio

**Qué consultorios se ven** (monolito: `modulosVisiblesEnPantalla`)

1. Solo consultorios en uso: activos y de un servicio activo (SPEC-04).
2. Se ve el consultorio que hoy tiene citas vivas de un médico que atiende
   (la cita no guarda consultorio: es el consultorio del día de su médico,
   SPEC-09), o desde el que ya se llamó un turno hoy.
3. **Respaldo de primera hora**: si el día todavía no tiene **ninguna** cita
   registrada (también las canceladas cuentan: prueban que la agenda se
   subió), se ven también los consultorios con un médico que atiende. Al
   entrar la agenda, el respaldo se apaga solo.
4. Orden: por nombre del consultorio.

**Qué casillas tiene cada consultorio**

5. Con alguien llamado hoy (turno abierto con consultorio y hora de
   llamado): una casilla por **puesto** (consultorio + médico), con el
   **último** llamado de ese puesto, en el orden en que llamaron.
6. Libre: una casilla sin código, rotulada con el médico de la **jornada que
   corre**. La jornada de cada médico es la de sus citas de hoy (SPEC-16,
   `closing-time`), o la habitual si hoy no tiene; se prefiere al que
   atiende solo esa jornada antes que al de día completo; si ninguno encaja,
   el primero. Solo rotulan médicos activos con citas hoy (o, sin agenda
   cargada, los que atienden).
7. `nextCode`: el primero de la fila del médico de la casilla, con el
   **mismo** orden que usa "Siguiente" (`ticketOrder`). En la casilla libre,
   el del médico que la rotula. Solo turnos de hoy en espera.

**Ajustes de la cartelera** (monolito: `columnas-cartelera.ts`)

8. Columnas: una por campo, sin repetir; título de 1 a 24 letras; **como
   mucho 5 activas** ("con más, no se leen desde el fondo de la sala").
   `serviceIcon` solo en `office`; `show`/`showByOffice` solo en `service`,
   y `showByOffice` solo con consultorios del negocio. Al leer, lo guardado
   que no sirva se descarta y, si no queda nada, vuelven las de partida.
9. Abreviaturas: hasta 80, sin repetir el nombre (se compara sin tildes, en
   mayúsculas y sin espacios de más), abreviatura de 1 a 16 letras.
10. El nombre del servicio sale abreviado si hay una abreviatura para él.
11. `show` en la columna Servicio: `program` (el programa del médico si
    tiene uno solo; si no, el servicio), `specialty` (ídem), o
    `programOrSpecialty` (el programa si tiene uno; si no, la especialidad si
    tiene una; si no, el servicio). `showByOffice` lo cambia para un
    consultorio (`service` lo devuelve al servicio). Programas y
    especialidades **vigentes** del médico, como en SPEC-06.
12. Guardar exige la `version` vista (409 si otro guardó antes, como SPEC-07),
    sube la versión, apunta `CONFIGURACION_ACTUALIZADA` con el detalle
    `cartelera` (como el monolito: no se guarda en `security_events`, va al
    log) y avisa `settings.changed`. *(v2: el monolito no tiene un evento
    propio de la cartelera.)*

**Lo que no se muestra no viaja** (privacidad, sección 17 del monolito)

13. `patientName` solo si la columna `patient` está activa; `documentLast4`
    (los **últimos 4 dígitos**, nunca el documento entero) solo con
    `document`; `program`/`specialty` solo con su columna o con un `show` que
    los pida. Si no, la **clave ni aparece**: en la foto, en `ticket.called`
    y en la casilla de "Siguiente". Ningún `ticketId`.

**La foto**

14. Una caché de **1,5 s por negocio**: una ráfaga de pedidos baja a la base
    una vez, y varios pedidos a la vez comparten la misma consulta en vuelo.
    Cualquier aviso del negocio por el canal la tira en el acto (lo que
    publica el canal es justo lo que cambia la foto). Una consulta fallida no
    se guarda.
15. `now`: la hora del servidor, para que la pantalla decida qué llamados son
    recientes sin fiarse de su reloj.

Decisión D1 (2026-12-08): fondo `''` (fábrica), `none` (liso) o una URL
`https` de hasta 500 caracteres; galería y subida, con la spec del logo.

Decisión D2 (2026-12-08): **sí**: `show`, `showByOffice` y las columnas
`program` y `specialty` entran ya.

Decisión D3 (2026-12-08): **sí**, `GET /tickets/board` con las secciones
`tickets`, `display`, `open-screen` y `arrivals`.

## Sin cambios / fuera de alcance

- Vincular televisores, su PIN, su sesión, su foto (`/screens/board`) y su
  canal: **SPEC-20**. Usarán esta misma foto.
- Grupos de TV y su filtro y presentación por grupo: **SPEC-21**.
- Voz del llamado y que la voz diga el nombre aunque no haya columna:
  módulo 10.
- Logo, galería de fondos y subida (Cloudinary): spec propia.
- Ventanillas (fila compartida): fuera de alcance. Un consultorio de un
  servicio de fila compartida se ve libre, sin médico y sin `nextCode`.
- Diseño: el monolito ya tiene uno solo (la cartelera con pacientes); no hay
  campo de diseño.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/board/board.module.ts`, `board.service.ts`, `board.controller.ts` | Nuevo: la foto, `GET /tickets/board`, `slotOf` para el aviso |
| `src/board/helpers/board-columns.ts`, `board-photo.ts` (+ `board.spec.ts`) | Puros: reglas 1–11 y 13 *(v2: dos archivos en vez de cuatro)* |
| `src/board/helpers/photo-cache.ts` (+ `.spec.ts`) | Caché de 1,5 s por negocio, se tira con el canal |
| `src/board/dto/board-settings.dto.ts` | DTO del `PUT /settings/board` |
| `src/settings/entities/business-settings.entity.ts` | `boardColumns`, `abbreviations`, `background` |
| `src/settings/settings.controller.ts`, `settings.service.ts` | `GET/PUT /settings/board` |
| `src/appointments/appointments.service.ts` | `doctorsOfDay`: médicos con su consultorio del día y si atienden |
| `src/realtime/interfaces/realtime-event.ts`, `src/doctor-desk/ticket-calls.service.ts` | La casilla del llamado sale de `BoardService` |
| `src/realtime/realtime.service.ts` | `onPublish`: un oyente para tirar la caché |
| `docs/MIGRACION.md` | Módulo 9: SPEC-19 verificada (el glosario ya la tenía) |

## Para el frontend

- Las pantallas de "Turnos en curso", la vista de la sala y "Abrir
  pantalla" piden `GET /tickets/board` al abrir y con cada aviso de datos del
  canal (SPEC-18); con `ticket.called` pueden pintar la casilla que trae el
  aviso sin pedir la foto, y la piden solo si el consultorio no estaba.
- Ajustes > Cartelera: columnas (orden, título, activa, icono), abreviaturas
  y fondo, con `version`. Avisar en Ajustes cuando una columna saca datos del
  paciente (`fields[].personal`).
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Día sin citas: se ven los consultorios con médico que atiende; al crear
   una cita (aunque luego se cancele), solo los que tienen citas.
2. Llamar → la foto trae la casilla con código, médico y `nextCode` igual al
   que daría "Siguiente"; dos médicos en un consultorio → dos casillas.
3. Consultorio compartido mañana/tarde: rotula el de la jornada que corre.
4. Sin columna Paciente: ni la foto ni `ticket.called` llevan
   `patientName`; con ella, sí. Documento: solo 4 dígitos.
5. 6 columnas activas → 400; título vacío → 400; versión vieja → 409;
   guardar → `settings.changed`.
6. Otro negocio: su foto no trae nada de este.
7. Caché: dos pedidos seguidos bajan una vez; tras un llamado, la foto ya lo
   trae.
8. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3 como se recomendaron)
- [x] Ajustes de la cartelera (entidad, DTO, rutas)
- [x] Reglas puras de la foto + unitarias
- [x] `BoardService`, caché y `GET /tickets/board`
- [x] La casilla del llamado con los datos de la regla 13
- [x] Verificación contra la API
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-09: **49/49** en vivo (negocio `s19a-mxgbmqge`, script
`verify-spec19.mjs`: SQL por `docker exec` y, para la caché, una conexión
`pg` directa) + 18 unitarias (`src/board/helpers/board.spec.ts` y
`photo-cache.spec.ts`). `build`, `lint` y las 244 pruebas, sin errores.

Criterios: 1 (respaldo de primera hora y una cancelada lo apaga), 2 (casilla
con código, médico y `nextCode` = primero de la fila de `GET /doctor/desk`;
dos médicos en un consultorio → dos casillas en orden de llamado), 3
(compartido mañana/tarde rotula el de la jornada que corre), 4 (sin columna
Paciente ni la foto ni `ticket.called` traen `patientName`; documento, solo
4 dígitos), 5 (6 activas, título vacío, repetida, icono fuera de N.º,
consultorio ajeno, abreviatura repetida, fondo `http`, campo inexistente →
400; versión vieja → 409; guardar → `settings.changed`), 6 (otro negocio), 7
(un pedido dentro de 1,5 s no ve un cambio hecho por SQL; tras un llamado la
foto ya lo trae), 8. Además: 401/403 por secciones, super admin 403,
`showByOffice`, programa en la columna Servicio y en su columna, lo guardado
inservible vuelve a las columnas de partida.

v2: el registro usa `CONFIGURACION_ACTUALIZADA` (regla 12) y los puros quedan
en dos archivos. Un consultorio de fila compartida no rotula médico.

Prompt del frontend: `docs/prompts/SPEC-19-frontend.md`.
