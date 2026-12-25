# Voz del servidor: cómo funciona e instalarla en la VPS (SPEC-53)

El servidor convierte en audio el texto de cada llamado («María López, consultorio número 3») con
**Supertonic 3**. Es como Piper: **se descarga una vez y ya**. No tiene llave, cuenta, mensualidad
ni límite de uso, y después de instalarlo no usa internet: el nombre del paciente no sale del
servidor. Trae cuatro voces: Sofía, Elena, Mateo y Andrés.

Si no se instala, todo sigue funcionando: se usa Piper si está configurado y, si no, cada televisor
dice el llamado con su propia voz.

## Cómo funciona

```
llega el paciente ─► la API arma el texto ─► motor de voz ─► audio guardado en memoria
                                                                   │
lo llaman ─────────► el televisor pide el audio ◄──────────────────┘  ya estaba listo
```

- Al arrancar la API se enciende **un** proceso aparte (`voz/motor.mjs`) con el modelo cargado.
- El audio se prepara cuando la persona entra a la fila (llegada de una cita, admisión, envío al
  consultorio o turno de ventanilla) y otra vez si cambia de médico, de consultorio o de voz.
- Si llaman antes de que esté listo, ese audio pasa de primero.
- Al cambiar el día se borra todo. Nada se guarda en disco.

## Qué necesita el servidor

| | |
| --- | --- |
| Sistema | Linux de 64 bits (probado en Ubuntu 24.04) o Windows |
| Node | El mismo de la API (18 o más) |
| Memoria | Unos 550 MB para el motor, además de lo que usa la API |
| Disco | 600 MB |
| Procesador | Sin tarjeta gráfica. Con 2 núcleos, cerca de 1 s por audio; con 1, cerca de 1,6 s |

Son medidas de un equipo de escritorio; una VPS puede tardar más. El paso 2 dice cuánto tarda la suya.

## Instalarla en la VPS

Desde la carpeta de la API, ya actualizada y con el mismo usuario que la corre:

1. Instalar el motor (descarga unos 400 MB y comprueba cada archivo):

   ```bash
   npm run voz:instalar
   ```

2. Probarlo. Dice cuánto tarda cada voz y deja los audios en `voz/pruebas`:

   ```bash
   npm run voz:probar
   ```

3. Instalar ffmpeg, para que cada audio pese unos 35 KB y no 250:

   ```bash
   sudo apt-get install -y ffmpeg
   ```

4. Reiniciar la API. En su registro debe salir:

   ```
   Voz del servidor lista (Supertonic, 4 voces, audio mp3).
   ```

5. En Turnetix: Ajustes → Sala de espera → Sonido y voz → Voz. Elegir una, oírla, guardar y pulsar
   «Probar en los televisores».

No hay que tocar el `.env`. La carpeta `voz/` tiene que quedar al lado de `dist/`. Se instala una
vez por servidor y sirve para todos los negocios; al actualizar la API no se repite, salvo que se
borre la carpeta.

### Opcional (`.env`)

| Variable | Para qué |
| --- | --- |
| `VOICE_ENGINE_DIR` | Tener el motor fuera de la API: `npm run voz:instalar -- /opt/turnetix-voz` y aquí esa ruta |
| `VOICE_THREADS` | Núcleos que usa (vacío = 2, o 1 si el servidor tiene 1 o 2) |
| `VOICE_FORMAT` | `mp3` (de fábrica) u `opus` |
| `FFMPEG_BIN` | Dónde está ffmpeg si no está en el sistema |

## Agregar o cambiar voces

Las voces están en `voz/voces.json`. El motor trae diez (`F1` a `F5` de mujer, `M1` a `M5` de
hombre) y se pueden mezclar: `F1*0.5+F2*0.5` es mitad y mitad.

1. Oír cómo queda, sin cambiar nada. El audio sale en `voz/pruebas`:

   ```bash
   npm run voz:probar -- --voz "F1*0.5+F5*0.5"
   ```

2. Si gusta, agregarla en `voz/voces.json`, con una coma después de la anterior:

   ```json
   {
     "id": "lucia",
     "name": "Lucía",
     "gender": "female",
     "description": "Cálida y amable",
     "style": "F1*0.5+F5*0.5"
   }
   ```

3. Reiniciar la API. La voz sale sola en Ajustes → Sonido y voz → Voz.

- El `id` va en minúsculas, sin espacios ni tildes, y no se cambia después: es el que queda guardado.
- Si se borra una voz que un negocio usaba, pasa a la primera de su mismo género en la lista.
- Una voz mal escrita no se ofrece, y el registro de la API lo avisa.

**Voces de una persona real.** El motor no las crea a partir de una grabación. Las hacía el
«Voice Builder» del fabricante, que cerró el 31 de agosto de 2026. Tampoco se copian voces de otro
servicio, como ElevenLabs: hace falta el permiso de su dueño.

**Guardar una copia del motor.** Como el fabricante dejó de ofrecer servicios, conviene guardar
`voz/modelo` (400 MB) en un lugar propio. Si la descarga deja de existir, se copia esa carpeta en el
servidor nuevo y `npm run voz:instalar` la usa sin bajarla otra vez.

## Si algo falla

| Se ve | Qué hacer |
| --- | --- |
| «Voz del servidor apagada» | Falta el paso 1, o `voz/` no está al lado de `dist/` |
| «audio wav» en vez de mp3 | Falta ffmpeg (paso 3) |
| «El motor de voz falló varias veces seguidas» | Casi siempre es falta de memoria. Correr `npm run voz:probar` para ver el error y reiniciar la API |
| «llegó distinto del original» al instalar | La descarga se dañó: repetir el paso 1 |

## Licencias

En `voz/LICENCIAS.md`. Permite el uso comercial sin pagos. Pide decir que la voz es generada por
computador (Ajustes ya lo dice) y que quien use el producto cumpla lo mismo: conviene ponerlo en
los términos de uso de cada institución.

## Respaldo: Piper (SPEC-23)

Solo se usa si Supertonic no está instalado, con una voz por género. Motor `2023.11.14-2`
(`rhasspy/piper`) y modelo `es_MX-ald-medium` **de la etiqueta `v1.0.0`** (el de `main` no lo lee
esa versión), con `PIPER_BIN`, `PIPER_MODEL` y, si se quiere, `PIPER_MODEL_FEMALE` y
`PIPER_MODEL_MALE`. Huellas sha256: motor
`a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992`, modelo
`019b3803293c93e34a206dd2e53a3889209a514e786fd7144f7b70196c579b63`.
