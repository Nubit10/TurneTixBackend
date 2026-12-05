# SPEC-NN — Título corto en lenguaje de negocio

Estado: borrador (AAAA-MM-DD, v1). Alcance: qué módulos/rutas toca y cuáles no.

> Historial de versiones (solo si cambió): v1 se descartó porque…

## Problema

Qué pasa hoy o qué falta, en lenguaje del usuario. Por qué importa.

## Solución

Qué se va a construir. Diagramas de flujo en bloque de código si ayudan:

```
Cliente → POST /api/x → XService.create → BD
```

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |

### Contrato de API

| Verbo | Ruta | Rol | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |

### Reglas de negocio

1. …

> Decisión pendiente: … (no se implementa lo que dependa de esto)

## Sin cambios / fuera de alcance

- …

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/x/x.service.ts` | Nuevo. … |

## Criterios de aceptación

1. Caso feliz: …
2. Errores: …
3. `npm run build` y `npm run lint` sin errores.

## Progreso

> Se marca cada paso al terminarlo, no al final. Es lo que permite retomar
> la sesión.

- [ ] Paso 1
- [ ] Paso 2
- [ ] Verificación contra la base

## Resultado

Se llena al pasar a `implementada` / `verificada`: qué se probó, con qué
datos, y cualquier desviación respecto a la spec.
