# Walkthrough Técnico: Optimización, Aislamiento y Blindaje de Vitality Prospect & ERP

**Ecosistema:** Vitality Core (`vitality-prospecc` & `vitality-ws-dispatcher`)  
**Fecha:** 2026-11-22  
**Autor:** Antigravity AI  
**Estado:** ✅ Completado y Certificado con Build Exitoso (`npm run build` y `tsc --noEmit`)

---

## 1. Resumen de Objetivos Cumplidos

En esta sesión se erradicó por completo la contaminación cruzada entre marcas (Zentry / Quarz vs Vitality), se sanearon y configuraron las **Plantillas Maestras Oficiales de Vitality** para sus dos líneas de negocio, se implementó el **Blindaje Pre-Envío Telefónico al número corporativo `+51 942 575 253`**, y se consolidó la estabilidad e integración del portal ERP.

```mermaid
flowchart TD
    subgraph "Vitality ERP Core"
        A["Launcher Principal (/crm, /sets, /prospecc, /formdemo)"] --> B["TickTool Campañas WhatsApp"]
        B --> C["Purga Runtime LocalStorage (vitality_custom_templates_v1)"]
        B --> D["Plantillas Maestras Oficiales (Familias 316L / Reclutamiento)"]
    end

    subgraph "Blindaje de Identidad WhatsApp (+51 942 575 253)"
        E["WhatsApp Web (web.whatsapp.com)"] -->|Probe MAIN World| F["Store.Conn.wid.user / last-wid-md"]
        F --> G{"¿Coincide con 942 575 253?"}
        G -->|SÍ| H["Envío Autorizado y Despacho con Jitter"]
        G -->|NO / Zentry / Personal| I["ABORTAR INMEDIATAMENTE"]
        I --> J["Modal Alerta Alta Prioridad en WhatsApp Web"]
        I --> K["Pausa Automática en Service Worker"]
        I --> L["Alerta Bloqueante en Vitality Prospecc UI"]
    end
```

---

## 2. Detalle de Cambios Ejecutados

### A. Limpieza y Purga Total de Plantillas de Mensajes
1. **Purga de LocalStorage Compartido:**
   - Se reemplazaron todas las claves con prefijo Zentry (`zentry_custom_templates_v2`, `zentry_manual_leads_v2`, `zentry_archived_outbox_v1`, `zentry_ws_outbox_v1`, `zentry_ws_campaigns_v1`) por sus equivalentes nativos de Vitality (`vitality_custom_templates_v1`, `vitality_manual_leads_v1`, `vitality_archived_outbox_v1`, `vitality_ws_campaigns_v1`, `vitality_ws_outbox_v1`).
   - Se añadió un mecanismo de purga automática en runtime en `TickToolModal.tsx` que borra cualquier remanente histórico del navegador.
   - Se implementó un filtro de saneamiento estricto contra términos ajenos (`/zentry|colegio|tablet|parental/i`).
2. **Plantillas Maestras Oficiales de Vitality Configuradas:**
   - **Línea Familias & Salud Nutricional:**
     - `tpl-familias-degustacion`: "Degustación Saludable en Casa (Familias)" — Enfoque en recetas sin agua ni aceite y cuidado familiar con Acero Quirúrgico 316L.
     - `tpl-familias-nutricion-316l`: "Nutrición Familiar & Acero Quirúrgico 316L" — Maximización de nutrientes y cocina libre de grasas añadidas.
     - `tpl-familias-reactivacion`: "Seguimiento Familiar & Bienestar Nutricional" — Coordinación respetuosa de fecha de cortesía en distrito del lead.
   - **Línea Reclutamiento Ejecutivo Juvenil:**
     - `tpl-reclutamiento-ejecutivo`: "Convocatoria Ejecutivo Comercial Juvenil" — Programa de formación en ventas de alto valor, meritocracia y liderazgo comercial.
     - `tpl-reclutamiento-liderazgo`: "Programa de Liderazgo Comercial & Ventas de Alto Valor" — Desarrollo empresarial y crecimiento meritocrático sin atajos engañosos.

---

### B. Blindaje de Cuenta de WhatsApp en el Despachador (`vitality-ws-dispatcher`)
1. **Número Autorizado Oficial:**
   - Constantes unificadas: `942575253`, `51942575253` y visual `+51 942 575 253`.
2. **Detección Dual en WhatsApp Web (`content.js`):**
   - Inyección de probe en contexto de página (MAIN world) para inspeccionar `window.Store.Conn.wid.user` y `window.Store.User.getMaybeMeUser()`.
   - Lectura directa redundante desde `window.localStorage` en `web.whatsapp.com` (`last-wid-md` / `last-wid`).
