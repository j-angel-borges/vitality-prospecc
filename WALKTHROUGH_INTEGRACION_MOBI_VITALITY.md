# Walkthrough: Integración de Mobi en Vitality ERP (`vitality-erp.web.app`)

**Fecha:** 2026-12-11  
**Proyecto:** `vitality-prospecc` (`studio-4949838222-b0ffc` / `https://vitality-erp.web.app`)

## Resumen de acciones realizadas

1. **Sincronización de Mobi desde Mac a Windows:**
   - Se localizó el proyecto en Mac (`/Users/rolai/mobi-vitality`) y se subió el commit `7e9d097` (*Optimizaciones y nuevos assets*) a `origin/master`.
   - Se actualizó la copia local en `D:\1_jose_angel\1_GitHub\Vitality\Mobi` mediante `git pull origin master` (guardando cambios previos en `git stash`).

2. **Integración de la landing de Mobi en `vitality-prospecc`:**
   - Se copiaron los assets y `landing.html` desde `D:\1_jose_angel\1_GitHub\Vitality\Mobi\public` hacia `public/mobi/` (`public/mobi/landing.html`, `public/mobi/favicon.svg`, `public/mobi/assets/`).
   - Se ajustaron las rutas de imágenes en `public/mobi/landing.html` de `/assets/...` a `/mobi/assets/...`.
   - Se creó la ruta `/mobi` en `src/app/mobi/page.tsx` sirviendo `/mobi/landing.html`.

3. **Sub-vista de nodos en `VitalityPanalLauncher.tsx`:**
   - Al hacer clic en **Prospecc**, se ocultan el resto de nodos con animación (`animate-in fade-in zoom-in-95 duration-300`) manteniendo el mismo fondo.
   - Se muestran dos nodos del mismo estilo: **Mobi** (fondo blanco, logo `/mobi/favicon.svg`, ruta `/mobi`) y **Prospecc** (ruta `/prospecc`), junto con el botón **← Volver**.

4. **Verificación y despliegue:**
   - `npx tsc --noEmit`: finalizado con código `0`.
   - `npm run build` + `firebase deploy --only hosting`: desplegado correctamente en `https://vitality-erp.web.app` (`215` archivos en `out/`).
