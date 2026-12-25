# SPEC-51 — Cartelera liviana: la pantalla de turnos en el navegador de cualquier televisor

Estado: verificada (2026-12-23, v2: el orden y el tamaño de las tarjetas cambiaron con la SPEC-52; aprobada por el dueño ese día, por escrito). Alcance:
`GET /api/tv` y sus dos archivos, y `utcOffset` en la foto de la cartelera. No toca la
cartelera actual (`/tv` del frontend) ni la app Android.

## Problema

La cartelera del frontend pide un navegador equivalente a Chrome 111 o más nuevo. Los
Samsung y LG lo traen desde los modelos 2025: en uno anterior la pantalla puede salir en
blanco. La primera opción del dueño es un TV Box con Google TV y la app; falta un
respaldo para el televisor que solo tiene su propio navegador.

## Solución

Una página pequeña que sirve este backend, escrita para navegadores viejos (JavaScript
ES5, sin librerías, sin rejillas ni variables de CSS):

```
Televisor → /tv (frontend: navegador de TV o viejo) ─┐
Televisor → /api/tv ─────────────────────────────────┴→ página liviana
  página → POST /api/screens/pairing → código → el panel lo vincula (igual que hoy)
  página → /api/screens/board, /stream, /voice/:id, /brand (las mismas rutas del TV)
```

Todas las direcciones son relativas: funciona en `turnetix.com` y en cualquier dominio
de prueba sin tocar nada.

### Contrato de API

| Verbo | Ruta | Rol | Respuesta |
| --- | --- | --- | --- |
| GET | `/api/tv` | pública | HTML, `Cache-Control: no-cache` |
| GET | `/api/tv/app.js`, `/api/tv/app.css` | pública | El programa y el estilo |
| GET | `/api/screens/board` | televisor | Igual, más `utcOffset`: minutos de la hora del negocio respecto a UTC (Colombia, `-300`) |

### Reglas de negocio

1. **Se vincula igual** (SPEC-37): código de 6 dígitos, que se renueva solo al vencer.
   Detrás del frontend el token queda en su cookie `HttpOnly`; si se abre directo en el
   backend (pruebas), en el almacenamiento del navegador.
2. Muestra **lo mismo que la cartelera**: secciones del diseño del televisor (Turnos,
   Video, Imágenes, encabezado o no), consultorio, nombre y las columnas activas. Solo
   los turnos llamados, del consultorio 1 en adelante (SPEC-52); el último, resaltado. Sin
   contenido para Video o Imágenes, el logo y el nombre del negocio.
3. **Voz:** el audio del servidor (SPEC-23), después de la campana si está encendida.
   Cada llamado se dice una vez; repetir vuelve a sonar. Al abrir o reconectar no se
   dicen los viejos (más de 25 s, hora del servidor). Sin audio del servidor, la
   campana, si «Sonido de aviso» está encendido.
4. **Activar el sonido:** si el navegador lo bloquea, un aviso grande dice «Pulse OK en
   el control para activar el sonido». OK (o un toque) lo activa, suena la campana y se
   pide pantalla completa. Mientras tanto la cartelera se ve completa. En una pantalla
   de pura publicidad sin sonido el aviso no sale: taparía el anuncio para nada.
5. La voz suena con Web Audio y, si no existe, con un `<audio>`: en ese caso el video se
   pausa mientras habla, porque algunos televisores solo manejan un sonido a la vez.
6. Los llamados llegan por el canal en vivo leído por partes; si el navegador no lo
   entrega, se pide la foto cada 4 s. Con el canal vivo, cada 20 s de respaldo.
7. Sin conexión se queda la última cartelera con «Sin conexión», y vuelve sola.
8. La hora es la del negocio, no la del televisor (que puede tener mal la zona).

## Fuera de alcance

- Que el navegador se abra solo al encender: depende de cada marca.
- El salvapantallas del televisor: en LG aparece tras un rato sin tocar el control y una
  página web no lo puede quitar.
- QR en la pantalla de vincular; el código basta.
- Mandar `/tv` a la liviana en los navegadores de TV: lo hace el frontend (prompt).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/tv-lite/tv-lite.{module,controller}.ts` | Nuevo. Sirve la página |
| `src/tv-lite/page/{index.html,app.js,app.css}` | Nuevo. La cartelera liviana |
| `src/tv-lite/tv-lite.spec.ts` | Nuevo. Que siga siendo ES5 y sus reglas puras |
| `src/board/board.service.ts` | `utcOffset` |
| `nest-cli.json` | Copia la página a `dist` |

## Criterios de aceptación

1. Vincular con el código del panel, ver la cartelera, y un llamado aparece y suena.
2. Funciona en un motor de 2013 (Internet Explorer 11) y en Chrome sin `fetch`,
   promesas, Web Audio ni almacenamiento.
3. El sonido bloqueado muestra el aviso y OK lo activa.
4. Canal en vivo cortado o sin entregar: el llamado llega por la foto. Servidor caído:
   aviso y vuelve sola. Quitado en el panel: vuelve al código.
5. Con el frontend delante (cookie) y directo en el backend.
6. Diseños: con y sin encabezado, solo publicidad, video + imágenes, 1 a 16 turnos.
7. `npm run build`, `npm run lint` y pruebas sin errores.

## Progreso

- [x] Página, estilo y programa
- [x] Controlador, `utcOffset` y pruebas unitarias
- [x] Verificación en vivo (copia de la base) y en motores viejos
- [x] Prompt del frontend (`docs/prompts/SPEC-51-frontend.md`) y guía (`docs/TELEVISORES.md`)

## Resultado

Verificada en vivo el 2026-12-23 en una copia de la base (ya borrada), con llamados reales
y el audio de Piper; 18 pruebas nuevas (493 en total), build y lint sin errores.

| Prueba | Resultado |
| --- | --- |
| Vincular con el código del panel, tres llamados | Aparecen en vivo y cada voz suena una vez |
| Motor de Internet Explorer 11 (2013) | Vincula, recuerda la llave, muestra los llamados en vivo; 0 errores; las mismas medidas que en Chrome (1 píxel). Ahí no se oyó la voz (se probó en silencio) |
| Chrome sin `fetch`, Web Audio, almacenamiento, `Intl` ni pantalla completa | Vincula, llama y suena por `<audio>`: el video se pausa mientras habla y sigue |
| Sonido bloqueado | Aviso; OK lo activa |
| Canal que no entrega nada | El llamado sale por la foto y suena |
| Servidor caído y de vuelta | Avisa a los 6 s sin borrar las tarjetas; vuelve en unos 4 s, y el canal en 10 s |
| Quitar el aparato en el panel | Vuelve al código en 1,4 s |
| Publicidad sin encabezado; 16 turnos con video e imágenes | Bien; 12 por página |
| Detrás del frontend | La llave queda en su cookie `HttpOnly`, fuera del alcance de la página; llama y suena |

**Sin probar:** un televisor real, de ninguna marca.
