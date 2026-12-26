# SPEC-66 — La publicidad no se cobra, y la base para un servidor nuevo

Estado: implementada (2026-12-26). Pedida por el dueño, con captura del PDF de los planes; vale como aprobación.

## Problema

Los planes cobraban $60.000 al mes por poner publicidad en los televisores. El dueño no maneja ese cobro: cada
institución pone sus imágenes y videos sin pagar nada. Además, en producción la API no crea las tablas y no había
con qué crear una base nueva.

## Reglas

1. No existe ningún precio por publicidad, ni se nombra en los planes, en la cuenta ni en «Mi plan».
2. Poner imágenes y videos en un televisor sigue igual, en cualquier plan.
3. Los pagos ya registrados no cambian.
4. Una base nueva se crea con `scripts/sql/esquema-inicial.sql`, que ya trae todo lo de los `specNN-….sql`.

## Contrato

Desaparecen `adsPrice` de los planes y `hasAds` de los clientes y de `GET /my-plan`. Mandarlos da 400: el Frontend se
actualiza a la vez (su SPEC-80).

## Datos

`scripts/sql/spec66-sin-cobro-de-publicidad.sql`, en toda base que ya exista, con la API apagada y una copia antes. Borra
`plans.adsPrice` y `organizations.hasAds`, y quita ese punto del plan Integrado.

## Progreso

- [x] Código, pruebas y SQL.
- [x] Base nueva creada con el archivo y un usuario sin privilegios, y la API en `STAGE=prod` contra ella: ingreso, planes,
      alta de un cliente, sus cuentas y las cuatro voces.
- [x] Base local migrada, con copia previa.
- [x] `deploy/`: servicio, actualización y copias de seguridad.
- [x] `deploy/superadmin.sh` (pedido del dueño): crea o cambia usuario, clave y nombre del super administrador, y cierra sus
      sesiones. Probado contra una base de ensayo y la API en `STAGE=prod`.
- [ ] Correr la guía completa en la VPS.
