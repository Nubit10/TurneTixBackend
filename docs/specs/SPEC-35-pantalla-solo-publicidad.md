# SPEC-35 — Pantalla solo de publicidad: un televisor que muestra solo video o imágenes

Estado: verificada (2026-12-11, v2; aprobada el 2026-12-11 con D1–D3
recomendadas). Alcance: módulo 9, extiende SPEC-31.
Toca `src/screens` (validar el diseño, foto del televisor), `src/screen-filter`
(qué le llega por el canal) y `src/voice` (el audio del llamado). No toca la
cartelera del personal ni la galería.

## Problema

Hoy todo televisor tiene que mostrar la sección **Turnos** (SPEC-31, regla 3:
"La sección Turnos no se puede esconder"). El dueño quiere poder poner un
televisor **solo para publicidad**: que muestre únicamente video, únicamente
el slide de imágenes, o las dos cosas, sin la lista de turnos.

## Solución

Se permite **esconder Turnos** siempre que quede visible al menos Video o
Imágenes. Un televisor con Turnos escondido es una **pantalla de
publicidad**:

- No muestra turnos ni llamados, no dice la voz y no recibe datos de
  pacientes (D1).
- Puede esconder también el **encabezado** (logo, nombre, reloj) para usar
  toda la pantalla (D2).
- No cuenta como televisor que "cubre" médicos (D3).

No hay rutas nuevas: se usa el mismo `PUT /screens/:id/display` y
`PUT /rooms/:id/display` de SPEC-31.

```
Solo video (plantilla)              Video + imágenes, sin encabezado
┌──────── encabezado ────────┐      ┌──────────────┬─────────────┐
├────────────────────────────┤      │              │             │
│ Video  x0 y0 w12 h12       │      │ Video        │ Imágenes    │
│                            │      │ x0 y0 w8 h12 │ x8 y0 w4 h12│
└────────────────────────────┘      └──────────────┴─────────────┘
```

### Modelo de datos

Sin columnas nuevas. `screens.layout` (jsonb, SPEC-31) suma un campo:

```ts
interface ScreenLayout {
  queue: Region;          // ahora se puede esconder (regla 1)
  video: Region;
  images: Region;
  showHeader: boolean;    // nuevo. Falta en lo guardado = true
}
```

El diseño de fábrica (D5 de SPEC-31) no cambia y trae `showHeader: true`.

### Contrato de API

| Ruta | Cambio |
| --- | --- |
| `PUT /screens/:id/display`, `PUT /rooms/:id/display` | `layout.queue.visible` puede ser `false`; `layout.showHeader` opcional (falta = `true`) |
| `GET /rooms` | Cada televisor trae `layout.showHeader` y `adsOnly: boolean` |
| `GET /screens/board` | `screen.layout.showHeader` y `screen.adsOnly`; si `adsOnly`, `slots: []` |
| `GET /screens/stream` | Si `adsOnly`, no le llegan `ticket.called` ni `voice.test` |
| `GET /screens/uncovered-doctors` | Los TV `adsOnly` no cuentan |

`adsOnly = !layout.queue.visible` (lo calcula el servidor; no se envía).

### Reglas de negocio

1. **Cambia la regla 3 de SPEC-31.** Turnos se puede esconder. Si las tres
   secciones quedan escondidas: 400 `La pantalla tiene que mostrar al menos
   una sección.` Las reglas 1, 2 y 4 de SPEC-31 (dentro de la pantalla,
   mínimos, sin montarse) siguen iguales; el mínimo de Turnos (4 × 4) solo
   aplica si está visible.
2. `showHeader`: booleano (400 `"Mostrar encabezado" debe ser sí o no.`); si
   no viene, `true`. Vale para cualquier televisor, también los que muestran
   turnos (D2).
3. Lo guardado antes de esta spec (sin `showHeader`) se lee como `true`: no
   hace falta migrar.
4. **Televisor de publicidad (`adsOnly`)** (D1):
   - La foto trae `slots: []` y nada de datos de pacientes.
   - El canal no le manda `ticket.called` ni `voice.test`; sí `screen.changed`,
     `screen.unlinked`, `settings.changed`, `brand.changed` y el resto que no
     lleva pacientes.
   - `GET /screens/voice/:id` le responde 404 `Este televisor es de
     publicidad: no dice los llamados.` (v2: el precalentado de la voz es por
     negocio, no por televisor; no cambia.)
5. **Cobertura** (D3): su "qué muestra" (`showAll` o cobertura de SPEC-30) se
   **guarda igual** y vuelve a valer si se activa Turnos de nuevo. Mientras
   sea `adsOnly`, `uncovered-doctors` no lo cuenta (ni para `applies` ni
   como cobertura). La regla 18 de SPEC-30 (no borrar un servicio que usa un
   televisor) sigue contándolo.
