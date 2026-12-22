# Producto — DigiTurno

## Qué es

Sistema de **gestión y llamado de turnos** para negocios con atención por
cita y sala de espera (hospitales, clínicas, IPS, consultorios).

Nace del monolito *Sistema de Turnos* (`C:\Users\Daniel Rivero\Documents\Sistema De Turnos`),
hecho en Next.js para **un solo hospital** (ESE Hospital San Rafael de Chinú).
DigiTurno lo saca a este backend NestJS, **módulo por módulo**, y lo vuelve
**multi-negocio**: muchos negocios en la misma instalación, cada uno con sus
datos aislados.

## El flujo del día (igual que en el monolito)

```
Carga de agenda  →  Llegada del paciente  →  Turno en la fila del médico
 (XML/Excel del        (admisiones busca           │
  sistema del          por documento:              ▼
  negocio, o citas     cita PROGRAMADA →     El médico llama desde su
  a mano)              PRESENTADO)           consultorio (entra con PIN)
                                                   │
                                                   ▼
                                  Televisor de la sala muestra turno,
                                  consultorio y médico, con voz/campana
                                                   │
                                                   ▼
                                  Atendido / ausente / cierre automático
                                  al fin de la jornada. Todo queda auditado.
```

## Usuarios y roles

| Rol | Quién | Qué hace |
| --- | --- | --- |
| `SUPER_ADMIN` | Dueño de la plataforma (nuevo) | Crea y administra negocios |
| `ADMINISTRADOR` | Administrador del negocio | Todo dentro de su negocio: catálogos, cuentas, ajustes, televisores, PIN |
| `OPERADOR` | Admisiones / mostrador | Carga agenda, crea citas, registra llegadas. Ve solo las secciones que le asignen |
| Médico / profesional | Sin cuenta | Entra a su consultorio con **PIN de 6 dígitos** y llama a sus pacientes |
| Televisor | Sin cuenta | Nace en el panel dentro de una **sala** y se conecta con **su PIN de 3 dígitos** (SPEC-30); muestra la cartelera en vivo con su propio diseño (SPEC-31) |

## Reglas que no cambian al migrar

- **Privacidad (req. sección 17 del monolito):** solo se guardan los datos del
  paciente necesarios para el turno: documento, nombre, hora, profesional,
  servicio, procedimiento/CUPS. A la pantalla pública no viaja nada que no
  esté configurado.
- **Auditoría:** quién hizo qué y cuándo, copiando el nombre del momento.
- **Secretos:** PIN y enlaces se validan por huella (HMAC/SHA-256); la copia
  recuperable va cifrada. Nada en claro.
- **Fechas:** cada día se guarda como `AAAA-MM-DD` en la hora local del negocio.

## Qué cambia: multi-negocio

- Todo dato pertenece a un **negocio** (`negocioId`). Ninguna consulta cruza
  negocios.
- Las unicidades que hoy son globales pasan a ser **por negocio** (nombre de
  servicio, prefijo, consultorio, profesional, código de turno del día, PIN…).
- Lo que hoy es fila única (`Configuracion`, `ReglasCierreTurnos`) pasa a ser
  **una fila por negocio**.
- La zona horaria deja de ser fija (Colombia): es un dato del negocio.
- "Hospital" en el código y los textos pasa a ser "negocio".

## Fuera de alcance (por ahora)

Retirado en el monolito y no se migra hasta que se decida:

- Histórico (sus datos no están validados). El Historial de turnos y los
  Reportes sí se migraron (SPEC-27): siguen vivos en el monolito. Las
  Estadísticas se hicieron con un criterio escrito y aprobado (SPEC-29).
- Cuenta de demostración y simulación de carga.
- Integración por API con el sistema del negocio (hoy la agenda entra por archivo).
