# Prompt para el frontend — Videos e imágenes completos en el televisor

> **Solo frontend.** El backend no cambia: ni rutas, ni campos, ni
> respuestas. Corrige lo que pedía `SPEC-30-31-frontend.md` (§8.3), que
> decía `object-fit: cover` para Video e Imágenes.

## 0. Qué se quiere, en una frase

Toda imagen y todo video que se vean en el televisor tienen que verse
**completos** en la sección donde están, sea cual sea el tamaño que el
administrador le dio en el diseño (cuadrícula 12 × 12) y el tamaño del
aparato. **Nunca se recorta contenido.**

## 1. El cambio

Hoy las secciones usan `object-fit: cover`: llenan la caja y **recortan**
lo que no cabe (un video 16:9 en una sección alta pierde los lados; una
imagen vertical en una sección ancha pierde arriba y abajo). Se cambia a
**`object-fit: contain`**: el medio se escala hasta tocar el borde más
cercano y se ve entero.

Aplica a:

| Dónde | Qué |
| --- | --- |
| Sección **Video** (`layout.video`) | cada `<video>` de `media.videos` y su `poster` |
| Sección **Imágenes** (`layout.images`) | cada imagen del slide de `media.images`, también durante el fundido |
| **Fondo de la cartelera** (`settings.background` con `backgroundKind` `image` o `video`) | la imagen o el video de fondo |
| **Logo** que se muestra cuando no hay videos o imágenes | ya debería ser `contain`; revísalo |
| La **vista previa** del editor de diseño (panel del admin) | igual que en el TV, para que el admin vea lo mismo que saldrá |

## 2. Cómo

1. Un componente común, por ejemplo `<FitMedia>`, que usen las tres partes
   (video, slide y fondo):

   ```tsx
   <div className="fit-media">
     {/* relleno: la misma imagen (o el poster del video), borrosa, detrás */}
     <div className="fit-media__fill" style={{ backgroundImage: `url(${fillUrl})` }} />
     {kind === 'video'
       ? <video className="fit-media__item" src={url} poster={posterUrl ?? undefined} … />
       : <img className="fit-media__item" src={url} alt="" />}
   </div>
   ```

   ```css
   .fit-media {
     position: relative;
     width: 100%;
     height: 100%;
     overflow: hidden;
     border-radius: inherit;      /* conserva los bordes redondeados del panel */
     background: #000;
   }
   .fit-media__item {
     position: absolute;
     inset: 0;
     width: 100%;
     height: 100%;
     object-fit: contain;         /* completo, nunca recortado */
     object-position: center;
   }
   .fit-media__fill {             /* tapa las franjas que sobran */
     position: absolute;
     inset: -5%;
     background-size: cover;
     background-position: center;
     filter: blur(24px) brightness(0.6);
   }
   ```

   `fillUrl` es la `url` de la imagen o el `posterUrl` del video. Si el
   video no tiene `posterUrl`, no pintes el relleno: queda el fondo negro.

2. La caja de cada sección tiene que tener **tamaño definido** (la celda de
   la cuadrícula con `min-height: 0` y `min-width: 0`): si no, el medio
   empuja la caja y se sale de la pantalla en vez de encogerse.

3. No uses `width`/`height` fijos en píxeles ni `aspect-ratio` en el medio:
   que mande la sección. `MediaItem.width` y `height` sirven, si quieres,
   para elegir el relleno o para precalcular, pero no hacen falta.

4. Si el tamaño de la sección cambia (llega un `screen.changed` con otro
   `layout`, o gira la pantalla), el medio se reajusta solo con el CSS:
   **no reinicies** el video ni el slide por eso (la regla de comparar ids
   sigue igual).

5. El fondo de la cartelera ocupa toda la pantalla: con `contain` y el
   relleno borroso no queda ninguna franja negra a la vista.

## 3. Lo que no cambia

- El orden, el bucle, el silencio, bajar el volumen al 20 % durante un
  llamado, saltar un video que falla, `slideSeconds` y el fundido.
- La sección Turnos.
- Ninguna ruta ni campo del backend.

## 4. Prueba final (en un TV vinculado, por el túnel)

1. Diseño con la sección Video **alta y angosta** (por ejemplo 3 × 12) y un
   video 16:9: se ve el cuadro completo, con relleno arriba y abajo, nada
   cortado a los lados.
2. Sección Imágenes **ancha y baja** (12 × 3) con una foto vertical: se ve
   entera, con relleno a los lados.
3. Una imagen del mismo formato que la sección: la llena sin franjas.
4. Fondo de la cartelera con una imagen vertical en un TV horizontal: se ve
   completa sobre su relleno borroso.
5. Cambia el diseño desde el panel con el TV encendido: los medios se
   reajustan sin reiniciar el video.
6. La vista previa del editor se ve igual que el TV.
