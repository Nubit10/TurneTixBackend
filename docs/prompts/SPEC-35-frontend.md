# Prompt para el frontend — SPEC-35: Pantalla solo de publicidad

> **Estado del backend:** SPEC-35 está **implementada y verificada** (D1–D3).
> Se puede probar por el túnel. El 404 de la voz para un TV de publicidad
> dice: `Este televisor es de publicidad: no dice los llamados.`

Este prompt **se suma** a `SPEC-30-31-frontend.md` (salas, televisores,
editor de diseño, pantalla `/tv`). Solo cambia lo que se dice aquí.

## 0. Qué cambia, en una frase

Un televisor puede quedar **solo de publicidad**: se esconde la sección
**Turnos** y se muestra solo Video, solo Imágenes, o los dos. Además,
**cualquier** televisor puede esconder el **encabezado** (logo, nombre,
reloj) para usar toda la pantalla.

## 1. Tipos (cambian dos)

```ts
interface ScreenLayout {
  queue: Region;          // AHORA se puede esconder
  video: Region;
  images: Region;
  showHeader: boolean;    // NUEVO. Si falta en lo que llega, tómalo como true
}

// En cada televisor de GET /rooms (RoomScreen) y en screen de GET /screens/board (ScreenDisplay):
adsOnly: boolean;         // NUEVO. true = Turnos escondido (pantalla de publicidad). Solo lectura
```

`DEFAULT_LAYOUT` suma `showHeader: true`. No hay otros cambios.

## 2. Rutas

No hay rutas nuevas. Las mismas de SPEC-31:

- `PUT /screens/:id/display` `{ layout }`: ahora acepta
  `layout.queue.visible: false` y `layout.showHeader`.
- `PUT /rooms/:id/display` `{ layout }`: igual, para toda la sala.

Manda siempre las tres secciones con sus `x,y,w,h` (también las escondidas)
y `showHeader`.

Ejemplo, "Solo video" sin encabezado:

```json
PUT /api/screens/3f2b…/display
{
  "layout": {
    "queue":  { "visible": false, "x": 0, "y": 0, "w": 8, "h": 12 },
    "video":  { "visible": true,  "x": 0, "y": 0, "w": 12, "h": 12 },
    "images": { "visible": false, "x": 8, "y": 6, "w": 4, "h": 6 },
    "showHeader": false
  }
}
→ 200 { "screen": { …, "adsOnly": true, "layout": { … } } }
```

Fíjate: Turnos escondido puede tener las mismas coordenadas que Video. Las
secciones escondidas **no cuentan** para "se montan".

### Errores nuevos o que cambian

| Caso | Respuesta |
| --- | --- |
| Las tres secciones escondidas | 400 `La pantalla tiene que mostrar al menos una sección.` |
| `showHeader` que no es booleano | 400 `"Mostrar encabezado" debe ser sí o no.` |
| Turnos escondido | **Ya no es error** (antes 400 `La sección "Turnos" no se puede esconder.`) |

Las demás reglas siguen iguales: dentro de la pantalla, mínimo Turnos 4 × 4
(solo si está visible), Video e Imágenes 2 × 2, visibles sin montarse.

## 3. Editor de diseño (pestaña "Diseño", sección 5 del prompt anterior)

- **Turnos ahora tiene interruptor "Visible"**, como Video e Imágenes. Quita
  el texto "Siempre visible". Al activarlo, colócalo en el primer hueco libre
  con la misma lógica que las otras secciones (mínimo 4 × 4); si no hay
  hueco: "No hay espacio libre: achica otra sección primero".
- **Validación en vivo:** cambia la regla "Turnos siempre visible" por "al
  menos una sección visible". Si el usuario intenta apagar la última, no lo
  dejes y muestra: "La pantalla tiene que mostrar al menos una sección."
- **Interruptor nuevo "Mostrar encabezado"** (por defecto activado), arriba
  de la lista de secciones. En el lienzo: si está apagado, no dibujes la
  franja del encabezado y la cuadrícula ocupa todo el 16:9.
- **Aviso de publicidad:** cuando Turnos está escondido, muestra arriba del
  lienzo un aviso informativo (no de error):
  > **Pantalla de publicidad.** Este televisor no mostrará turnos, no dirá
  > los llamados por voz y no saldrá en "médicos que no salen en ningún
  > televisor". Lo que elegiste en "Qué muestra" se guarda para cuando vuelvas
  > a activar Turnos.
