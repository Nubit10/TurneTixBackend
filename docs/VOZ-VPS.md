# Voz del servidor en la VPS (SPEC-23)

El servidor genera el audio del llamado con **Piper** (voz neuronal, sin
internet). Sin Piper todo sigue funcionando: las rutas de audio responden 503
y cada televisor dice el llamado con su propia voz.

## 1. Piper (motor)

Versión **`2023.11.14-2`** (repositorio `rhasspy/piper`, archivado). No
cambiar a `OHF-Voice/piper1-gpl` (otra interfaz) sin revisar
`src/voice/engine/piper-engine.ts`.

```bash
sudo mkdir -p /opt/piper/2023.11.14-2 /opt/piper/voces
cd /opt/piper/2023.11.14-2
sudo curl -fL --proto '=https' -o piper.tar.gz \
  https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz
echo "a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992  piper.tar.gz" | sha256sum -c -
sudo tar -xzf piper.tar.gz
```

El sha256 del motor es el que calculó el monolito sobre la descarga oficial
(GitHub no lo publica). Si no coincide, **no instalar**.

## 2. El modelo de voz

`es_MX-ald-medium`, **de la etiqueta `v1.0.0`**. En `main` lo reentrenaron
(2026-11-17) con fonemas que Piper `2023.11.14-2` no lee ("is not a single
codepoint"): no usar el de `main`.

```bash
cd /opt/piper/voces
B=https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_MX/ald/medium
sudo curl -fL --proto '=https' -o es_MX-ald-medium.onnx      $B/es_MX-ald-medium.onnx
sudo curl -fL --proto '=https' -o es_MX-ald-medium.onnx.json $B/es_MX-ald-medium.onnx.json
echo "019b3803293c93e34a206dd2e53a3889209a514e786fd7144f7b70196c579b63  es_MX-ald-medium.onnx" | sha256sum -c -
```

El sha256 del `.onnx` es el oid LFS que publica Hugging Face para `v1.0.0`.
El `.onnx.json` solo se usa para leer `audio.sample_rate` (22050).

Probar a mano:

```bash
echo "María López, consultorio número 3." | \
  /opt/piper/2023.11.14-2/piper/piper --model /opt/piper/voces/es_MX-ald-medium.onnx \
  --output_raw --length_scale 1 > /tmp/prueba.raw && ls -l /tmp/prueba.raw
```

## 3. Variables (`.env` de la API)

```
PIPER_BIN=/opt/piper/2023.11.14-2/piper/piper
PIPER_MODEL=/opt/piper/voces/es_MX-ald-medium.onnx
# Opcionales: un modelo por voz; el que falte usa PIPER_MODEL.
PIPER_MODEL_FEMALE=
PIPER_MODEL_MALE=
VOICE_FORMAT=mp3
FFMPEG_BIN=ffmpeg
```

El usuario que corre la API tiene que poder ejecutar `PIPER_BIN` y leer los
modelos. Reiniciar la API. En el log debe salir
`Voz del servidor lista (Piper, audio mp3)` (o `wav` sin ffmpeg).

## 4. Opcional: audio liviano con ffmpeg

`apt-get install -y ffmpeg` y reiniciar la API. Con ffmpeg sale MP3 de
48 kbps (≈18 KB por llamado en vez de ≈130 KB en WAV). Opus solo con
`VOICE_FORMAT=opus` y un ffmpeg con libopus. Si ffmpeg falla, sale WAV.

## 5. Probar

Ajustes → Voz del llamado: debe decir que la voz del servidor está
disponible; "Escuchar" suena; "Probar en los TV" suena en los televisores.

## Licencias

| Componente | Licencia |
| --- | --- |
| Piper 2023.11.14-2 | MIT (trae espeak-ng, GPL-3.0, usado como programa aparte) |
| Modelo `es_MX-ald-medium` | MIT (`rhasspy/piper-voices`) |
| Dataset de la voz | Unlicense (dominio público) |

## En esta máquina (desarrollo, Windows)

Piper para Windows y el modelo `v1.0.0` están en `D:\MVPs\DigiTurno\piper\`
(fuera del repo); el `.env` local apunta ahí. Sin ffmpeg: audio WAV.
`D:\MVPs\DigiTurno\piper\dl\` guarda la descarga del modelo nuevo de `main`,
que no sirve: se puede borrar.
