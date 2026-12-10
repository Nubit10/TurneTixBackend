# Prompt para el frontend — SPEC-21: grupos de TV

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Añade los **grupos de televisores** al panel "Televisores" (SPEC-20). Un
grupo ("Sala PYM", "Odontología"…) tiene un **PIN propio de 3 dígitos** y una
**cobertura**: qué servicios, programas, especialidades o consulta general
muestra. El televisor que se vincula con el PIN de un grupo queda en él y ve
**solo** sus consultorios y oye **solo** sus llamados. Un televisor **sin
grupo** sigue mostrando todo, como hoy.

**La app del televisor no cambia nada**: `/screens/board` y
`/screens/stream` ya le llegan filtrados. Lo único nuevo para ella es
`groupName` en la respuesta de vincular (puede mostrarlo un momento).

**URL base de la API:** `https://fc79-2803-b2a0-82-8c76-78a6-14a9-535e-8b03.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1`.

Todas las rutas de abajo: `Authorization: Bearer <jwt del personal>` con la
sección `screens` (sin ella → 403). Un id de otro negocio → 404. Los errores
traen `message` en español: muéstralo tal cual.

## 1. Tipos

```ts
interface Coverage {            // una entrada por servicio
  serviceId: string;
  all: boolean;                 // el servicio entero (presente y futuro)
  generalConsultation: boolean; // médicos SIN programa ni especialidad
  programIds: string[];
  specialtyIds: string[];
}
interface ScreenGroup {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  coverage: Coverage[];
  screens: number;              // televisores vinculados en el grupo
  pin: string | null;           // para dictarlo, como el PIN general
  presentation: Presentation | null;
}
interface Presentation {        // la columna "Servicio" de SUS televisores
  show?: 'program' | 'specialty' | 'programOrSpecialty';
  showByOffice?: Record<string /* officeId */, 'service' | 'program' | 'specialty' | 'programOrSpecialty'>;
}
```

## 2. Lista y creación

### `GET /screen-groups` → `{ groups: ScreenGroup[] }`

Por nombre. Pinta una tarjeta por grupo: nombre, **PIN grande**, la
cobertura en palabras (por servicio: "todo el servicio", o "PYM, HTA y
consulta general"; nombres de `GET /services`, `/programs`, `/specialties`),
cuántos televisores tiene y si está activo. Los desactivados, atenuados.

### `POST /screen-groups` `{ name, coverage }` → 201 `{ group, pin }`

El editor de cobertura: por cada servicio elegido, casillas "Todo el
servicio" (si se marca, las demás se apagan), sus programas, sus
especialidades y "Consulta general (sin programa ni especialidad)". Los
programas y especialidades se listan **del servicio en que se eligen**.

Errores 400 (muéstralos):
- `Elige al menos un servicio para el grupo.`
- `Un servicio aparece dos veces en el grupo.`
- `Cada servicio del grupo tiene que cubrir algo: …`
- `Uno de los programas elegidos no existe o es de otro servicio. Recarga la página.`
- `Ya existe un grupo de televisores llamado "X".` (sin distinguir mayúsculas)

## 3. Cambiar un grupo

### `PATCH /screen-groups/:id` → `{ group }`

**Un solo cambio por petición**: `{ name }`, `{ coverage }` (la reemplaza
entera) o `{ isActive }`. Dos o ninguno → 400.

- Desactivar con televisores → 400 `Este grupo tiene televisores. Mueve o
  desvincula sus televisores primero.` Un grupo desactivado no vincula, no
  recibe televisores ni PIN nuevo.
- Cambiar la cobertura de un grupo con televisores los actualiza solos.

### `POST /screen-groups/:id/pin` → `{ group, pin }`

PIN nuevo. Confirma antes: los televisores ya en el grupo siguen; el PIN
viejo ya no vincula nuevos.

### `POST /screen-groups/:id/general-pin` → `{ group, pin }`

"Pasar el PIN general a este grupo": el PIN general vigente se convierte en
el de este grupo. Explícalo en la confirmación: **los televisores nuevos**
que escriban ese número entran al grupo; **los ya vinculados** con él siguen
mostrando todo hasta que los muevas. Errores 400: `No hay un PIN general
vigente…`, `Ese PIN general ya pasó a un grupo. Crea un PIN general nuevo si
lo necesitas.`, grupo desactivado.

En `GET /screens` el `pin` general trae ahora `cededTo` (nombre del grupo o
`null`) y `cededInUse`. Si `cededTo` y `cededInUse`: "Este PIN ahora es del
grupo X". Si `cededTo` y no `cededInUse`: "Pasó al grupo X, que ya lo
cambió: este número ya no sirve. Crea un PIN general nuevo".

## 4. La columna "Servicio" del grupo

`GET /screen-groups/:id/presentation` → `{ presentation }`
`PUT /screen-groups/:id/presentation` `{ presentation: Presentation | null }` → `{ presentation }`

El mismo editor que la columna Servicio de Ajustes (SPEC-19): qué muestra
(servicio / programa / especialidad / programa o especialidad) y
excepciones por consultorio. `null` o `{}` = "como la general de Ajustes".
Los televisores del grupo la toman en el acto. Consultorio que no es del
negocio → 400.

## 5. Mover un televisor y el aviso

### `PUT /screens/:id/group` `{ "groupId": "<uuid>" | null }` → `{ groupId }`

En cada fila del panel de televisores, un selector "Grupo" (`Sin grupo —
muestra todo` + los grupos activos). `GET /screens` trae `groupId` en cada
televisor. No hace falta tocar el televisor: cambia solo. Grupo desactivado →
400; de otro negocio → 404.

### `GET /screen-groups/uncovered-doctors` → `{ applies, professionals: { id, name, serviceId }[] }`

Si `applies` y la lista no está vacía, un aviso en el panel: "Estos médicos
no salen en ningún televisor de grupo: …". Con `applies: false` no muestres
nada (no hay grupos con televisores).

## 6. Al borrar del catálogo

Borrar un servicio, programa o especialidad que cubre algún grupo da 400
`Este servicio no se puede borrar porque lo usa un televisor.` (y "Este
programa…", "Esta especialidad … la usa …"). Solo muestra el mensaje.

## Prueba final

1. Crea un PIN general y dos grupos: "Sala PYM" (Consulta externa → programa
   PYM) y "Odontología" (todo el servicio). Comprueba los PIN distintos.
2. Vincula un televisor con el PIN de "Sala PYM" y otro con el general.
   El primero ve solo el consultorio del médico con PYM; el segundo, todo.
3. Llama desde el consultorio de otro médico: suena solo en el televisor sin
   grupo. Llama desde el de PYM: suena en los dos.
4. Mueve el televisor sin grupo a "Odontología" desde el selector: cambia sin
   tocarlo. Vuélvelo a "Sin grupo".
5. En "Sala PYM" elige que la columna Servicio muestre el programa: su
   televisor dice "PYM"; el otro, el servicio.
6. Intenta desactivar "Sala PYM" (400) y pasar el PIN general a
   "Odontología"; vincula un tercer televisor con ese número: entra al grupo.
