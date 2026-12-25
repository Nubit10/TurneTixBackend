# SPEC-56 — Clientes, planes, pagos y sedes

Estado: implementada (2026-12-24, v2; falta la revisión del dueño; pedida por el dueño ese día: «sigue construyendo todo lo que
habíamos acordado»). Alcance: módulos nuevos `src/platform` (con `my-sites`) y `src/plan-limits`; una
columna o dos en `businesses` y `users`; el tope de televisores al vincular. Frontend: sus SPEC-67 y 68.

## Problema

El dueño de Turnetix no tiene dónde ver a quién le vende, qué plan tiene cada institución, cuándo
vence ni quién pagó. Y el dueño de una IPS con varias sedes tiene que salir y volver a entrar con
otra cuenta para ver cada una.

## Solución

```
Cliente (organizations) ── plan, periodo, vencimiento, pagos
   ├─ Sede 1 (businesses) ── usuarios, televisores, turnos
   ├─ Sede 2 (businesses)
   └─ Dueño (users.organizationId) ── entra a cualquiera de sus sedes sin cerrar sesión
```

Un negocio sigue siendo la unidad de todo: **una sede es un negocio** unido a un cliente. Nada del
funcionamiento diario cambia.

### Modelo de datos

| Tabla | Campos |
| --- | --- |
| `organizations` | `name`, `taxId` (NIT, único), `kind` (`PRIVATE`, `PUBLIC`), `contactName`, `contactPhone`, `contactEmail`, `planId`, `period`, `agreedMonthlyPrice`, `hasAds`, `contractNumber`, `startsOn`, `expiresOn`, `notes`, `suspendedAt`, `suspendedSiteIds`, `lastExpiryNotice`, `mainSiteId` (la que paga el valor del plan) |
| `plans` | `key`, `name`, `description`, `integration`, `monthlyPrice`, `extraScreenPrice`, `maxScreens`, `extraSitePrice`, `setupPrice`, `siteSetupPrice`, `adsPrice`, `minimumMonthlyPrice`, `features`, `position`, `isActive` |
| `billing_settings` | Una fila: descuentos por periodo y días de plazo |
| `payments` | `organizationId`, `concept`, `amount`, `months`, `paidOn`, `coversFrom`, `coversTo`, `method`, `reference`, `note`, `recordedBy`, `voidedAt`, `voidReason` |
| `businesses` | + `organizationId`, `contractedScreens` |
| `users` | + `organizationId` (solo el dueño de la institución), `lastLoginAt` |

### Contrato de API

Todo `/platform/...` es solo de `SUPER_ADMIN`.

| Verbo | Ruta | Qué hace |
| --- | --- | --- |
| GET | `/platform/overview` | Resumen: clientes por estado, qué requiere atención, ingresos, usuarios, televisores |
| GET / POST | `/platform/clients` | Lista con filtros (`q`, `status`) / crea el cliente con su primera sede y su dueño |
| GET / PATCH | `/platform/clients/:id` | Ficha con sedes y pagos / cambia datos, plan, precio y vencimiento |
| POST | `/platform/clients/:id/suspend`, `/resume` | Suspende y reactiva todas sus sedes |
| POST | `/platform/clients/:id/sites` | Agrega una sede |
| PATCH | `/platform/sites/:id` | Nombre, municipio, televisores contratados, encendida, cambiarla de cliente |
| POST | `/platform/clients/:id/payments` | Registra un pago |
| GET | `/platform/payments` | Todos los pagos |
| POST | `/platform/payments/:id/void` | Anula un pago (no se borra) |
| GET / POST | `/platform/plans` | Planes, descuentos y plazos / crea un plan |
| PATCH | `/platform/plans/:id` | Precios, topes y textos |
| PUT | `/platform/billing-settings` | Descuentos por periodo y días de plazo |
| GET / POST | `/platform/users` | Todas las cuentas de todos los clientes / crea una |
| PATCH | `/platform/users/:id` | Nombre, usuario, contraseña, encendida, dueño |
| GET | `/my-sites` | Las sedes del dueño de la IPS, con sus cifras de hoy |
| POST | `/my-sites/:businessId/enter` | Sesión nueva en esa sede, sin volver a escribir la contraseña |
| GET | `/my-plan` | Al administrador: estado del plan, vencimiento y televisores (sin precios) |

