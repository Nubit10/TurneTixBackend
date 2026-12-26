# SPEC-57 — Auditoría completa: lo que podía tumbar o engañar a la API

> Cambiada por la SPEC-61 (2026-12-25): los consultorios ya no tienen sala; con un solo televisor, el
> consultorio nuevo sale en él.

Estado: implementada (2026-12-25, v1; pedida por el dueño ese día: «auditar todo el proyecto… que no nos
puedan tumbar»). Alcance: toda la API. Sin tablas, columnas ni rutas nuevas. Frontend: su SPEC-69.

## Problema

Se atacó una copia de la API y de la base con cada rol. Estaba bien aislada entre negocios, pero un
solo archivo o una avalancha de peticiones podían dejarla sin responder para todos los hospitales.

## Lo que se encontró y cómo quedó

### Podía tumbar el servidor

| Falla | Ahora |
| --- | --- |
| Un XML de medio mega hecho a propósito lo congelaba 5 s | Se recorre una sola vez (`report-xml.ts`) |
| Un Excel de 95 KB se abría en cientos de MB | Tope de 40 MB ya abierto, sin creer en lo que declara (`xlsx-size.ts`) |
| Leer un reporte grande detenía a los demás | Hilo aparte, con 20 s y 512 MB como mucho (`report-reader.ts`) |
| Sin llave se podían abrir WebSocket sin límite | 500 en total, 20 por red y 60 aperturas por minuto (el tamaño del mensaje ya lo cortaba Nest) |
| Una avalancha de ingresos llenaba los hilos de Node | Contraseñas de a tres; con 150 en espera, 503 en el acto |
| Un disco lleno de archivos de soporte tumbaba también la base | Siempre quedan 2 GB libres |
| Dos copias arrancando a la vez: una moría y quedaba viva sin atender | Candado en la base (`one-at-a-time.ts`), y si no arranca, termina |
| Con la base caída, cada petición esperaba para siempre | Tiempo máximo de espera y de consulta |

### Podía engañarlo

- **Frenos que se saltaban.** Mil intentos mandados a la vez pasaban antes de contar el primer fallo
  (`in-flight.ts`), y en IPv6 bastaba con cambiar de dirección (se cuenta la red /64, `network-of.ts`).
- **Dejar por fuera a otros.** Fallar 50 veces bloqueaba al administrador de un hospital: desde donde
  él ya entró, sigue entrando. Con el PIN nuevo, el tope de todo el servidor sube de 300 a 3000.
- **La contraseña actual** se podía adivinar sin freno desde una sesión abierta: 8 fallos en 15 min.
- **Webhooks y conectores** podían apuntar a la red interna, también cambiando el DNS después de
  revisarlo. La dirección se revisa al conectar (`outgoing-request.ts`, `private-network.ts`).
- **La documentación interna** (`/api/docs`) no se publica en producción.
- En producción no arranca sin un `JWT_SECRET` de 32 letras, y avisa de lo demás que falte (`startup.ts`).

### No funcionaba bien

- 40 rutas daban 500 con datos raros (carácter nulo, `null`, fechas imposibles). Son 400 con su
  mensaje (`clean-input.pipe.ts`, `database-problem.ts`).
- **El médico llamaba y el televisor no mostraba nada:** los consultorios que crea la carga quedaban sin
  sala. Con una sola sala, la toman solos (`only-room.ts`); con varias, el panel avisa.
- A la admisionista «Nueva cita» le daba 403: pedía el permiso de cambiar ajustes.
- Dos ventanas de `/tv` en el mismo equipo se quitaban el código de vinculación una a la otra.
- Un sistema lento retenía los webhooks de todos los negocios, y los suyos salían dos veces.

### Era lento

- `/history` de 92 días pasaba 1,9 s dentro del servidor sin atender a nadie más. Tarda 0,8 s y los
  demás esperan 0,29 s en vez de 1,5.

## Criterios de aceptación

1. 243 rutas con 10 identidades: cada una responde solo a quien tiene permiso.
2. Un negocio no lee ni cambia nada de otro, por la dirección ni por el cuerpo.
3. 14 493 entradas raras sin un solo 500.
4. Durante cada ataque, otro usuario espera menos de medio segundo y nada se cae.

## Resultado

Los cuatro se cumplen en una copia de la base. Lo que esperó otro usuario durante cada ataque:

| Ataque | Respuesta | Espera de otro |
| --- | --- | --- |
| XML trucado | 400 en 97 ms | 5 ms |
| Excel bomba | 400 en 0,8 s | 2 ms |
| 60 MB por WebSocket sin llave | Corta (1009) | 9 ms |
| 1500 WebSocket sin llave | Quedan 40 | 304 ms |
| 27 000 aperturas de canal en 5 s | 401 y 429 | 25 ms |
| 300 códigos de televisor | 119 y 429 | 30 ms |

604 pruebas unitarias. La puerta de un servidor real (nginx, HTTPS, firewall) está en
`docs/despliegue.md` del Frontend y falta probarla en la VPS.

**Antes de desplegar:** `STAGE=prod`, `TRUST_PROXY=1`, `JWT_SECRET`, `SECRETS_KEY` y `CORS_ORIGINS` con
el dominio. Sin `TRUST_PROXY=1`, todos los hospitales comparten los mismos frenos.
