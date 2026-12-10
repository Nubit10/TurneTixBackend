# Prompt para el frontend — SPEC-24: logo del negocio

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

El logo ya está en el backend nuevo. **Borra toda llamada a `/api/marca`**
(es del monolito y da 404). Cada negocio tiene su propio logo, guardado en
Cloudinary; si no ha subido ninguno, muestra el **logo de fábrica de
DigiTurno** (el que ya tienes en `public/`). Nunca una imagen rota.

**URL base de la API:** `https://e9e3-2803-b2a0-82-8c76-7dc1-9051-c28a-223d.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1`. Los errores traen `message` en
español: muéstralo tal cual.

## 1. Tipos

```ts
interface BrandLogo {
  url: string;          // https://res.cloudinary.com/... (lleva la versión: cambia con cada logo)
  width: number;
  height: number;
  bytes: number;
  format: 'png' | 'jpg' | 'webp';
  updatedAt: string;    // ISO
  lowResolution: boolean; // lado menor < 300 px
}
interface BrandStatus {
  configured: boolean;  // el servidor puede subir imágenes
  logo: BrandLogo | null; // null = logo de fábrica
}
```

## 2. Mostrar el logo

| Dónde | Cómo |
| --- | --- |
| Pantallas del personal (barra lateral, cartelera, etc.) | `GET /brand` con el Bearer del usuario → `logo?.url ?? logoDeFabrica` |
| Televisor vinculado | `GET /screens/brand` con el Bearer del TV |
| Sin sesión (vincular TV, entrada del médico con PIN), cuando ya se conoce el código del negocio | `<img src="{API}/brand/logo/{codigo}">`: redirige a la imagen; con 404 (sin logo o código desconocido) usa `onError` para poner el de fábrica |
| Inicio de sesión del personal | Logo de fábrica (aún no se sabe el negocio) |

`logo.url` es de Cloudinary y se puede poner directo en `<img src>`: no
necesita cabeceras. El navegador escala la imagen con CSS (el servidor no la
recorta): usa `object-fit: contain`.

**En vivo:** por el canal (`/realtime/stream`, `/doctor/stream`,
`/screens/stream`) llega `{ type: 'brand.changed', logo: BrandLogo | null }`.
Repinta con ese `logo` (o el de fábrica si es `null`) sin recargar: el
televisor nunca recarga.

## 3. Ajustes → Logo (solo con la sección Ajustes)

- Muestra el logo actual (o "Logo original del sistema" si es `null`).
- Si `configured` es `false`: deshabilita "Subir" con el aviso "La subida de
  imágenes no está configurada en el servidor.".
- **Subir:** `PUT /brand/logo` con `FormData` y el archivo en el campo
  `file` (no pongas `Content-Type` a mano). PNG, JPG o WEBP, máximo 5 MB:
  valida en el navegador antes de subir, pero el servidor también lo
  comprueba. Responde `BrandStatus`. No hay botón "Guardar": subir ya lo
  pone en todas las pantallas.
- Si `logo.lowResolution`: aviso "Logo cambiado, pero de baja resolución: se
  verá borroso en el televisor (mínimo recomendado 300 px)".
- **Volver al logo original:** `DELETE /brand/logo` → `{ logo: null }`.

| Código | Cuándo |
| --- | --- |
| 400 | Sin archivo ("Elige la imagen del logo."), formato no permitido ("Sube el logo en PNG, JPG o WEBP."), imagen dañada ("Ese archivo no es una imagen válida.") |
| 413 | "El logo pesa más de 5 MB." |
| 403 | Sin la sección Ajustes |
| 503 | Sin Cloudinary o Cloudinary caído: "No se pudo subir el logo. Intenta de nuevo." (el logo anterior sigue) |

## 4. Prueba final (por el túnel)

1. Ajustes → subir un PNG grande: se ve en la barra lateral y, sin recargar,
   en el televisor y en la cartelera.
2. Subir uno de menos de 300 px: aparece el aviso de baja resolución.
3. Subir un GIF o un archivo de más de 5 MB: sale el mensaje del servidor y
   el logo no cambia.
4. "Volver al logo original": todas las pantallas vuelven al de fábrica.
5. Pantalla de vincular TV con el código del negocio: se ve su logo; con un
   código inventado, el de fábrica.
