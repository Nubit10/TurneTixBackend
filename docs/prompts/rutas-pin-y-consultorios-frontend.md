# Prompt para el frontend — rutas del PIN de médicos y de Consultorios

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Las pantallas **"PIN de médicos"** y **"Consultorios"** fallan con
`Cannot GET /api/profesionales/pines` y `Cannot GET /api/turnos/modulos?todos=1`.
Esas rutas son del sistema viejo (el monolito) y **no existen** en el backend
nuevo. Hay que cambiarlas por las de abajo y validar que todo funcione.

**URL base de la API:** `https://e9e3-2803-b2a0-82-8c76-7dc1-9051-c28a-223d.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1` y el `Authorization: Bearer`
del usuario. Los errores traen `message` en español: muéstralo tal cual.

**Cuentas de prueba:** `admin.prueba` (negocio con código `prueba`) y
`admin` (negocio `hospital-chinu`); la contraseña te la da el dueño.

## 0. Antes de nada: busca todas las rutas viejas

Busca en todo el frontend `/api/profesionales`, `/api/turnos/`, `/api/marca`
y cualquier otra ruta en español. **Ninguna existe** en el backend nuevo: las
rutas son en inglés y por recurso (`/offices`, `/professionals`,
`/services`, `/programs`, `/specialties`, `/professional-pins`, `/brand`…).
Haz una lista de las que encuentres y cámbialas; si alguna no tiene
equivalente claro, anótala y pregúntale al dueño.

## 1. PIN de médicos

**Listar:** `GET /professional-pins` (antes `/api/profesionales/pines`).

```ts
type Shift = 'MORNING' | 'AFTERNOON' | 'FULL_DAY';
interface ProfessionalPinRow {
  professionalId: string;
  name: string;
  isActive: boolean;        // el médico
  shift: Shift;             // pestañas "Jornada de la mañana / tarde" (FULL_DAY sale en las dos)
  office: string | null;    // nombre del consultorio habitual
  attendsToday: boolean;    // tiene citas hoy (vienen primero)
  pin: null | {             // null = sin PIN
    isActive: boolean;
    value: string | null;   // el PIN en claro SOLO si el usuario tiene la llave de acción "action:manage-pins"; si no, null
  };
}
// Respuesta: ProfessionalPinRow[] (ya ordenada)
```

**Acciones** sobre `/professionals/:professionalId/pin`:

| Botón | Petición | Respuesta |
| --- | --- | --- |
| Sortear PIN | `POST` (sin cuerpo) | `{ pin: "482913" }`: muéstralo para dictarlo |
| Escribir PIN | `PUT { "pin": "482913" }` | `{ ok: true }` |
| Activar / Desactivar | `PATCH { "isActive": true \| false }` | `{ isActive }` |
| Eliminar | `DELETE` | 204 sin cuerpo |

Tras cada acción, vuelve a pedir `GET /professional-pins`.

Errores: 400 (PIN mal formado, "fácil" o de otro médico: muestra `message`),
403 (sin la sección "PIN de médicos" o sin la llave para cambiarlo), 404
(médico de otro negocio o borrado).

## 2. Consultorios

**Listar:** `GET /offices?all=true` (antes `/api/turnos/modulos?todos=1`).

- Sin `all=true` vienen solo los activos; con `all=true`, también los
  inactivos (para la tarjeta "Inactivos").
- Filtro por servicio: `&serviceId=<uuid>` (trae los de ese servicio y los
  que no tienen servicio).

```ts
interface Office {
  id: string;
  name: string;
  serviceId: string | null;
  isActive: boolean;
  number: number | null;        // número escrito a mano
  effectiveNumber: number | null; // el que se usa (el escrito o el que sale del nombre)
  label: string;                // cómo se muestra
  createdAt: string;
  updatedAt: string;
}
```

Crear: `POST /offices`, editar: `PATCH /offices/:id`, uno: `GET /offices/:id`.

## 3. Entrada del médico (sin cambios: sigue con el código)

El médico entra con **código del negocio + PIN** (no se quita el código):

- Al abrir la pantalla: `GET /doctor/session/lock?businessCode=<código>` con la
  cabecera `X-Device-Id` (un id al azar guardado en `localStorage`).
- Entrar: `POST /doctor/session { businessCode, pin }` con `X-Device-Id`.
  Guarda `token` y úsalo como Bearer en `/doctor/*`.
- 401 → "PIN incorrecto. Te quedan N intentos." (muéstralo tal cual); 429 →
  mensaje y espera de `Retry-After`.
- Logo de esa pantalla: `<img src="{API}/brand/logo/{código}">`. Si da error
  (404: el negocio no subió logo), pon el logo de fábrica con `onError`.
  **Nunca** una imagen rota con el texto alternativo, como pasa hoy.

## 4. Prueba final (por el túnel)

1. Entra como `admin.prueba` → "PIN de médicos": se ven los médicos (ya no
   sale el error rojo), con sus pestañas de jornada y el buscador.
2. Sortea un PIN a un médico: aparece el PIN. Desactívalo y actívalo.
3. "Consultorios": se ven las tarjetas Total / Con agenda / Sin agenda /
   Inactivos y la lista, sin el error rojo. Crea un consultorio y desactívalo:
   pasa a "Inactivos".
4. Cierra sesión → "¿Eres médico?" → código `prueba` + el PIN sorteado:
   entra a la pantalla del consultorio. El logo no sale roto.
5. Entrega al dueño la lista del paso 0 (rutas viejas encontradas y por cuál
   se cambiaron).