6. Pasar un televisor a publicidad, o de vuelta, publica `screen.changed`
   (como todo cambio de diseño); el televisor pide la foto otra vez.
7. Registro: `PANTALLA_ACTUALIZADA` igual que SPEC-31, con
   `soloPublicidad: true|false` cada vez que se guarda el diseño (v2: no
   solo cuando cambia).

## Decisiones (aprobadas el 2026-12-11, las recomendadas)

- **D1:** el televisor de publicidad ignora los llamados: sin turnos, sin
  aviso emergente, sin voz y sin datos de pacientes. (Descartado: que siga
  diciendo la voz aunque no muestre la lista.)
- **D2:** el encabezado se puede esconder con `showHeader`, en cualquier
  televisor (por defecto visible). (Descartado: encabezado siempre fijo.)
- **D3:** un televisor de publicidad no cuenta para "médicos que no salen en
  ningún televisor"; su cobertura se guarda para cuando vuelva a mostrar
  turnos.

## Sin cambios / fuera de alcance

- La galería (SPEC-26), los videos e imágenes elegidos y `slideSeconds`
  (SPEC-31): iguales.
- Programar publicidad por horario: no.
- PIN, vincular y salas (SPEC-30): iguales. Un televisor de publicidad se
  vincula igual.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screens/helpers/screen-display.ts` (+ `.spec.ts`) | Regla 1, `showHeader`, `isAdsOnly`, lectura sin `showHeader` |
| `src/screens/dto/screen.dto.ts` | `showHeader` opcional |
| `src/screens/screens.service.ts`, `screen-board.controller.ts` | `adsOnly` en `GET /rooms` y en la foto; `slots: []`; `uncovered-doctors` |
| `src/screen-filter/*` | Sin `ticket.called` ni `voice.test` para `adsOnly` |
| `src/voice/voice-audio.controller.ts` | 404 para `adsOnly` |

## Para el frontend

Prompt: `docs/prompts/SPEC-35-frontend.md` (editor de diseño con plantillas
de publicidad e interruptor de encabezado, marca "Publicidad" en la lista de
televisores, y la pantalla `/tv` sin turnos ni llamados).

## Criterios de aceptación

1. Guardar `queue.visible: false` con Video visible → 200; `GET /rooms` y la
   foto traen `adsOnly: true`; la foto trae `slots: []`.
2. Las tres escondidas → 400 con el mensaje de la regla 1.
3. `showHeader: false` se guarda y sale en la foto; un diseño viejo sin el
   campo se lee `true`.
4. Con un TV `adsOnly` conectado, llamar un turno: a ese TV no le llega
   `ticket.called` y su `GET /screens/voice/:id` → 404; a los demás, sí.
5. `uncovered-doctors` no cuenta al TV `adsOnly`; al volver a mostrar Turnos,
   cuenta con la cobertura que tenía.
6. Aplicar a la sala un diseño de publicidad → todos sus TV `adsOnly`.
7. Regresión de SPEC-30/31 sin fallos; `npm run build`, `npm run lint` y
   `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3, 2026-12-11)
- [x] Puros del diseño + unitarias
- [x] Foto, canal, voz y `uncovered-doctors`
- [x] Verificación contra la API
- [x] Prompt para el frontend (con D1–D3 aprobadas)

## Resultado

Verificada el 2026-12-11: 21/21 en vivo contra la API local (negocio del
seed, dos televisores vinculados, SSE real) + 3 unitarias nuevas
(`screen-display.spec.ts`: Turnos escondido, al menos una visible,
`showHeader`; `screen-filter.spec.ts`: sin casillas, sin `ticket.called` ni
`voice.test`). 361 unitarias en total; build y lint sin errores.

Criterios: 1 (Turnos escondido → 200, `adsOnly` en `GET /rooms` y en la foto,
`slots: []`), 2 (tres escondidas → 400; `showHeader` no booleano → 400), 3
(diseño sin `showHeader` → `true`; `false` se guarda y sale en la foto), 4
(llamado por la ventanilla y prueba de voz: el TV normal los recibe, el de
publicidad no; su audio → 404 y el del normal 200), 5 (`uncovered-doctors`
igual que sin el TV de publicidad, aunque muestre todo), 6 (aplicar a la
sala → todos `adsOnly`; volver a Turnos → `screen.changed` y casillas), 7.

Desviaciones (v2): el precalentado de la voz no se toca (es por negocio y lo
usan los demás televisores); `soloPublicidad` va en cada guardado del
diseño. La regresión en vivo de SPEC-30/31 no se volvió a correr (su script
ya no estaba); la cubren las unitarias. La prueba dejó un turno de ventanilla
llamado en `prueba` (Caja PMEK).
