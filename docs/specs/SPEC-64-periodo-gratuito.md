# SPEC-64 — Periodo gratuito de un cliente

Estado: implementada (2026-12-26, v1; pedida por el dueño ese día). Alcance: `src/platform` y `src/plan-limits`.
Una columna nueva. Frontend: su SPEC-78.

## Problema

Al crear un cliente no había cómo darle unos días de uso sin pagar, ni cómo decirle a la institución que está en
ellos. Corregir a mano el vencimiento no distinguía «gratis» de «pagado».

## Solución

### Modelo de datos

`organizations.trialEndsOn date null`: hasta cuándo se le dio gratis. `null` = no se le dio.

Está en periodo gratuito quien tiene plan y `trialEndsOn = expiresOn` (`isTrial`). El primer pago corre `expiresOn` y
con eso termina; anular ese pago lo devuelve. `trialEndsOn` se queda como registro.

### Contrato de API

| Verbo | Ruta | Quién | Cambio |
| --- | --- | --- | --- |
| POST, PATCH | `/platform/clients`, `/:id` | SUPER_ADMIN | `trialEndsOn` opcional: `AAAA-MM-DD`, o `null` para quitarlo |
| GET | `/platform/clients`, `/:id` | SUPER_ADMIN | `trialEndsOn`, `isTrial` y el estado `TRIAL`, que también filtra |
| GET | `/platform/overview` | SUPER_ADMIN | `isTrial` en quienes hay que atender |
| GET | `/my-plan` | ADMIN | `isTrial` y el estado `TRIAL`. Sigue sin precios |

### Reglas de negocio

1. **Es opcional**: sin `trialEndsOn`, todo queda como en la SPEC-56.
2. Pide un plan y una fecha posterior a la de inicio. Darlo pone `expiresOn` en esa fecha; quitarlo la devuelve al
   día de inicio.
3. Se da, se alarga, se acorta o se quita **mientras no haya pagos del plan**. Después responde 400.
4. Estado `TRIAL` hasta el último día incluido. Desde el siguiente corre la gracia de siempre (`OVERDUE`: 15 días las
   privadas, 60 las públicas) y luego `RESTRICTED`, con un mensaje que dice que terminó el periodo gratuito.
5. El primer pago cuenta desde que termina lo gratis, aunque se registre antes. Ese día queda como día de corte.
6. Quien está en periodo gratuito no suma al ingreso mensual.
7. Hay que atenderlo cuando le quedan 5 días o menos. Los avisos al dueño salen a los 5 días y el último día.

## Fuera de alcance

Que la institución lo pida o lo active sola.

## Archivos

- `src/platform/helpers/billing.ts` y `my-plan.ts` (+ specs), `interfaces/billing.ts`, `dto/client.dto.ts`
- `src/platform/clients.service.ts`, `client-reader.service.ts`, `payments.service.ts`, `overview.service.ts`,
  `expiry-notices.job.ts`, `entities/organization.entity.ts`, `src/plan-limits/plan-limits.service.ts`
- `scripts/sql/spec64-periodo-gratuito.sql`: fuera de dev, antes de arrancar. En dev la columna se crea sola.

## Resultado

26 comprobaciones de la API en una copia de la base: crear con y sin periodo gratuito, alargar, acortar, quitar y
volver a dar, fechas inválidas, primer pago y su anulación, último día, vencido y restringido, 403 para la
institución. 646 unitarias.