3. **Bloqueo Pre-Envío y Modal de Alta Prioridad:**
   - Antes de iniciar el despacho o recibir órdenes en `TICKTOOL_DISPATCH_MESSAGE`, la extensión ejecuta `validateVitalityAccount()`.
   - Si la sesión conectada no coincide con el número corporativo de Vitality:
     - El envío se **aborta de forma inmediata**.
     - Se despliega el modal de alta prioridad en pantalla completa de WhatsApp Web:  
       > *"⚠️ Sesión de WhatsApp incorrecta: Estás conectado con un número no autorizado. Cambia al perfil corporativo de Vitality (942 575 253) para iniciar la campaña."*
     - Se envía una señal de seguridad a `background.js` (`TICKTOOL_ACCOUNT_SECURITY_ALERT`), pausando la cola de mensajes.
     - Se notifica a las pestañas de Vitality Prospecc (`VITALITY_ACCOUNT_SECURITY_ALERT`).
4. **Alerta y Bloqueo en la UI de Vitality Prospecc (`TickToolModal.tsx`):**
   - Se añadió el estado `waAccountState` que monitorea la señal de la extensión.
   - En caso de detectar una cuenta ajena, la UI bloquea el botón "Guardar & Encolar" y despliega una advertencia modal de alta prioridad informando al operador la prohibición estricta de envíos desde números personales o de Zentry.
5. **Aislamiento Total de Eventos de la Extensión:**
   - Se eliminaron todos los mensajes y escuchas con prefijo `ZENTRY_...` en `content.js`, `popup.html`, `popup.js`, `background.js`, `VitalityAdmin.tsx` y `TickToolModal.tsx`, empleando únicamente eventos nativos `Vitality_...` y `VITALITY_...`.
   - Se sincronizaron en espejo los archivos entre `D:\1_jose_angel\1_GitHub\Vitality\vitality-ws-dispatcher` y `D:\1_jose_angel\1_GitHub\Vitality\vitality-prospecc\extensions\vitality-ws-dispatcher`.

---

### C. Consolidación de la Vista ERP & Estabilidad de Módulos
1. **Integración Unificada en `vitality-prospecc`:**
   - El portal central (`/`) gestiona el launcher orgánico de 4 cuadrantes (`/crm`, `/sets`, `/prospecc`, `/formdemo`) dentro de la misma Web App Next.js sin repositorios duplicados ni fragmentación.
2. **Persistencia Ergonómica del Botón Flotante (`FloatingHubHomeButton`):**
   - Posicionamiento calibrado con `bottom: max(72px, calc(env(safe-area-inset-bottom) + 66px))` y `right: max(14px, env(safe-area-inset-right))` en `/crm` y `/prospecc` para evitar cualquier superposición sobre la barra de pestañas inferior o tablas de datos.
3. **Corrección Integral de Tipos TypeScript:**
   - Incorporación de `rowOrder?: number` y `AdminRep` en `src/data/leadTypes.ts`.
   - Normalización de firmas en `handleGoogleLogin` y `dragOverStage` en `src/components/VitalityAdmin.tsx`.
   - Resultado: `npx tsc --noEmit` y `npm run build` completados con éxito y cero advertencias.

---

## 3. Matriz de Cumplimiento de Criterios (DoD)

| Criterio | Estado | Verificación |
| :--- | :---: | :--- |
| **Plantillas 100% nativas de Vitality** | ✅ Completado | Familias (Degustación Saludable, Acero Quirúrgico 316L, Reactivación) y Reclutamiento Ejecutivo Juvenil configuradas. Cero menciones a tablets, colegios o Zentry. |
| **Blindaje de Cuenta Oficial en Despachador** | ✅ Completado | Validación de identidad telefónica contra `942 575 253` pre-envío; bloqueo y modales de alta prioridad activos en WhatsApp Web y en el CRM. |
| **Erradicación de Cruce de Datos/LocalStorage** | ✅ Completado | Migración a claves `vitality_*` y purga runtime de `zentry_*`. Eventos postMessage renombrados a `VITALITY_*`. |
| **Build Exitoso sin Errores** | ✅ Completado | `npm run build` completado exitosamente (Next.js 15.5.9, 12 páginas estáticas). `npx tsc --noEmit` sin errores. |
| **Walkthrough Técnico Documentado** | ✅ Completado | Documentado en este archivo. |
