# Televisores: cómo dejar la cartelera fija en la sala

La cartelera se abre en `https://DOMINIO/tv` (el definitivo será `turnetix.com/tv`; mientras
se prueba, el dominio que haya puesto). Todas las formas se vinculan igual: el televisor
muestra un código y se escribe en el panel, en **Ajustes → Sala de espera → Televisores →
Vincular televisor**. El código se pide una sola vez.

| Opción | Cuándo | Se abre sola al encender | Suena sola |
| --- | --- | --- | --- |
| **1. TV Box con Google TV y la app Turnetix TV** | **La recomendada, para cualquier televisor con HDMI** | Sí | Sí |
| 2. El navegador del televisor (cartelera liviana) | El televisor tiene navegador y no hay TV Box | No: se entra por un acceso directo | Al pulsar OK una vez, cada vez que se abre |
| 3. Un computador por HDMI con Chrome fijo | Ya hay un computador en la sala | Sí | Sí |

**Qué TV Box comprar:** uno que diga **Google TV** en la caja, de marca conocida y en una
tienda formal. Los genéricos «Android» muy baratos han venido con virus de fábrica, y en
2026 también se encontró en cajas certificadas de Videostrong y MECOOL: evítelas. En la
tienda de Google del aparato, Perfil → Configuración → Acerca de debe decir que está
certificado. Un televisor que ya trae Google TV o Android TV no necesita caja.

## 1. La app Turnetix TV

1. Instale el APK (con la app Downloader, desde `https://DOMINIO/descargas/turnos-tv.apk`).
2. Ábrala. A la pregunta «¿Abrir Turnetix TV sola al encender el televisor?», pulse
   **Permitir** y active «Turnetix TV» en «Mostrar sobre otras aplicaciones». Sin eso,
   desde Android 10 el televisor se queda en su menú tras un apagón.
3. Vincule el código.

Para salir a propósito: ATRÁS dos veces. Con otro botón, la cartelera vuelve al apagar y
encender el televisor.

**Publicar una versión nueva:** compilar en GitHub (Actions → «APK Turnos TV») con el
dominio real y la firma de siempre, subir el archivo y poner en el `.env` **de este
backend** `SCREEN_APK_VERSION_CODE`, `SCREEN_APK_VERSION` y `SCREEN_APK_URL`; reiniciar.
Cada televisor lo ofrece al abrirse. Con otra firma Android no deja actualizar: hay que
desinstalar y volver a vincular.

## 2. El navegador del televisor (cartelera liviana)

Una versión pequeña de la cartelera, hecha para navegadores viejos: turnos en vivo, voz,
video, imágenes y el diseño que se eligió en el panel.

1. En el navegador del televisor abra `DOMINIO/tv`. Mientras el frontend no tenga el
   cambio de `docs/prompts/SPEC-51-frontend.md`, abra `DOMINIO/api/tv`.
2. Escriba en el panel el código que aparece.
3. Pulse **OK** en el control: activa el sonido y, si el televisor lo permite, la pantalla
   completa. Los navegadores no dejan sonar una página que nadie ha tocado, así que hay
   que pulsarlo **cada vez que se abre**. El aviso amarillo se queda hasta entonces.

**Para entrar rápido** (los nombres cambian según el modelo):

| Televisor | Acceso directo |
| --- | --- |
| LG (webOS) | En el navegador, menú → «Agregar a Inicio»: queda como una app más. O la página de inicio del navegador, en su configuración |
| Samsung (Tizen) | En el navegador, configuración → página de inicio → `DOMINIO/tv`. Con «Ejecutar automáticamente la última aplicación» (Ajustes → General → Funciones inteligentes) el televisor puede volver al navegador al encender |
| Hisense, Sony y otros | Favorito o página de inicio de su navegador |
| Roku | No tiene navegador: opción 1 |

**Lo que no puede hacer:**

- Abrirse sola al encender, salvo lo de Samsung. Tras un apagón alguien entra y pulsa OK.
- Quitar el protector de pantalla del televisor. En LG sale al rato de no tocar el control.
- Abrir en televisores muy viejos que ya no aceptan las páginas seguras de hoy. LG lo
  asegura desde los de 2020, y en los de 2017 a 2019 si están actualizados.

Por eso es la segunda opción.

## 3. Un computador con Google Chrome fijo

Sirve cualquier computador con Windows 10 o más nuevo y Google Chrome (Windows 7 y 8 no:
su último Chrome es muy viejo para la cartelera).

1. Conecte el computador al televisor por HDMI y copie `scripts/televisor/pantalla-fija.cmd`.
2. Doble clic. Escriba el dominio del sistema (por ejemplo, `turnos.midominio.com`).
3. Se abre la cartelera a pantalla completa: vincule el código que aparece.

Desde ahí se abre sola cada vez que se inicia sesión en Windows, suena sin tocar nada y
el computador no se duerme (con corriente).

- **Salir:** Alt + F4. **Volver a abrirla:** el acceso «Turnetix TV» del escritorio.
- **Quitarla:** en una consola, `pantalla-fija.cmd quitar`. Deja la energía como estaba.
- **Para que vuelva tras un apagón:** que Windows inicie sesión sin pedir contraseña y,
  en la BIOS, «encender al volver la corriente» (*Restore on AC power loss*).
- **No basta con abrir Chrome y pulsar F11:** así la voz de los llamados no suena hasta
  que alguien toque la pantalla, y al reiniciar hay que abrirlo a mano.

## 4. Ajustes del televisor (en todos los casos)

- **Apagado automático en «Nunca»** (Sistema → Energía). Muchos televisores se apagan a
  las horas sin tocar el control, y ninguna app ni página puede evitarlo.
- **Fecha y hora automáticas.** Con la fecha mal, ninguna página segura abre.

## Si algo falla

| Se ve | Es |
| --- | --- |
| «Sin conexión… Reconectando» | Internet o el servidor. Vuelve sola |
| «La fecha de este televisor está mal» | Ponerla en automática. Vuelve sola |
| Pide el código otra vez | Se quitó el aparato en el panel, o se borraron los datos de la app o de Chrome |
| Se ve pero no suena | Falta pulsar OK (aviso amarillo), el volumen del televisor, o la voz apagada para ese aparato en el panel |
| En el navegador del televisor sale en blanco | Abra `DOMINIO/tv?version=liviana` o `DOMINIO/api/tv` |
| La app no se abre al encender | Falta el permiso «Mostrar sobre otras aplicaciones» (paso 2) |
