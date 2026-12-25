# SPEC-60 — La institución ve su plan completo y el ticket dice de qué institución viene

Estado: implementada (2026-12-25, v1; pedida por el dueño ese día). Alcance: `src/platform` y `src/support`.
Solo campos nuevos en respuestas. Sin tablas, columnas ni rutas nuevas. Frontend: su SPEC-72.

## Problema

- `GET /my-plan` solo daba el nombre del plan y su vencimiento: la institución no sabía qué incluye.
- El ticket traía el nombre de la sede. Con varias sedes («Sede Norte»), el soporte no sabía de quién era.

## Solución

### Contrato de API

| Verbo | Ruta | Quién | Cambio |
| --- | --- | --- | --- |
| GET | `/my-plan` | ADMIN | Respuesta completa (abajo) |
| GET | `/platform/support/tickets` y `/:id` | SUPER_ADMIN | `business.institution`; `q` busca también en ese nombre |

```
{ institution, status, daysLeft, startsOn, expiresOn, graceEndsOn, awaitingFirstPayment,
  plan: { name, description, integration, maxScreens, hasAds, features: string[],
          base: { name, features: string[] } | null } | null,
  sites: [{ id, name, city, isCurrent, contractedScreens, linkedScreens, activeUsers }] }
```

### Reglas de negocio

1. **Nunca salen precios** en `/my-plan`: ni de lista, ni acordados, ni descuentos.
2. El dueño de la institución recibe todas sus sedes; el administrador de una sede, solo la suya.
3. Sin plan asignado, `plan` es `null` y el resto va igual. No es un error.
4. `awaitingFirstPayment`: tiene plan y todavía no se registra ningún pago. Sirve para no decir «vence hoy» a
   una institución recién creada.
5. `base`: si una característica dice «Todo lo del plan X» y ese plan existe, se devuelve X con lo que incluye,
   sin repetir lo que ya está en el plan, y ese renglón sale de `features`. Si no existe, el renglón se queda.
6. `business.institution` es el nombre del cliente; una sede sin cliente usa el suyo. El aviso al dueño (Web
   Push) dice institución, sede si se llama distinto, y rol.

## Fuera de alcance

Cambiar de plan o pagar desde la institución.

## Archivos

- `src/platform/helpers/my-plan.ts` (+ spec), `src/platform/my-sites.service.ts`
- `src/support/helpers/support-view.ts`, `ticket-notice.ts`, `support.spec.ts`, `src/support/support.service.ts`

## Resultado

Probada en una copia de la base con las cuentas de cada rol: institución nueva con Integrado, con Esencial, sin
plan y con tres sedes; 403 para admisionista, portero y super administrador, 401 sin sesión. 635 unitarias.
