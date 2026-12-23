# Prompt para el Claude del frontend: la cartelera liviana en `/tv` (SPEC-51 del backend)

> El dueño entrega este archivo. El backend tiene que estar en la versión con SPEC-51:
> compruébalo con `GET /api/tv` (200, HTML).

Trabaja en este repositorio (frontend de Turnetix). Escribe tu spec con lo de abajo,
márcala con el dueño y luego implementa.

## Qué hay de nuevo

La cartelera de `/tv` pide un navegador equivalente a Chrome 111. Los televisores que no
son de los últimos modelos traen uno más viejo y la pantalla sale en blanco. El backend
ahora sirve una **cartelera liviana** hecha para ellos, en `/api/tv`: se vincula con el
mismo código, usa las mismas rutas (`/api/screens/*`), suena, y se ve igual en lo
importante. Pasa por `proxy.ts` sin cambios, con la misma cookie `turnos_televisor`.

**Es la segunda opción.** La primera sigue siendo un TV Box con Google TV y la app
Turnetix TV, que se queda con la cartelera de siempre.

Lo que falta: que la gente escriba solo `DOMINIO/tv` y cada televisor reciba la suya. El
dominio será `turnetix.com`, pero puede haber otro mientras se prueba: **no lo escribas en
el código**; todas las direcciones son relativas.

## Qué hacer

**1. `lib/televisor/version-liviana.ts`** (nuevo):

```ts
/** Navegadores de televisor: aunque sean nuevos, ahí va la cartelera liviana. */
const DE_TELEVISOR = /SMART-?TV|Tizen.*TV|Web0S|webOS|NetCast|VIDAA|Hisense|HbbTV|Vewd|Opera TV|OMI\/|DTV|Viera|NETTV/i

/** Lo mínimo que pide la cartelera completa (Tailwind 4). */
const CHROME_MINIMO = 111

/** `pedido`: `?version=liviana` o `?version=completa`, para probar o forzar una. */
export function necesitaLaLiviana(agente: string, pedido?: string | null): boolean {
  if (pedido === 'completa') return false
  if (pedido === 'liviana') return true
  if (/TurnosTV\//.test(agente)) return false // la app Turnetix TV
  if (DE_TELEVISOR.test(agente)) return true
  const chrome = /Chrom(?:e|ium)\/(\d+)/.exec(agente)
  if (chrome) return Number(chrome[1]) < CHROME_MINIMO
  const safari = /Version\/(\d+)(?:\.(\d+))?.*Safari/.exec(agente)
  if (safari) return Number(safari[1]) + Number(safari[2] ?? 0) / 100 < 16.04
  const firefox = /Firefox\/(\d+)/.exec(agente)
  return firefox ? Number(firefox[1]) < 128 : true
}
```

**2. `proxy.ts`:** agrega `'/tv'` al `matcher` y, al comienzo de `proxy()`:

```ts
if (pathname === '/tv') return abrirLaCartelera(request)
```

```ts
/** Un navegador de televisor (o viejo) recibe la cartelera liviana del Backend, sin cambiar la direccion. */
function abrirLaCartelera(request: NextRequest) {
  const agente = request.headers.get('user-agent') ?? ''
  if (!necesitaLaLiviana(agente, request.nextUrl.searchParams.get('version'))) return NextResponse.next()
  return NextResponse.rewrite(rutaEnElBackend('/api/tv', ''), { request: { headers: cabecerasHaciaElBackend(request) } })
}
```

Es un `rewrite`, no una redirección: la dirección sigue siendo `/tv`, que es la que el
televisor guarda como favorito o página de inicio.

**3. La política de contenido (CSP)** de hoy ya le sirve. No la endurezcas para `/tv` ni
`/api/tv` sin probar: la página carga `/api/tv/app.js` y `/api/tv/app.css`, imágenes y
videos de la galería, y audio desde `blob:`.

**4. En el panel** (Televisores → Vincular televisor), que la ayuda diga las dos formas:
primero «TV Box con Google TV y la app Turnetix TV»; después «En el navegador del
televisor, abra `<dominio actual>/tv` y pulse OK para activar el sonido». El dominio, de
`window.location.host`.

## Pruebas de `necesitaLaLiviana`

| Navegador | Cadena (lo que importa) | Liviana |
| --- | --- | --- |
| Samsung 2016 | `(SMART-TV; Linux; Tizen 2.4.0) … TV Safari/538.1` | sí |
| Samsung 2025 | `(SMART-TV; LINUX; Tizen 9.0) … 120.0.6099.5/9.0 TV Safari/537.36` | sí |
| LG 2016 | `(Web0S; Linux/SmartTV) … Chrome/38.0.2125.122 Safari/537.36` | sí |
| LG 2025 | `(Web0S; Linux/SmartTV) … Chrome/120.0.6099.270 Safari/537.36` | sí |
| LG viejo | `… LG NetCast.TV-2013` | sí |
| La app | `… Chrome/113.0.5672.136 Safari/537.36 TurnosTV/1.3.9` | **no** |
| Chrome de hoy en un PC | `(Windows NT 10.0; Win64; x64) … Chrome/144.0.0.0` | no |
| Chrome de Windows 7 | `(Windows NT 6.1…) … Chrome/109.0.0.0` | sí |
| iPhone | `… Version/18.0 Mobile/15E148 Safari/604.1` | no |
| Samsung con `?version=completa` | | no |
| Chrome de hoy con `?version=liviana` | | sí |

## Comprobar

- Pruebas, lint y build.
- En Chrome, `/tv` sigue igual, y `/tv?version=liviana` muestra «Vincule este televisor»
  con el código. Vincúlalo en el panel, pulsa Enter («OK» del control) para activar el
  sonido y haz un llamado: aparece y suena.
- Recarga: sigue vinculada. Quita el aparato en el panel: vuelve al código.
- Con la app Turnetix TV: sigue abriendo la cartelera completa.
- **En un televisor real** (Samsung o LG), `DOMINIO/tv`. Es lo único que no se ha podido
  probar.
