# SPEC-53 — Cuatro voces para elegir y el audio listo desde la llegada

Estado: implementada (2026-12-23, v3; pedida por el dueño ese día). Alcance: el motor de voz, los
ajustes de la voz y la preparación del audio. Sin columnas nuevas. Frontend: su SPEC-64.

> v2, mismo día: al dueño le gustaron Sofía y Andrés, pero oía «como un ruido» y pidió voces
> limpias, parecidas a tres grabaciones de referencia. Se agregó la limpieza (regla 9), Elena y Mateo
> pasaron a ser mezclas y las voces salieron del código a `voz/voces.json`.
>
> v3, mismo día: aprobó la limpieza. Mateo pasa a ser un narrador natural, como su tercera
> referencia, y la velocidad va de 0,7 a 1,5 (regla 11).

## Problema

- El servidor solo sabía usar Piper, con una voz por género, y el dueño quiere que cada institución
  elija entre dos voces de mujer y dos de hombre, naturales y en español, sin pagar por uso.
- El audio se preparaba solo para los tres primeros de la fila de cada médico. En las ventanillas
  se generaba al llamar, y el televisor esperaba. El dueño: «que se construya la voz ahí en ese
  preciso momento [la llegada] para que cuando llame ya simplemente aparezca el audio».

## Solución

1. **Supertonic 3** en el mismo servidor, sin llaves ni internet. Un solo proceso aparte
   (`voz/motor.mjs`) con el modelo cargado. Se instala con `npm run voz:instalar` y va fuera de las
   dependencias de la API.
2. **`speaker`** en los ajustes de la voz, y `serverVoice.speakers` con las que se pueden elegir.
3. **El audio de cada persona que espera** se prepara cuando algo cambia en las filas.

### Contrato de API

Sin rutas nuevas.

| Ruta | Cambio |
| --- | --- |
| `GET/PUT /settings/voice` | `speaker`: `sofia`, `elena`, `mateo`, `andres` o `null`. Opcional al guardar; otra da 400 |
| `GET/PUT /settings/voice` | `serverVoice.speakers: [{ id, name, gender, description }]`; vacía con Piper o sin motor |
| `POST /settings/voice/preview`, `/test`, `/listen` | Aceptan `speaker` |
| `ticket.called` y `voice.test` | `voice.speaker` si hay una elegida |

### Reglas de negocio

1. La voz elegida manda sobre `gender`, que se guarda igual al de ella: es el que usa el televisor
   si no llega el audio. Sin elegir, la primera de su género (Sofía o Mateo): los negocios que ya
   existen no tienen que hacer nada.
2. Supertonic si está instalado; si no, Piper; si no, 503 y la voz del televisor.
3. Se prepara a todos los que esperan a un médico; a los 4 primeros de una fila que llaman varias
   ventanillas, en hasta 6 de ellas. Primero, los que siguen en cada fila.
4. El texto es el mismo del llamado. Si cambia el consultorio o la frase, el texto cambia y el audio
   viejo no se usa: nunca suena un consultorio equivocado.
5. Orden: llamados, después «Escuchar» de Ajustes, después lo que se prepara. Preparar nunca ocupa
   todos los puestos.
6. Al cambiar los ajustes se descarta lo pendiente y se prepara de nuevo. Al cambiar el día se borra.
7. El motor recibe el texto por el canal del proceso, nunca por argumentos, y no lo registra. No
   recibe las claves de la API. Corre con prioridad baja.
8. Si el motor muere, se enciende con el próximo audio; a los 3 fallos seguidos queda apagado hasta
   reiniciar. Si pasa de 20 s, se mata.
9. Todo audio sale limpio (`voz/limpieza.mjs`): sin retumbe (menos de 70 Hz) ni soplido (más de
   14,5 kHz), con las «s» a no más de -20 dB del resto de la voz y sin ruido entre palabras. Las
   voces salen al mismo volumen y sin silencios sobrantes. MP3 de 96 kbps.
10. Las voces están en `voz/voces.json`. `style` es una voz del motor o una mezcla. Una mal escrita
    no se ofrece, pero no detiene la API.
11. La velocidad va de 0,7 a 1,5 (antes, de 0,6 a 1,6). Probado con las cuatro voces: a 0,6 y 0,5
    repiten palabras, y a 1,6 Sofía se come el final. Lo guardado fuera de eso pasa al límite.

## Sin cambios / fuera de alcance

- La «Simulación» del frontend sigue con la voz del navegador: es de prueba.
- Voces propias o imitadas de una persona: la licencia no lo permite sin su autorización.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `voz/motor.mjs`, `instalar.mjs`, `probar.mjs`, `LICENCIAS.md` | Nuevos. El motor, su instalador y su prueba |
| `src/voice/engine/voice-engine.ts` | Nuevo. Cola y caché, separadas de Piper; caché de 64 MB |
| `src/voice/engine/supertonic-engine.ts` | Nuevo. Enciende, vigila y habla con el motor |
| `src/voice/engine/piper-engine.ts` | Solo Piper, como respaldo |
| `src/voice/voice-audio.service.ts`, `src/board/board.service.ts` | Preparar a todos los que esperan |
| `voz/voces.json`, `src/settings/helpers/speakers.ts` | Nuevos. Las voces y su lectura |
| `voz/limpieza.mjs` | Nuevo. Limpieza del audio |

## Criterios de aceptación

1. En Ajustes salen cuatro voces y cada una se oye al tocarla.
2. Al llamar a alguien que ya esperaba, el audio está listo, en consultorio, ventanilla y admisiones.
3. Sin el motor, todo sigue como antes.
4. Compilación, pruebas y revisión sin errores.

## Progreso

- [x] Motor, instalador y prueba (Windows y Ubuntu 24.04)
- [x] Voces en ajustes, eventos y `serverVoice`
- [x] Preparar el audio en todas las filas
- [x] Verificación en vivo contra la base local
- [x] v2: limpieza, mezclas y `voz/voces.json`
- [x] El dueño aprobó la limpieza
- [ ] Que el dueño oiga al Mateo nuevo
- [ ] Medir en la VPS y oír un llamado en un televisor vinculado

## Resultado

En vivo, en el equipo del dueño (2026-12-23), lo que tarda el audio después de llamar:

| Caso | Espera |
| --- | --- |
| Consultorio, paciente que ya había llegado | 12 y 13 ms |
| Ventanilla de laboratorio | 13 ms |
| Ventanilla de admisiones | 21 ms |
| Llamado en el mismo instante de la llegada (el peor caso) | 893 ms |
| «Escuchar» en Ajustes, cada voz | 746 a 849 ms |

Limpieza (v2). El ruido de Sofía eran sus «s»: entre 6 y 10 kHz tenía 18 dB más que la referencia de
mujer. Más pasos del modelo no lo cambian; el filtro las baja unos 15 dB y cuesta unos 4 ms por
segundo de audio. Mateo (`M3`) sonaba ronco: desde la v3 es `M4*0.3+M5*0.5+M1*0.2`, con un tono medio de 113 Hz (la referencia de narrador, 117).

El motor ocupa unos 540 MB. Un reconocedor de voz local entendió las frases de prueba en las cuatro
voces; si suenan bien lo juzga el dueño. En Ubuntu 24.04 se instaló de cero en 13 s y, con un solo
núcleo, cada audio tardó cerca de 1,6 s.
