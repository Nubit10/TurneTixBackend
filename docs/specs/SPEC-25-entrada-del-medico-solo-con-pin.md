# SPEC-25 — Entrada del médico solo con su PIN (sin código del negocio)

Estado: descartada (2026-12-09). El dueño decidió dejar la entrada del
médico como en SPEC-14, **con el código del negocio**: quitarlo obligaba a
un PIN único en toda la plataforma, con los riesgos de D1 y D2. Se conserva
el archivo por si se retoma.

Borrador original (2026-12-09, v1). Alcance: **cambia el contrato** de la
entrada del médico de SPEC-14 (`POST /doctor/session`,
`GET /doctor/session/lock`) y la regla de unicidad del PIN. No toca la sesión
del médico, su pantalla (SPEC-15) ni la vinculación de televisores (SPEC-20,
que sigue con el código).

## Problema

El médico escribe el **código del negocio** y su PIN (SPEC-14, decisión
global D3 de `docs/MIGRACION.md`). El dueño pide quitar el código (2026-12-09):
el negocio se sabe por el médico. Hoy eso no se puede, porque el PIN es único
**dentro de un negocio**: dos hospitales pueden tener un médico con el mismo
PIN, y sin el código no se sabría quién entra.

## Solución

El PIN pasa a ser **único en toda la plataforma** (como el usuario del
personal, SPEC-02 v3). Con el PIN solo, el servidor encuentra al médico y,
con él, su negocio.

```
Médico ─► POST /doctor/session { pin } ─► huella global del PIN ─► professional_pins
        ─► médico + negocio ─► misma sesión de SPEC-14
        ◄─ { token, professional, business: { name, code } }
```

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `professional_pins` | `fingerprint` | text | Pasa de `pin-medico:<negocio>:<pin>` a `pin-medico:<pin>` (sin negocio) |
| | índice | único en `fingerprint` | Reemplaza el único `(businessId, fingerprint)` |

### Contrato de API (cambia)

| Verbo | Ruta | Antes | Ahora |
| --- | --- | --- | --- |
| POST | `/doctor/session` | `{ businessCode, pin }` | `{ pin }`; la respuesta gana `business: { name, code }` (para mostrar el nombre y el logo tras entrar) |
| GET | `/doctor/session/lock` | `?businessCode=` | sin parámetros (el bloqueo es del equipo) |
| PUT | `/professionals/:id/pin` | escribir un PIN a mano | ver D1 |

Errores sin cambio: 401 "PIN incorrecto. Te quedan N intentos.", 429 con
`Retry-After`. `businessCode` en el cuerpo pasa a ser un 400 (campo que no
existe), salvo D3.

### Reglas de negocio

1. El PIN identifica al médico en toda la plataforma: dos médicos, aunque
   sean de negocios distintos, nunca tienen el mismo PIN.
2. Sortear un PIN (SPEC-14) busca uno libre **en toda la plataforma**.
3. Un médico inactivo, o de un negocio inactivo, no entra (como hoy).
4. El mensaje de error es el mismo exista o no el PIN en otro negocio.
5. Los PIN ya guardados se pasan a la huella nueva al arrancar, una vez, con
   su copia cifrada. Si dos negocios tenían el mismo PIN, el más reciente
   queda **sin PIN** (el administrador sortea otro) y se apunta en el log. En
   la base local hoy: 61 PIN, **0 repetidos** entre negocios.

> Decisión pendiente D1: **¿se sigue pudiendo escribir un PIN a mano?** Con
> el PIN único en toda la plataforma, "ese PIN ya está en uso" le diría a un
> administrador que **existe un médico de otro hospital con ese PIN**, y con
> él podría entrar como ese médico. (a) **Recomendada:** solo se sortean; se
> quita escribirlo a mano (`PUT` → 410 o se borra la ruta). (b) Se puede
> escribir, pero si choca se responde lo mismo que un PIN "fácil" ("Elige
> otro PIN"), sin decir por qué; la fuga se reduce pero no desaparece (un
> rechazo sin razón aparente también es una pista).

> Decisión pendiente D2: **¿6 dígitos bastan?** Con código, quien adivina
> apunta a los médicos de **un** negocio; sin código, a **todos**. Con 1.000
> médicos en la plataforma, 1 de cada 1.000 intentos al azar acierta a
> alguien. Hoy el freno es 4 fallos por equipo (el equipo lo dice el propio
> navegador, se puede cambiar) y 300 en todo el servidor cada 15 min. (a)
> **Recomendada:** 6 dígitos + un freno nuevo **por IP** (10 fallos en 15 min
> → 15 min de bloqueo a esa IP), sin cambiar lo que el médico escribe. (b)
> Subir a 8 dígitos (1 de cada 100.000 con 1.000 médicos): hay que
> volver a sortear los PIN de todos los médicos. (c) Las dos.

> Decisión pendiente D3: **¿y los frontends viejos que aún mandan
> `businessCode`?** (a) **Recomendada:** se acepta y se ignora durante la
> transición (el frontend se actualiza con el prompt). (b) 400 en el acto.

## Sin cambios / fuera de alcance

- Televisores: siguen vinculándose con código del negocio + PIN de 3 dígitos
  (un PIN de 3 dígitos no puede ser único en toda la plataforma).
- Sesión del médico, 3 h sin uso, una sesión por médico, panel de equipos
  bloqueados (SPEC-17), auditoría.
- Antes de entrar, la pantalla no sabe el negocio: muestra el logo y el
  nombre de fábrica; después de entrar, los del negocio (`business`).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/doctor-access/pins.service.ts` | Huella global, sortear libre en la plataforma, D1 |
| `src/doctor-access/entities/professional-pin.entity.ts` | Índice único global |
| `src/doctor-access/doctor-session.service.ts`, `dto/pin.dto.ts`, controller | Entrada con `{ pin }`, `lock` sin código, `business` en la respuesta, freno D2 |
| `src/doctor-access/helpers/pin-brake.ts` | Freno por IP (D2) |
| `src/doctor-access/pin-migration.service.ts` | Pasar las huellas al arrancar (regla 5) |
| `docs/MIGRACION.md` | D3 global: los médicos ya no usan el código |

## Para el frontend

- "Entrada de médicos": quitar el campo "Código del hospital"; enviar solo
  `{ pin }`. Sin el nombre ni el logo del negocio antes de entrar (los de
  fábrica); tras entrar, `business.name` y `GET /brand/logo/{business.code}`.
- `GET /doctor/session/lock` sin parámetros.
- Si D1 (a): quitar "escribir PIN" en "PIN de médicos"; queda "sortear".
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Un médico entra solo con su PIN y la sesión es de su negocio; la
   respuesta trae `business`.
2. Dos negocios: cada médico entra al suyo; nunca se sortea un PIN que ya
   tenga otro médico de otro negocio.
3. PIN inexistente, médico inactivo o negocio inactivo → mismo 401.
4. Frenos: por equipo como hoy; D2.
5. Huellas viejas pasadas al arrancar; con un repetido sembrado a mano, el
   más reciente queda sin PIN.
6. Regresión de SPEC-14, 15, 17 y 18 (con la entrada nueva) en verde.
7. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [ ] Aprobación del dueño (D1–D3) — descartada el 2026-12-09
- [ ] Huella global, migración de huellas y sorteo
- [ ] Entrada con `{ pin }`, `lock`, respuesta con `business`, freno D2
- [ ] Verificación y regresión
- [ ] Prompt para el frontend
