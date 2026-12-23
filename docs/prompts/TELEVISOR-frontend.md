# Prompt para el Claude del frontend: app del televisor y cartelera fija

> El dueño entrega tres archivos: este, `apk-turnetix-tv.patch` y `televisor.webmanifest`.
> No depende de cambios del backend: las rutas que usa ya existen.

Trabaja en este repositorio (frontend de Turnetix). `android-pantalla/` solo se toca con
su propia spec: escríbela con lo de abajo, márcala con el dueño y luego implementa.

## 1. App Android (`android-pantalla/`): aplicar el parche

Desde la raíz, con el árbol limpio: `git apply apk-turnetix-tv.patch` (hecho sobre
`d99addc`; toca 13 archivos, solo de `android-pantalla/app/src/main`). Ya está probado en
un televisor virtual con Android 14. Corrige:

| Qué pasaba | Ahora |
| --- | --- |
| Al encender, Android 10+ bloqueaba la apertura: la sala quedaba en el menú | Pide una vez el permiso «Mostrar sobre otras aplicaciones» (`ArranqueSolo.kt`) y se abre sola |
| Si el televisor se iba al menú al apagarlo con el control, amanecía en el menú | Vuelve al frente (`vigilarElApagado`). Con ATRÁS dos veces no vuelve |
| Recién instalada y con la fecha mal: pantalla negra para siempre | Dice que la fecha está mal, reintenta y se recupera. El certificado nunca se salta |
| Cargaba `/tv` dos veces al arrancar; la primera, cancelada, contaba como «cargada» | Una sola carga |
| Preguntaba la versión en `/api/pantallas/version` (404): nunca avisaba de una nueva | `/api/screens/app-version`; sigue sola tras dar el permiso y se reabre al actualizar |
| La cuenta de reintento usaba la hora del reloj | Usa el tiempo desde el encendido |
| Las ventanas podían tapar la cartelera todo el día y con el control no se veía el botón elegido | Se quitan al minuto; el botón elegido va relleno |
| Ícono, banner y nombre del hospital San Rafael | Marca Turnetix, «Turnetix TV» |

Después del parche:

- **`deploy/publicar-apk.sh`** anota `TURNOS_APK_*` en el entorno de este frontend, pero
  quien responde la versión es el **backend**, con `SCREEN_APK_VERSION_CODE`,
  `SCREEN_APK_VERSION` y `SCREEN_APK_URL`. Que las escriba en el `.env` del backend y
  reinicie el backend (ruta y servicio, como parámetros; pregúntalos al dueño).
- **`.github/workflows/apk-turnos-tv.yml`**: quita el valor de fábrica
  `https://turnossanrafael.com`; que el dominio se escriba siempre. El nombre por defecto
  `1.2.N` pasa a `1.3.N`. **No cambies `applicationId` ni la firma:** los televisores
  instalados no podrían actualizarse.
- **`docs/app-televisor.md`** está viejo (PIN de 3 dígitos, `/api/pantallas/*`,
  `/pantalla`, `docs/despliegue.md`): reescríbelo con el código de 6 dígitos y el permiso.

## 2. Cartelera web (`/tv`): para los televisores sin la app

1. **Manifiesto propio.** Hoy, «Instalar página como app» desde `/tv` instala el panel y
   abre el inicio de sesión (`start_url: /auth/redirect`). Copia `televisor.webmanifest` a
   `public/` y en `app/tv/page.tsx` agrega `manifest: '/televisor.webmanifest'` a
   `metadata`. Comprobado en Chrome: instalable, abre `/tv` a pantalla completa. Verifica
   que en el HTML de `/tv` quede un solo `<link rel="manifest">`.
2. **Que no se apague la pantalla.** `navigator.wakeLock.request('screen')` al montar, y
   otra vez en cada `visibilitychange` a visible (el navegador lo suelta al ocultarse). Si
   no existe o falla, seguir sin decir nada. En la app no estorba.
3. **Cursor.** Oculto en `/tv` tras 3 s sin mover el ratón.
4. **Cookie `turnos_televisor`.** Dura 400 días y no se renueva: a los 13 meses el
   televisor pide código otra vez. Vuelve a ponerla (mismo valor y atributos, 400 días)
   cuando `/api/screens/board` responda bien, como mucho una vez al día.

## Comprobar

- Pruebas, lint y build. `gradle assembleRelease` en `android-pantalla/` o el workflow.
- En Chrome, `/tv` → ⋮ → Instalar: abre la cartelera, no el inicio de sesión; `/login`
  sigue instalando el panel.
- En DevTools → Application → Cookies, la fecha de `turnos_televisor` se corre.
- En un televisor real: permitir el arranque, desenchufar y enchufar (se abre sola), y
  apagar y encender con el control.