- **Plantillas rápidas nuevas** (se suman a las de antes; solo cambian el
  estado, sin guardar). Dejan Turnos escondido con sus coordenadas de antes:
  - "Solo video": video `0,0,12,12`; images escondida.
  - "Solo imágenes": images `0,0,12,12`; video escondido.
  - "Video + imágenes": video `0,0,8,12`; images `8,0,4,12`.
  - Agrúpalas bajo el título **"Publicidad"**, separadas de las de turnos.
    Ninguna plantilla cambia `showHeader`.
- Guardar, Deshacer, Volver a lo de fábrica (vuelve con Turnos visible y
  `showHeader: true`) y Aplicar a toda la sala: igual que antes.

## 4. Lista de salas y televisores (sección 4 del prompt anterior)

- En la tarjeta o miniatura de cada televisor con `adsOnly: true`, pon una
  **etiqueta "Publicidad"** (con un ícono de megáfono o de reproducir) junto
  al nombre. La miniatura se dibuja con su `layout` como siempre (sin
  encabezado si `showHeader` es false).
- En el editor del televisor, la pestaña **"Qué muestra"**, si `adsOnly`:
  muéstrala deshabilitada con la nota "Este televisor es de publicidad: no
  muestra turnos. Activa Turnos en la pestaña Diseño para elegir qué
  muestra." (No borres nada: el servidor lo guarda.)
- La pestaña **"Contenido"** se vuelve la importante. Si `adsOnly` y la
  sección Video está visible, sugiere apagar "Video sin sonido" con la ayuda
  "En una pantalla de publicidad no hay llamados que tapar". No lo cambies
  solo.
- El aviso "Médicos que no salen en ningún televisor" no cambia de forma: el
  servidor ya deja fuera a los de publicidad.

## 5. La pantalla del televisor (`/tv` y la app Turnos TV)

`GET /screens/board` trae `screen.adsOnly` y `screen.layout.showHeader`.

- **`showHeader: false`:** no pintes el encabezado; `.tv-area` ocupa el 100 %
  del alto. Con `true`, como hoy.
- **`adsOnly: true`:**
  - No pintes la sección Turnos (ya viene escondida) y no esperes `slots`:
    llega `[]`.
  - **No muestres el aviso emergente de llamado, no suenes el timbre y no
    reproduzcas la voz.** El servidor ya no le manda `ticket.called` ni
    `voice.test`, pero ignóralos igual si llegaran. No pidas
    `GET /screens/voice/:id` (responde 404).
  - No bajes el volumen del video "mientras suena un llamado": no hay
    llamados. Respeta `media.videoMuted` tal cual (si es `false` y el
    navegador bloquea el sonido, sigue sin sonido, como antes).
  - Video e Imágenes se pintan igual que en SPEC-31: video en bucle, slide
    cada `slideSeconds`, logo si la lista está vacía, sin reiniciar si la
    lista no cambió.
- **`screen.changed`** — vuelve a pedir la foto y repinta. Así un TV pasa de
  turnos a publicidad (o al revés) **sin recargar la página**. Al volver a
  turnos, retoma el comportamiento normal de llamados y voz.
- `screen.unlinked`, 401 `screen_unlinked`, `settings.changed`,
  `brand.changed`: sin cambios.

## 6. Prueba final (por el túnel)

1. En un televisor, plantilla "Solo video" → Guardar → 200, la tarjeta
   muestra la etiqueta "Publicidad" y el aviso de publicidad en el editor.
2. El TV conectado cambia solo (sin recargar) a video en pantalla completa
   con encabezado.
3. Apagar "Mostrar encabezado" → Guardar → el TV usa toda la pantalla.
4. Llamar un turno desde un consultorio (o con `npm run simular:llamados` del
   backend): en el TV de publicidad no aparece nada ni suena la voz; en otro
   TV con turnos, sí.
5. Intentar apagar las tres secciones → el editor no deja y muestra el
   mensaje; por la API directa → 400 con ese mensaje.
6. "Solo imágenes" y "Video + imágenes" → se ven bien en el TV.
7. Volver a activar Turnos → la etiqueta desaparece, "Qué muestra" se
   habilita con lo que tenía, y el TV vuelve a mostrar llamados y voz.
8. "Aplicar a toda la sala" con un diseño de publicidad → todos los TV de la
   sala quedan con la etiqueta.
