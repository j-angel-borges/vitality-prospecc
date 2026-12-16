/**
 * Vitality Tick Tool v2.0 — MAIN World Bridge (CSP-compliant via Manifest V3 world: "MAIN")
 * 1. Evita ventanas de explorador de archivos nativas (Windows y macOS) al inyectar adjuntos en WhatsApp Web.
 * 2. Detecta de forma limpia y segura el número de teléfono activo de WhatsApp Web (Store.Conn.wid / localStorage).
 */
(function () {
  if (window.__VitalityMainWorldBridgeReady) return;
  window.__VitalityMainWorldBridgeReady = true;

  // ── 1. Captura segura de input[type=file] para adjuntos sin diálogo nativo ──
  const origInputClick = HTMLInputElement.prototype.click;
  window.__VitalityCapturedFileInput = null;
  window.__VitalitySuppressNativeFilePicker = false;

  HTMLInputElement.prototype.click = function () {
    if (window.__VitalitySuppressNativeFilePicker && this.type === 'file' && this.id !== 'ztt-modal-files') {
      window.__VitalityCapturedFileInput = this;
      return;
    }
    return origInputClick.apply(this, arguments);
  };

  window.addEventListener('Vitality-ticktool-assign-input-files', function () {
    try {
      const inp = window.__VitalityCapturedFileInput;
      if (inp) {
        inp.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        inp.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      }
    } catch (_) {}
  });

  // ── 2. Detector CSP-safe del número conectado en WhatsApp Web ──
  function resolveConnectedWid() {
    try {
      if (window.Store && window.Store.Conn && window.Store.Conn.wid) {
        const u = window.Store.Conn.wid.user;
        if (u) return String(u).replace(/\D/g, '');
      }
    } catch (_) {}
    try {
      if (window.Store && window.Store.User && typeof window.Store.User.getMaybeMeUser === 'function') {
        const me = window.Store.User.getMaybeMeUser();
        if (me && me.user) return String(me.user).replace(/\D/g, '');
      }
    } catch (_) {}
    try {
      const raw = window.localStorage.getItem('last-wid-md') || window.localStorage.getItem('last-wid');
      if (raw) {
        const clean = raw.replace(/["']/g, '');
        const userPart = clean.split(/[:@]/)[0].replace(/\D/g, '');
        if (userPart && userPart.length >= 8) return userPart;
      }
    } catch (_) {}
    return null;
  }

  function broadcastIdentity() {
    try {
      const u = resolveConnectedWid();
      if (u) {
        document.documentElement.setAttribute('data-vitality-wa-user', u);
        window.postMessage({ type: 'VITALITY_WA_IDENTITY_PONG', user: u }, '*');
      }
    } catch (_) {}
  }

  broadcastIdentity();
  setInterval(broadcastIdentity, 3000);
})();
