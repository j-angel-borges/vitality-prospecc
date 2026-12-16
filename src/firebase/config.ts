const DEFAULT_AUTH_DOMAIN = "studio-4949838222-b0ffc.firebaseapp.com";

const SAME_ORIGIN_HOSTING_DOMAINS = new Set([
  "vitality-erp.web.app",
  "vitality-erp.firebaseapp.com",
  "vitality-prospecc.web.app",
  "vitality-prospecc.firebaseapp.com",
  "studio-4949838222-b0ffc.web.app",
  "studio-4949838222-b0ffc.firebaseapp.com"
]);

function resolveAuthDomain(): string {
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (SAME_ORIGIN_HOSTING_DOMAINS.has(host)) {
      return host;
    }
  }
  return DEFAULT_AUTH_DOMAIN;
}

export const firebaseConfig = {
  "projectId": "studio-4949838222-b0ffc",
  "appId": "1:80221188237:web:9954a0e41b14f7627a72c4",
  "apiKey": "AIzaSyCDMFOuYdRfyN8QG4f-kn9qF8ETuhtEdCY",
  "authDomain": resolveAuthDomain(),
  "measurementId": "",
  "messagingSenderId": "80221188237"
};