### Reglas de negocio

1. **Precio mensual** = plan (primera sede, con un televisor) + `extraSitePrice` por cada sede más
   (con un televisor) + `extraScreenPrice` por cada televisor adicional + publicidad si la tiene. Si
   hay precio acordado, manda ese. El descuento del periodo va sobre el total del periodo; la puesta
   en marcha no lleva descuento.
2. Usuarios, médicos, consultorios y soporte no se cobran ni tienen tope.
3. **Estados**, calculados con el reloj: `NO_PLAN`; `ACTIVE`; `EXPIRING` (faltan 30 días o menos; 15 en
   el trimestral y 5 en el mensual, que si no estaría siempre por vencer); `OVERDUE` (venció y corre el
   plazo: 15 días IPS privada, 60 hospital público); `RESTRICTED` (terminó el plazo); `SUSPENDED`.
4. `RESTRICTED`: se sigue llamando a los pacientes, pero no se crean usuarios, consultorios ni
   televisores. `SUSPENDED` **solo por orden del dueño**: nadie entra y los datos se conservan.
5. Un pago de la mensualidad corre el vencimiento los meses pagados, desde el vencimiento y no desde
   el día del pago. Es anticipado o atrasado según la fecha contra la que cubre.
6. Un pago no se borra: se anula con motivo. Al anular el último, el vencimiento vuelve atrás.
7. **Tope de televisores**: por sede, cuentan los aparatos vinculados. Solo se aplica a un cliente con
   plan. Pasar del máximo del plan pide autorización expresa del dueño (`authorizeExtraScreens`).
8. Dueño de la institución: es una cuenta `ADMIN` con `organizationId`. El token lleva la sede en la
   que está; la estrategia comprueba en cada petición que esa sede sea de su institución y esté
   encendida. **Ningún otro administrador puede cambiar esa cuenta**: quien la tomara alcanzaría todas
   las sedes.
9. Aviso al celular del dueño (Web Push) a los 30, 15 y 5 días, y el día del vencimiento.
10. Entrar a una sede apagada o de un cliente suspendido responde 403 `business_inactive`: no es la
    contraseña. Un cliente restringido recibe 403 `plan_restricted` al crear lo que ya no puede.
11. Crear un negocio por `/businesses` crea también su cliente: ninguna sede queda suelta. Una sede se
    puede pasar a otro cliente para juntar las que se crearon por separado: su dueño de antes queda como
    administrador de esa sede, sin acceso a las del cliente nuevo; si el de antes se queda sin sedes, se
    retira, salvo que tenga pagos (400). Con un cliente suspendido no se mueve.
12. Los precios solo salen por `/platform/...`: ni la página pública ni las instituciones los ven.

## Sin cambios / fuera de alcance

- `/businesses` sigue igual para lo que ya lo usa; el panel pasa a `/platform/...`.
- Facturación electrónica y pagos en línea.
- Equipo de Turnetix con roles propios (Cobros, Soporte): queda para después.

## Criterios de aceptación

1. Crear un cliente con plan, dueño y primera sede; agregarle otra sede; el dueño entra a las dos.
2. Un pago de 3 meses corre el vencimiento 3 meses; anularlo lo devuelve.
3. Con el tope lleno, vincular otro televisor se rechaza con el motivo.
4. Un administrador de sede no puede cambiar la contraseña del dueño ni entrar a otra sede.
5. `npm run build` y `npm run lint` sin errores; rutas probadas contra la base.

## Progreso

- [x] Modelo, reglas puras y sus pruebas
- [x] Clientes, sedes, planes, pagos y usuarios
- [x] Topes, estados y avisos
- [x] «Mis sedes» y la entrada a cada una
- [x] Verificación contra la base

## Resultado

Comprobaciones en vivo contra la base local, más el recorrido completo desde el navegador (SPEC-67 y 68
del frontend): crear un cliente, su primer pago y su vencimiento, anularlo, suspender y reactivar, agregar
y apagar una sede, y entrar a cada una como dueño. Fuera de dev, antes de desplegar, correr
`scripts/sql/spec56-clientes-y-planes.sql`. Al arrancar, si no hay planes, la API crea los dos de partida
(`src/platform/helpers/first-plans.ts`; después mandan los del panel) y une cada negocio que ya existe a
su propio cliente, sin plan: nada cambia para sus usuarios.
