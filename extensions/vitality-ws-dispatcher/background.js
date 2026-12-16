/**
 * Vitality Tick Tool — WhatsApp Web Campaign Dispatcher (Manifest V3)
 * Service Worker (background.js) — v1.2.0
 *
 * Responsabilidades:
 * 1. Sincronizar la cola `whatsapp_outbox` y `whatsapp_campaigns` desde Firestore (vitality-prospecc)
 *    o recibir órdenes directas desde Vitality Prospecc (`vitality-prospecc.web.app`) y Vitality CRM.
 * 2. Despachar el PRIMER mensaje de una campaña nueva o envío individual de inmediato (2 seg),
 *    y aplicar el Jitter Anti-Baneo (45s a 110s) a partir del 2do contacto en adelante.
 * 3. Sincronizar la Agenda de Contactos / Chats de WhatsApp Web (`waContacts`) extraída por `content.js`
 *    para que Vitality Prospecc permita buscar cualquier contacto del WhatsApp y hacer envíos individuales.
 * 4. Garantizar CERO marcas de agua en cada mensaje despachado.
 * 5. Detectar respuestas entrantes (Inbound) desde `content.js`, marcar el prospecto como `replied`
 *    en Firestore y abortar (`cancelled`) cualquier follow-up pendiente para ese número.
 */

const EXTENSION_VERSION = '2.0.0';
const FIRESTORE_PROJECTS = ['studio-4949838222-b0ffc'];
const DEFAULT_DAILY_LIMIT = 100;
const MIN_MASS_DISPATCH_GAP_MS = 45000; // Hard-lock anti-ráfaga para envíos masivos

const VITALITY_HUB_URL_PATTERNS = [
  'https://vitality-erp.web.app/*',
  'https://vitality-erp.firebaseapp.com/*',
  'https://vitality-prospecc.web.app/*',
  'https://vitality-prospecc.firebaseapp.com/*',
  'https://studio-4949838222-b0ffc.web.app/*',
  'https://studio-4949838222-b0ffc.firebaseapp.com/*',
  'http://localhost:*/*'
];

// Identifica si un ítem es un envío directo/manual o prueba 1-a-1 (no penalizado por límite masivo)
function isDirectOrManualItem(item) {
  if (!item) return false;
  const tab = String(item.sheetTab || item.origin || '').toLowerCase();
  const cName = String(item.campaignName || '').toLowerCase();
  const cId = String(item.campaignId || '').toLowerCase();
  return (
    tab.includes('directo') ||
    tab.includes('manual') ||
    tab.includes('overlay') ||
    cId.startsWith('inchat_') ||
    cId.startsWith('indiv-') ||
    cName.includes('individual') ||
    cName.includes('directo') ||
    cName.includes('prueba')
  );
}
const ALARM_POLL_OUTBOX = 'vitality_ticktool_poll_outbox';
const ALARM_NEXT_DISPATCH = 'vitality_ticktool_next_dispatch';

// ─── Identidad Dinámica de Cuenta WhatsApp por Sesión de Vitality ERP ──────────
function normalizeDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function phonesMatchLast9(phoneA, phoneB) {
  const a = normalizeDigits(phoneA);
  const b = normalizeDigits(phoneB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 9 && b.length >= 9) {
    return a.slice(-9) === b.slice(-9);
  }
  return false;
}

function isItemEligibleForAccount(item, state) {
  if (!item) return false;
  const itemSender = normalizeDigits(item.senderPhone);
  if (!itemSender) return true; // Retrocompatibilidad con ítems antiguos sin senderPhone
  const activeNumber = normalizeDigits(
    state.connectedNumber || state.accountVerification?.connectedNumber || state.expectedSenderPhone
  );
  if (!activeNumber) return true;
  return phonesMatchLast9(itemSender, activeNumber);
}

async function broadcastToVitalityHubTabs(payload) {
  try {
    const tabs = await chrome.tabs.query({
      url: VITALITY_HUB_URL_PATTERNS
    });
    for (const t of tabs) {
      if (t.id) {
        chrome.tabs.sendMessage(t.id, payload).catch(() => {});
      }
    }
  } catch (_) {}
}

async function broadcastLiveStatusSnapshot() {
  try {
    const state = await getDispatcherState();
    await broadcastToVitalityHubTabs({
      type: 'VITALITY_WA_LIVE_STATUS',
      extensionInstalled: true,
      extensionVersion: EXTENSION_VERSION,
      waConnected: state.waConnected,
      connectedNumber: state.connectedNumber || state.accountVerification?.connectedNumber || null,
      state
    });
  } catch (_) {}
}

// ─── Función Crítica de Jitter Obligatorio (45s a 110s) ──────────────────────
function computeMandatoryJitterDelay(minSec = 45, maxSec = 110) {
  const jitterDelay = Math.floor(Math.random() * (110000 - 45000 + 1)) + 45000; // Entre 45s y 110s
  if (minSec === 45 && maxSec === 110) {
    return jitterDelay;
  }
  const customMin = Math.max(10000, minSec * 1000);
  const customMax = Math.max(customMin + 5000, maxSec * 1000);
  return Math.floor(Math.random() * (customMax - customMin + 1)) + customMin;
}

// Sanitizador estricto anti-marca de agua
function stripAnyWatermark(text) {
  if (!text) return '';
  return String(text)
    .replace(/Powered by blueticks\.co/gi, '')
    .replace(/Sent via Blueticks/gi, '')
    .trim();
}

function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

// Normaliza cualquier fecha (`number` ms o `string` ISO) a milisegundos epoch
function parseScheduledTimeMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  const asNum = Number(val);
  if (!Number.isNaN(asNum) && asNum > 1000000000000) return asNum;
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? 0 : parsed;
}

// ─── Estado Inicial en chrome.storage.local ──────────────────────────────────
async function getDispatcherState() {
  const data = await chrome.storage.local.get([
    'isPaused',
    'waConnected',
    'connectedNumber',
    'lastHeartbeatAt',
    'expectedSenderPhone',
    'expectedSenderDisplay',
    'expectedSenderEmail',
    'expectedSenderUid',
    'expectedSenderName',
    'accountVerification',
    'activeCampaignName',
    'activeCampaignId',
    'dailyDispatchedCount',
    'dailyDateKey',
    'dailyLimit',
    'outboxQueue',
    'waContacts',
    'lastJitterMs',
    'nextDispatchAt',
    'lastDispatchedPhone',
    'lastDispatchedAt',
    'firestoreProject'
  ]);

  const today = getTodayDateKey();
  let dailyDispatchedCount = data.dailyDispatchedCount || 0;
  if (data.dailyDateKey !== today) {
    dailyDispatchedCount = 0;
    await chrome.storage.local.set({
      dailyDispatchedCount: 0,
      dailyDateKey: today
    });
  }

  return {
    extensionVersion: EXTENSION_VERSION,
    isPaused: data.isPaused !== undefined ? Boolean(data.isPaused) : false,
    waConnected: Boolean(data.waConnected),
    connectedNumber: data.connectedNumber || data.accountVerification?.connectedNumber || null,
    lastHeartbeatAt: data.lastHeartbeatAt || null,
    expectedSenderPhone: data.expectedSenderPhone || '',
    expectedSenderDisplay: data.expectedSenderDisplay || '',
    expectedSenderEmail: data.expectedSenderEmail || '',
    expectedSenderUid: data.expectedSenderUid || '',
    expectedSenderName: data.expectedSenderName || '',
    accountVerification: data.accountVerification || null,
    activeCampaignName: data.activeCampaignName || 'Vitality ERP Dispatcher',
    activeCampaignId: data.activeCampaignId || '',
    dailyDispatchedCount,
    dailyDateKey: today,
    dailyLimit: Number(data.dailyLimit) || DEFAULT_DAILY_LIMIT,
    outboxQueue: Array.isArray(data.outboxQueue) ? data.outboxQueue : [],
    waContacts: Array.isArray(data.waContacts) ? data.waContacts : [],
    lastJitterMs: Number(data.lastJitterMs) || 0,
    nextDispatchAt: data.nextDispatchAt || null,
    lastDispatchedPhone: data.lastDispatchedPhone || null,
    lastDispatchedAt: data.lastDispatchedAt || null,
    firestoreProject: data.firestoreProject || 'studio-4949838222-b0ffc'
  };
}

// ─── Helpers de Firestore REST API ───────────────────────────────────────────
function parseFirestoreValue(fieldVal) {
  if (!fieldVal || typeof fieldVal !== 'object') return null;
  if ('stringValue' in fieldVal) return fieldVal.stringValue;
  if ('integerValue' in fieldVal) return Number(fieldVal.integerValue);
  if ('doubleValue' in fieldVal) return Number(fieldVal.doubleValue);
  if ('booleanValue' in fieldVal) return Boolean(fieldVal.booleanValue);
  if ('nullValue' in fieldVal) return null;
  if ('arrayValue' in fieldVal) {
    return (fieldVal.arrayValue.values || []).map(parseFirestoreValue);
  }
  if ('mapValue' in fieldVal) {
    const out = {};
    const fields = fieldVal.mapValue.fields || {};
    for (const k of Object.keys(fields)) {
      out[k] = parseFirestoreValue(fields[k]);
    }
    return out;
  }
  return null;
}

function parseFirestoreDoc(docObj) {
  if (!docObj || !docObj.fields) return null;
  const parsed = {};
  for (const [k, v] of Object.entries(docObj.fields)) {
    parsed[k] = parseFirestoreValue(v);
  }
  if (!parsed.id && docObj.name) {
    const parts = docObj.name.split('/');
    parsed.id = parts[parts.length - 1];
  }
  return parsed;
}

async function fetchPendingOutboxFromFirestore() {
  const allItems = [];

  for (const projectId of FIRESTORE_PROJECTS) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/whatsapp_outbox?pageSize=200`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const json = await res.json();
      if (!json.documents) continue;

      for (const docObj of json.documents) {
        const item = parseFirestoreDoc(docObj);
        if (item && item.id) {
          item._projectId = projectId;
          allItems.push(item);
        }
      }
    } catch (err) {
      console.warn(`[TickTool SW] No se pudo consultar Firestore (${projectId}):`, err);
    }
  }

  // Ordenar por scheduledFor ascendente (numérico o ISO)
  allItems.sort((a, b) => parseScheduledTimeMs(a.scheduledFor) - parseScheduledTimeMs(b.scheduledFor));

  const state = await getDispatcherState();
  // Preservar estado local ('dispatched' / 'cancelled' / 'replied') y attachments en base64
  // para que un poll de Firestore jamás revierta un mensaje recién enviado a 'pending'
  const localMap = new Map((state.outboxQueue || []).map(i => [i.id, i]));
  const mergedItems = allItems.map(cloudItem => {
    const local = localMap.get(cloudItem.id);
    if (!local) return cloudItem;
    const finalStatus =
      local.status === 'dispatched' || local.status === 'cancelled' || local.status === 'replied'
        ? local.status
        : cloudItem.status;
    return {
      ...cloudItem,
      status: finalStatus,
      dispatchedAt: local.dispatchedAt || cloudItem.dispatchedAt || null,
      attachments:
        Array.isArray(local.attachments) && local.attachments.length > 0
          ? local.attachments
          : cloudItem.attachments || []
    };
  });

  // Conservar también ítems puramente locales que aún no estén en Firestore
  for (const [id, localItem] of localMap.entries()) {
    if (!mergedItems.some(m => m.id === id)) {
      mergedItems.push(localItem);
    }
  }

  const pendingCount = mergedItems.filter(i => i.status === 'pending').length;

  await chrome.storage.local.set({
    outboxQueue: mergedItems,
    activeCampaignName:
      mergedItems.find(i => i.status === 'pending')?.campaignName || state.activeCampaignName
  });

  if (pendingCount > 0 && !state.isPaused) {
    await scheduleNextDispatchIfIdle();
  }

  return mergedItems;
}

// ─── Bóveda en Memoria para Adjuntos Pesados (Videos/PDFs) ───────────────────
// Evita guardar strings base64 de 30MB+ dentro de `outboxQueue` en cada `chrome.storage.local.set`
// o enviarlos de vuelta en cada PONG/STATUS_UPDATED a las pestañas web.
const attachmentVaultMemory = new Map();

function stripHeavyAttachmentsForQueue(attachments = [], itemId = '') {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const fullWithData = attachments.filter(a => a && a.dataUrl);
  if (fullWithData.length > 0 && itemId) {
    attachmentVaultMemory.set(itemId, attachments);
  }
  return attachments.map(a => ({
    id: a.id || `att-${Date.now()}`,
    name: a.name || 'archivo',
    type: a.type || a.mimeType || 'application/octet-stream',
    mimeType: a.mimeType || a.type || 'application/octet-stream',
    size: Number(a.size) || 0,
    // Solo conservar dataUrl inline en storage si es liviano (< 2 MB); los videos pesados viven en attachmentVaultMemory
    dataUrl: a.dataUrl && String(a.dataUrl).length < 2 * 1024 * 1024 ? a.dataUrl : undefined
  }));
}

function getFullAttachmentsForItem(item) {
  if (!item) return [];
  const fromVault = attachmentVaultMemory.get(item.id);
  if (Array.isArray(fromVault) && fromVault.length > 0) return fromVault;
  return Array.isArray(item.attachments) ? item.attachments : [];
}

async function createFirestoreOutboxDoc(item, projectId = 'studio-4949838222-b0ffc') {
  if (!item || !item.id) return;
  const projectsToTry = projectId
    ? [projectId, ...FIRESTORE_PROJECTS.filter(p => p !== projectId)]
    : FIRESTORE_PROJECTS;

  const cleanPhone = String(item.phoneE164 || item.phoneDisplay || item.phone || '').replace(/\D/g, '');
  const displayPhone = cleanPhone
    ? cleanPhone.startsWith('+')
      ? cleanPhone
      : `+${cleanPhone}`
    : item.leadName || 'Chat WhatsApp';

  const fieldsPayload = {
    id: { stringValue: String(item.id) },
    campaignId: { stringValue: String(item.campaignId || 'inchat_overlay') },
    campaignName: { stringValue: String(item.campaignName || 'Envío Individual WhatsApp Web') },
    leadId: { stringValue: String(item.leadId || item.id) },
    leadName: { stringValue: String(item.leadName || 'Contacto WhatsApp') },
    displayName: { stringValue: String(item.leadName || 'Contacto WhatsApp') },
    firstName: { stringValue: String((item.leadName || 'Contacto').split(' ')[0]) },
    phone: { stringValue: displayPhone },
    phoneDisplay: { stringValue: displayPhone },
    phoneE164: { stringValue: cleanPhone },
    normalizedPhone: { stringValue: cleanPhone || String(item.leadName || 'Chat') },
    origin: { stringValue: String(item.origin || 'WhatsApp Web Overlay') },
    district: { stringValue: String(item.district || 'Lima') },
    stepNumber: { integerValue: String(Number(item.stepOrder || 0)) },
    stepOrder: { integerValue: String(Number(item.stepOrder || 0)) },
    stepLabel: { stringValue: String(item.stepLabel || 'Inicial (Paso 0)') },
    renderedMessage: { stringValue: String(item.renderedMessage || item.messageBody || '') },
    messageBody: { stringValue: String(item.messageBody || item.renderedMessage || '') },
    status: { stringValue: String(item.status || 'pending') },
    jitterSec: { integerValue: '0' },
    jitterDelayMs: { integerValue: '0' },
    scheduledAt: { stringValue: new Date(parseScheduledTimeMs(item.scheduledFor) || Date.now()).toISOString() },
    scheduledFor: { stringValue: new Date(parseScheduledTimeMs(item.scheduledFor) || Date.now()).toISOString() },
    stopOnReply: { booleanValue: true },
    watermarkFree: { booleanValue: true },
    createdAt: { integerValue: String(Date.now()) },
    createdAtIso: { stringValue: new Date().toISOString() }
  };

  if (item.dispatchedAt) {
    fieldsPayload.dispatchedAt = { stringValue: String(item.dispatchedAt) };
  }

  for (const proj of projectsToTry) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${proj}/databases/(default)/documents/whatsapp_outbox/${encodeURIComponent(item.id)}`;
      await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: fieldsPayload })
      });
    } catch (err) {
      console.warn(`[TickTool SW] Error creando doc Firestore (${proj}) para ${item.id}:`, err);
    }
  }
}

async function patchFirestoreOutboxStatus(itemId, status, extraFields = {}, projectId = 'studio-4949838222-b0ffc') {
  const projectsToTry = projectId ? [projectId, ...FIRESTORE_PROJECTS.filter(p => p !== projectId)] : FIRESTORE_PROJECTS;

  const fieldsPayload = {
    status: { stringValue: status }
  };

  for (const [k, v] of Object.entries(extraFields)) {
    if (typeof v === 'boolean') {
      fieldsPayload[k] = { booleanValue: v };
    } else if (typeof v === 'number') {
      fieldsPayload[k] = { integerValue: String(v) };
    } else if (v !== null && v !== undefined) {
      fieldsPayload[k] = { stringValue: String(v) };
    }
  }

  const updateMaskParams = Object.keys(fieldsPayload)
    .map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');

  for (const proj of projectsToTry) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${proj}/databases/(default)/documents/whatsapp_outbox/${encodeURIComponent(itemId)}?${updateMaskParams}`;
      await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: fieldsPayload })
      });
    } catch (err) {
      console.warn(`[TickTool SW] Error actualizando Firestore (${proj}) para ${itemId}:`, err);
    }
  }
}

// ─── Registro Canónico en `whatsapp_conversations` (Firestore REST) ──────────
async function logConversationEntryToFirestore(item, direction = 'outbound', extraText = '') {
  if (!item) return;
  const cleanPhone = normalizeDigits(item.phoneE164 || item.normalizedPhone || item.phoneDisplay || item.phone);
  if (!cleanPhone) return;
  const nowMs = Date.now();
  const docId = `conv-${cleanPhone}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`;
  const proj = item._projectId || FIRESTORE_PROJECTS[0];
  const fields = {
    id: { stringValue: docId },
    phoneNormalized: { stringValue: cleanPhone },
    leadId: { stringValue: String(item.leadId || '') },
    leadName: { stringValue: String(item.leadName || item.displayName || '') },
    direction: { stringValue: direction },
    timestamp: { integerValue: String(nowMs) },
    channel: { stringValue: 'whatsapp_extension' },
    text: { stringValue: String(extraText || item.renderedMessage || item.messageBody || '') },
    campaignId: { stringValue: String(item.campaignId || '') },
    campaignName: { stringValue: String(item.campaignName || '') },
    senderUid: { stringValue: String(item.senderUid || '') },
    senderEmail: { stringValue: String(item.senderEmail || '') },
    senderName: { stringValue: String(item.senderName || '') },
    senderPhone: { stringValue: String(item.senderPhone || '') },
    hasMedia: { booleanValue: Boolean(Array.isArray(item.attachments) && item.attachments.length > 0) }
  };
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${proj}/databases/(default)/documents/whatsapp_conversations/${encodeURIComponent(docId)}`;
    await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    });
  } catch (_) {}
}

// ─── Verificación de Pestañas Abiertas de WhatsApp Web + Identidad EN VIVO ───
async function checkWhatsAppWebConnection(probeIdentity = true) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    const hasTab = Boolean(tabs && tabs.length > 0);
    const activeTab = hasTab ? tabs[0] : null;
    const state = await getDispatcherState();
    let waConnected = hasTab;
    let connectedNumber = state.connectedNumber || null;
    let accountVerification = state.accountVerification || null;

    if (!hasTab) {
      waConnected = false;
      connectedNumber = null;
      accountVerification = {
        isAuthorized: false,
        connectedNumber: null,
        expectedNumber: state.expectedSenderPhone || null,
        reason: 'NOT_CONNECTED',
        message: 'Abre web.whatsapp.com en este navegador.'
      };
    } else if (probeIdentity && activeTab?.id) {
      try {
        const res = await chrome.tabs.sendMessage(activeTab.id, {
          type: 'TICKTOOL_CHECK_ACCOUNT_IDENTITY',
          expectedPhone: state.expectedSenderPhone || ''
        });
        if (res && res.accountVerification) {
          accountVerification = res.accountVerification;
          connectedNumber = res.accountVerification.connectedNumber || null;
          waConnected = res.sessionLoggedIn !== undefined ? Boolean(res.sessionLoggedIn) : Boolean(connectedNumber);
        }
      } catch (_) {}
    }

    await chrome.storage.local.set({
      waConnected,
      connectedNumber,
      accountVerification,
      lastHeartbeatAt: Date.now()
    });
    return { connected: waConnected, tab: activeTab, connectedNumber, accountVerification };
  } catch (e) {
    return { connected: false, tab: null, connectedNumber: null, accountVerification: null };
  }
}

// ─── Programador con Jitter Aleatorio (o Inmediato para el 1er mensaje) ──────
async function scheduleNextDispatchIfIdle(forceImmediate = false) {
  const state = await getDispatcherState();
  if (state.isPaused) {
    await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
    await chrome.storage.local.set({ nextDispatchAt: null });
    return;
  }

  const nowMs = Date.now();
  const pendingItems = state.outboxQueue
    .filter(item => {
      if (!item || item.status !== 'pending') return false;
      if (dispatchedOutboxIdsMemory.has(item.id)) return false;
      if (inFlightOutboxIdsMemory.has(item.id)) return false;
      const cStatus = String(item.campaignStatus || '').toLowerCase();
      if (cStatus === 'paused' || cStatus === 'cancelled') return false;
      return isItemEligibleForAccount(item, state);
    })
    .sort((a, b) => parseScheduledTimeMs(a.scheduledFor) - parseScheduledTimeMs(b.scheduledFor));

  if (pendingItems.length === 0) {
    await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
    await chrome.storage.local.set({ nextDispatchAt: null });
    return;
  }

  // Si se alcanzó el límite diario, verificar si hay envíos directos o manuales prioritarios
  if (state.dailyDispatchedCount >= state.dailyLimit && !forceImmediate) {
    const nextIsDirect = isDirectOrManualItem(pendingItems[0]);
    if (!nextIsDirect) {
      console.log(`[TickTool SW] Límite de lote diario alcanzado (${state.dailyDispatchedCount}/${state.dailyLimit}). Cola masiva en espera.`);
      await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
      return;
    }
  }

  const nextItem = pendingItems[0];
  const itemSchedMs = parseScheduledTimeMs(nextItem.scheduledFor);

  let delayMs;
  if (forceImmediate && itemSchedMs <= nowMs + 5000) {
    delayMs = 400;
  } else if (itemSchedMs > nowMs + 1500) {
    delayMs = itemSchedMs - nowMs;
  } else {
    delayMs = 4500 + Math.floor(Math.random() * 3000);
  }

  // Hard-lock anti-ráfaga para campañas masivas
  if (!isDirectOrManualItem(nextItem) && state.lastDispatchedAt) {
    const lastMs = parseScheduledTimeMs(state.lastDispatchedAt);
    const elapsed = nowMs - lastMs;
    if (elapsed >= 0 && elapsed < MIN_MASS_DISPATCH_GAP_MS) {
      const remainingGap = MIN_MASS_DISPATCH_GAP_MS - elapsed;
      if (delayMs < remainingGap) delayMs = remainingGap;
    }
  }

  const nextRunTime = nowMs + delayMs;

  await chrome.storage.local.set({
    lastJitterMs: delayMs,
    nextDispatchAt: new Date(nextRunTime).toISOString(),
    activeCampaignName: nextItem.campaignName || state.activeCampaignName,
    activeCampaignId: nextItem.campaignId || state.activeCampaignId
  });

  await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
  await chrome.alarms.create(ALARM_NEXT_DISPATCH, {
    when: nextRunTime
  });

  if (preciseFollowUpTimerId) {
    clearTimeout(preciseFollowUpTimerId);
    preciseFollowUpTimerId = null;
  }
  if (delayMs <= 6 * 60 * 1000) {
    preciseFollowUpTimerId = setTimeout(() => {
      preciseFollowUpTimerId = null;
      processNextOutboxItem(false);
    }, Math.max(400, delayMs));
  }
}

let preciseFollowUpTimerId = null;

// ─── Candado Anti-Duplicados en Memoria del Service Worker ───────────────────
let isProcessingDispatchLock = false;
const dispatchedOutboxIdsMemory = new Set();
const inFlightOutboxIdsMemory = new Set();

// ─── Ejecución Silenciosa de Envío en WhatsApp Web (Confirmación Real Post-Envío) ─
async function processNextOutboxItem(forceAnyPending = false) {
  if (isProcessingDispatchLock) {
    return { ok: false, reason: 'ALREADY_PROCESSING' };
  }
  isProcessingDispatchLock = true;

  try {
    const state = await getDispatcherState();
    if (state.isPaused) {
      await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
      return { ok: false, reason: 'PAUSED' };
    }

    const nowMs = Date.now();

    // Candado de seguridad: esperar si hay un envío en vuelo activo (< 75s)
    const { inFlightDispatch } = await chrome.storage.local.get(['inFlightDispatch']);
    if (inFlightDispatch && inFlightDispatch.startedAt && nowMs - new Date(inFlightDispatch.startedAt).getTime() < 75000) {
      await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
      await chrome.alarms.create(ALARM_NEXT_DISPATCH, { when: nowMs + 6000 });
      if (preciseFollowUpTimerId) clearTimeout(preciseFollowUpTimerId);
      preciseFollowUpTimerId = setTimeout(() => {
        preciseFollowUpTimerId = null;
        processNextOutboxItem(false);
      }, 6000);
      return { ok: false, reason: 'IN_FLIGHT_BUSY' };
    } else if (inFlightDispatch && inFlightDispatch.outboxId) {
      inFlightOutboxIdsMemory.delete(inFlightDispatch.outboxId);
      await chrome.storage.local.remove(['inFlightDispatch']);
    }

    const pendingSorted = state.outboxQueue
      .filter(item => {
        if (!item || item.status !== 'pending') return false;
        if (dispatchedOutboxIdsMemory.has(item.id)) return false;
        if (inFlightOutboxIdsMemory.has(item.id)) return false;
        const cStatus = String(item.campaignStatus || '').toLowerCase();
        if (cStatus === 'paused' || cStatus === 'cancelled') return false;
        return isItemEligibleForAccount(item, state);
      })
      .sort((a, b) => parseScheduledTimeMs(a.scheduledFor) - parseScheduledTimeMs(b.scheduledFor));

    const readyItems = pendingSorted.filter(item => {
      const schedMs = parseScheduledTimeMs(item.scheduledFor);
      const stepNum = Number(item.stepOrder ?? item.stepIndex ?? 0);
      if (stepNum > 0 && schedMs > nowMs + 3000) return false;
      return schedMs <= nowMs + 5000;
    });

    const nextItem =
      readyItems[0] ||
      (forceAnyPending
        ? pendingSorted.find(i => Number(i.stepOrder ?? i.stepIndex ?? 0) === 0 && parseScheduledTimeMs(i.scheduledFor) <= nowMs + 15000)
        : null);

    if (!nextItem) {
      await scheduleNextDispatchIfIdle(false);
      return { ok: false, reason: 'NO_READY_ITEMS' };
    }

    const isDirect = isDirectOrManualItem(nextItem);
    if (state.dailyDispatchedCount >= state.dailyLimit && !forceAnyPending && !isDirect) {
      return { ok: false, reason: 'DAILY_LIMIT_REACHED' };
    }

    // Hard-lock anti-ráfaga para campañas masivas (respetar >= 45s entre mensajes consecutivos)
    if (!isDirect && !forceAnyPending && state.lastDispatchedAt) {
      const lastMs = parseScheduledTimeMs(state.lastDispatchedAt);
      if (nowMs - lastMs < MIN_MASS_DISPATCH_GAP_MS) {
        await scheduleNextDispatchIfIdle(false);
        return { ok: false, reason: 'ANTI_BURST_COOLDOWN' };
      }
    }

    const cleanMessage = stripAnyWatermark(nextItem.messageBody || nextItem.renderedMessage);
    const cleanPhone = normalizeDigits(nextItem.phoneE164 || nextItem.normalizedPhone || nextItem.phoneDisplay || nextItem.phone);
    const contactName = nextItem.leadName || nextItem.contactName || '';
    const attachments = getFullAttachmentsForItem(nextItem);

    if ((!cleanPhone && !contactName) || (!cleanMessage && attachments.length === 0)) {
      await markLocalAndCloudStatus(nextItem.id, 'cancelled', {
        cancelReason: 'Teléfono/contacto o mensaje inválido'
      }, nextItem._projectId);
      await scheduleNextDispatchIfIdle(false);
      return { ok: false, reason: 'INVALID_ITEM' };
    }

    // ── COMPUERTA DE IDENTIDAD DINÁMICA POR SESIÓN ──
    const expectedPhone = normalizeDigits(nextItem.senderPhone || state.expectedSenderPhone);
    const { connected, tab } = await checkWhatsAppWebConnection(true);
    let targetTab = tab;

    if (connected && targetTab) {
      try {
        const idCheck = await chrome.tabs.sendMessage(targetTab.id, {
          type: 'TICKTOOL_CHECK_ACCOUNT_IDENTITY',
          expectedPhone
        });
        if (idCheck && idCheck.accountVerification) {
          const auth = idCheck.accountVerification;
          await chrome.storage.local.set({
            accountVerification: auth,
            connectedNumber: auth.connectedNumber || null
          });
          if (!auth.isAuthorized && auth.reason === 'UNAUTHORIZED_ACCOUNT') {
            console.error('[TickTool SW] BLOQUEO PRE-ENVÍO: Cuenta no coincide:', auth.connectedNumber, 'vs esperado:', expectedPhone);
            await chrome.storage.local.set({ isPaused: true });
            await broadcastToVitalityHubTabs({
              type: 'VITALITY_ACCOUNT_SECURITY_ALERT',
              connectedNumber: auth.connectedNumber,
              expectedNumber: expectedPhone,
              reason: 'UNAUTHORIZED_ACCOUNT',
              message: auth.message
            });
            await scheduleNextDispatchIfIdle(false);
            return { ok: false, reason: 'UNAUTHORIZED_ACCOUNT', connectedNumber: auth.connectedNumber };
          }
        }
      } catch (_) {}
    }

    // IMPORTANTE: NO marcar como 'dispatched' aquí. Solo marcar en vuelo (inFlight)
    // hasta que content.js confirme que WhatsApp Web envió el mensaje realmente (TICKTOOL_INFLIGHT_COMPLETED).
    inFlightOutboxIdsMemory.add(nextItem.id);
    const startedAtIso = new Date().toISOString();

    const inFlightPayload = {
      outboxId: nextItem.id,
      phone: cleanPhone,
      leadName: contactName,
      message: cleanMessage,
      attachments,
      mode: nextItem.mode || (cleanPhone ? 'PHONE_URL' : 'SEARCH_CONTACT_NAME'),
      expectedSenderPhone: expectedPhone,
      projectId: nextItem._projectId || 'studio-4949838222-b0ffc',
      startedAt: startedAtIso
    };

    await chrome.storage.local.set({
      inFlightDispatch: {
        ...inFlightPayload,
        attachments: stripHeavyAttachmentsForQueue(attachments, nextItem.id)
      }
    });

    const sendUrl = cleanPhone
      ? `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(cleanMessage)}`
      : `https://web.whatsapp.com/`;

    if (!connected || !targetTab) {
      targetTab = await chrome.tabs.create({ url: sendUrl, active: true });
    } else {
      // Activar pestaña de WhatsApp Web para evitar Chrome Intensive Wake Up Throttling
      try {
        await chrome.tabs.update(targetTab.id, { active: true });
      } catch (_) {}

      try {
        const response = await chrome.tabs.sendMessage(targetTab.id, {
          type: 'TICKTOOL_DISPATCH_MESSAGE',
          payload: inFlightPayload
        });

        if (response && response.aborted && response.reason === 'UNAUTHORIZED_ACCOUNT') {
          inFlightOutboxIdsMemory.delete(nextItem.id);
          await chrome.storage.local.remove(['inFlightDispatch']);
          await chrome.storage.local.set({ isPaused: true });
          return { ok: false, reason: 'UNAUTHORIZED_ACCOUNT', connectedNumber: response.connectedNumber };
        }

        if (response && response.busy) {
          inFlightOutboxIdsMemory.delete(nextItem.id);
          await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
          await chrome.alarms.create(ALARM_NEXT_DISPATCH, { when: Date.now() + 6000 });
          if (preciseFollowUpTimerId) clearTimeout(preciseFollowUpTimerId);
          preciseFollowUpTimerId = setTimeout(() => {
            preciseFollowUpTimerId = null;
            processNextOutboxItem(false);
          }, 6000);
          return { ok: false, reason: 'TAB_BUSY_RETRYING' };
        }

        if (!response || !response.accepted) {
          await chrome.tabs.update(targetTab.id, { url: sendUrl, active: true });
        }
      } catch (err) {
        await chrome.tabs.update(targetTab.id, { url: sendUrl, active: true });
      }
    }

    await scheduleNextDispatchIfIdle(false);
    return { ok: true, inFlightItem: nextItem };
  } finally {
    isProcessingDispatchLock = false;
  }
}

async function markLocalAndCloudStatus(itemId, newStatus, extraFields = {}, projectId = 'studio-4949838222-b0ffc') {
  const state = await getDispatcherState();
  const updatedQueue = state.outboxQueue.map(item =>
    item.id === itemId ? { ...item, status: newStatus, ...extraFields } : item
  );
  await chrome.storage.local.set({ outboxQueue: updatedQueue });
  await patchFirestoreOutboxStatus(itemId, newStatus, extraFields, projectId);
}

// ─── Detector de Interrupción (Trigger de Parada por Respuesta Entrante) ─────
async function handleInboundReplyDetected(rawPhone, leadName = '') {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits && !leadName) return { cancelledFollowUps: 0 };

  const normalizedPhone = digits.length === 9 && digits.startsWith('9') ? `51${digits}` : digits;
  const state = await getDispatcherState();
  const nowIso = new Date().toISOString();
  let cancelledCount = 0;

  const updatedQueue = [];
  for (const item of state.outboxQueue) {
    const itemPhone = String(item.phoneE164 || item.phoneDisplay || item.phone || '').replace(/\D/g, '');
    const matchByPhone =
      normalizedPhone &&
      (itemPhone === normalizedPhone || itemPhone.endsWith(normalizedPhone.slice(-9)));
    const matchByName =
      !normalizedPhone &&
      leadName &&
      item.leadName &&
      item.leadName.toLowerCase().includes(leadName.toLowerCase());

    if (matchByPhone || matchByName) {
      if (item.status === 'pending' && Number(item.stepOrder) > 0 && item.stopOnReply !== false) {
        cancelledCount += 1;
        const updatedItem = {
          ...item,
          status: 'cancelled',
          repliedAt: nowIso,
          cancelReason: 'Detenido automáticamente: el prospecto respondió por WhatsApp'
        };
        updatedQueue.push(updatedItem);
        patchFirestoreOutboxStatus(
          item.id,
          'cancelled',
          {
            repliedAt: nowIso,
            cancelReason: 'Detenido automáticamente: el prospecto respondió por WhatsApp'
          },
          item._projectId
        );
        continue;
      }

      if (item.status === 'dispatched' || Number(item.stepOrder) === 0) {
        const updatedItem = {
          ...item,
          status: 'replied',
          repliedAt: nowIso
        };
        updatedQueue.push(updatedItem);
        patchFirestoreOutboxStatus(item.id, 'replied', { repliedAt: nowIso }, item._projectId);
        continue;
      }
    }

    updatedQueue.push(item);
  }

  await chrome.storage.local.set({ outboxQueue: updatedQueue });
  return { cancelledFollowUps: cancelledCount };
}

// Reinyecta automáticamente content.js en todas las pestañas abiertas de WhatsApp Web, Vitality Prospecc
// cuando el usuario recarga la extensión en chrome://extensions, sin obligarlo a pulsar F5.
async function reinjectContentScriptIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({
      url: ['https://web.whatsapp.com/*', ...VITALITY_HUB_URL_PATTERNS]
    });
    for (const tab of tabs) {
      if (tab.id) {
        try {
          if (tab.url && tab.url.startsWith('https://web.whatsapp.com')) {
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              world: 'MAIN',
              files: ['main-world-bridge.js']
            }).catch(() => {});
          }
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js']
          });
        } catch (_) {}
      }
    }
  } catch (_) {}
}

// ─── Listeners de Eventos y Alarmas ──────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  await reinjectContentScriptIntoOpenTabs();
  await getDispatcherState();
  await checkWhatsAppWebConnection();
  await fetchPendingOutboxFromFirestore();
  await chrome.alarms.create(ALARM_POLL_OUTBOX, { periodInMinutes: 0.5 });
});

chrome.runtime.onStartup.addListener(async () => {
  await reinjectContentScriptIntoOpenTabs();
  await checkWhatsAppWebConnection();
  await fetchPendingOutboxFromFirestore();
  await chrome.alarms.create(ALARM_POLL_OUTBOX, { periodInMinutes: 0.5 });
});

// Respaldo de Alarma Top-Level: Garantiza que la alarma periódica esté siempre activa en MV3
try {
  chrome.alarms.get(ALARM_POLL_OUTBOX, alarm => {
    if (!alarm) {
      chrome.alarms.create(ALARM_POLL_OUTBOX, { periodInMinutes: 0.5 });
    }
  });
} catch (_) {}

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === ALARM_POLL_OUTBOX) {
    await checkWhatsAppWebConnection();
    await fetchPendingOutboxFromFirestore();
  } else if (alarm.name === ALARM_NEXT_DISPATCH) {
    await processNextOutboxItem(false);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tab.url && tab.url.startsWith('https://web.whatsapp.com') && changeInfo.status === 'complete') {
    await checkWhatsAppWebConnection(true);
    await broadcastLiveStatusSnapshot();
  }
});

chrome.tabs.onRemoved.addListener(async () => {
  await checkWhatsAppWebConnection(false);
  await broadcastLiveStatusSnapshot();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case 'TICKTOOL_GET_STATUS':
        case 'TICKTOOL_SCRAPE_CONTACTS_NOW': {
          const { connected, tab } = await checkWhatsAppWebConnection();
          let freshContacts = [];
          if (connected && tab?.id) {
            try {
              const res = await chrome.tabs.sendMessage(tab.id, { type: 'TICKTOOL_COLLECT_WA_CONTACTS' });
              if (res && Array.isArray(res.contacts) && res.contacts.length > 0) {
                freshContacts = res.contacts;
                await chrome.storage.local.set({ waContacts: res.contacts });
              }
            } catch (_) {}
          }
          const state = await getDispatcherState();
          sendResponse({
            ok: true,
            contacts: freshContacts.length > 0 ? freshContacts : state.waContacts,
            state
          });
          break;
        }

        case 'TICKTOOL_SYNC_NOW': {
          const items = await fetchPendingOutboxFromFirestore();
          const state = await getDispatcherState();
          sendResponse({ ok: true, count: items.length, state });
          break;
        }

        case 'TICKTOOL_CANCEL_ALL_CAMPAIGNS': {
          const current = await getDispatcherState();
          const queue = Array.isArray(current.outboxQueue) ? current.outboxQueue : [];
          const nowIso = new Date().toISOString();
          const purged = queue.map(item => {
            if (item && item.status === 'pending') {
              return {
                ...item,
                status: 'cancelled',
                cancelledAt: nowIso,
                cancelReason: 'Todas las campañas anuladas por el usuario'
              };
            }
            return item;
          });
          await chrome.storage.local.set({
            isPaused: true,
            nextDispatchAt: null,
            outboxQueue: purged
          });
          try {
            await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
          } catch (_) {}
          const updatedState = await getDispatcherState();
          sendResponse({ ok: true, state: updatedState });
          break;
        }

        case 'TICKTOOL_CANCEL_CAMPAIGN': {
          const targetCampaignId = String(message.campaignId || '');
          const current = await getDispatcherState();
          const queue = Array.isArray(current.outboxQueue) ? current.outboxQueue : [];
          const nowIso = new Date().toISOString();
          const purged = queue.map(item => {
            if (item && item.status === 'pending' && (!targetCampaignId || item.campaignId === targetCampaignId)) {
              return {
                ...item,
                status: 'cancelled',
                cancelledAt: nowIso,
                cancelReason: `Campaña ${targetCampaignId} anulada por el usuario`
              };
            }
            return item;
          });
          await chrome.storage.local.set({
            outboxQueue: purged
          });
          const updatedState = await getDispatcherState();
          sendResponse({ ok: true, state: updatedState });
          break;
        }

        case 'TICKTOOL_TOGGLE_PAUSE': {
          const current = await getDispatcherState();
          const nextPaused = typeof message.isPaused === 'boolean' ? message.isPaused : !current.isPaused;
          await chrome.storage.local.set({ isPaused: nextPaused });
          if (nextPaused) {
            await chrome.alarms.clear(ALARM_NEXT_DISPATCH);
            await chrome.storage.local.set({ nextDispatchAt: null });
          } else {
            await scheduleNextDispatchIfIdle(true);
          }
          const updatedState = await getDispatcherState();
          sendResponse({ ok: true, state: updatedState });
          break;
        }

        case 'TICKTOOL_DISPATCH_NEXT_NOW': {
          const result = await processNextOutboxItem(true);
          const state = await getDispatcherState();
          sendResponse({ ...result, state });
          break;
        }

        case 'TICKTOOL_RESET_DAILY_COUNT': {
          await chrome.storage.local.set({ dailyDispatchedCount: 0 });
          await scheduleNextDispatchIfIdle(true);
          const state = await getDispatcherState();
          sendResponse({ ok: true, state });
          break;
        }

        case 'TICKTOOL_SET_DAILY_LIMIT': {
          const newLimit = Math.max(1, Number(message.limit) || 100);
          await chrome.storage.local.set({ dailyLimit: newLimit });
          await scheduleNextDispatchIfIdle(true);
          const state = await getDispatcherState();
          sendResponse({ ok: true, state });
          break;
        }

        case 'TICKTOOL_PUSH_CAMPAIGN_QUEUE': {
          // Recibe cola directamente desde Vitality Prospecc o Vitality CRM (incluyendo attachments en base64)
          const incomingItems = Array.isArray(message.items) ? message.items : [];
          const current = await getDispatcherState();
          const mapById = new Map(current.outboxQueue.map(i => [i.id, i]));
          for (const item of incomingItems) {
            if (item && item.id) {
              const existing = mapById.get(item.id) || {};
              const rawAtts =
                Array.isArray(item.attachments) && item.attachments.length > 0
                  ? item.attachments
                  : existing.attachments || [];
              const lightAtts = stripHeavyAttachmentsForQueue(rawAtts, item.id);
              mapById.set(item.id, {
                ...existing,
                ...item,
                attachments: lightAtts,
                messageBody: stripAnyWatermark(item.messageBody || item.renderedMessage)
              });
            }
          }
          const merged = Array.from(mapById.values());
          await chrome.storage.local.set({
            outboxQueue: merged,
            isPaused: false,
            activeCampaignName: message.campaignName || current.activeCampaignName,
            activeCampaignId: message.campaignId || current.activeCampaignId
          });

          // Si el primer mensaje está programado para ahora (dentro de los próximos 5 seg), despacharlo de inmediato
          const nowMs = Date.now();
          const hasImmediate = incomingItems.some(
            i => i.status === 'pending' && parseScheduledTimeMs(i.scheduledFor) <= nowMs + 5000
          );
          if (hasImmediate) {
            await processNextOutboxItem(true);
          } else {
            await scheduleNextDispatchIfIdle(false);
          }
          const updatedState = await getDispatcherState();
          sendResponse({ ok: true, state: updatedState });
          break;
        }

        case 'TICKTOOL_INBOUND_REPLY': {
          const res = await handleInboundReplyDetected(message.phone, message.leadName);
          const state = await getDispatcherState();
          sendResponse({ ok: true, ...res, state });
          break;
        }

        case 'TICKTOOL_SYNC_OPERATOR_CONFIG': {
          const cfg = message.payload || message;
          const expectedPhone = normalizeDigits(cfg.expectedSenderPhone || cfg.authorizedNumber);
          const updates = {};
          if (cfg.uid !== undefined) updates.expectedSenderUid = String(cfg.uid || '');
          if (cfg.email !== undefined) updates.expectedSenderEmail = String(cfg.email || '');
          if (cfg.displayName !== undefined) updates.expectedSenderName = String(cfg.displayName || '');
          if (expectedPhone) {
            updates.expectedSenderPhone = expectedPhone;
            updates.expectedSenderDisplay = String(cfg.expectedSenderDisplay || `+${expectedPhone}`);
          }
          await chrome.storage.local.set(updates);
          await checkWhatsAppWebConnection(true);
          const state = await getDispatcherState();
          await broadcastLiveStatusSnapshot();
          sendResponse({ ok: true, state });
          break;
        }

        case 'TICKTOOL_ACCOUNT_SECURITY_ALERT': {
          await chrome.storage.local.set({ isPaused: true });
          await broadcastToVitalityHubTabs({
            type: 'VITALITY_ACCOUNT_SECURITY_ALERT',
            connectedNumber: message.connectedNumber || null,
            expectedNumber: message.expectedNumber || null,
            reason: message.reason || 'UNAUTHORIZED_ACCOUNT'
          });
          sendResponse({ ok: true });
          break;
        }

        case 'TICKTOOL_WA_HEARTBEAT': {
          const incomingContacts = Array.isArray(message.contacts) ? message.contacts : null;
          const current = await getDispatcherState();
          const detectedNumber = normalizeDigits(message.connectedNumber);
          const isLoggedIn = message.sessionLoggedIn !== undefined ? Boolean(message.sessionLoggedIn) : Boolean(detectedNumber);
          const expected = normalizeDigits(current.expectedSenderPhone);
          const isMatch = !expected || !detectedNumber || phonesMatchLast9(detectedNumber, expected);

          const updates = {
            waConnected: isLoggedIn,
            lastHeartbeatAt: Date.now()
          };
          if (detectedNumber) {
            updates.connectedNumber = detectedNumber;
            updates.accountVerification = {
              isAuthorized: isMatch,
              connectedNumber: detectedNumber,
              expectedNumber: expected || null,
              reason: isMatch ? 'AUTHORIZED' : 'UNAUTHORIZED_ACCOUNT',
              message: isMatch
                ? 'Cuenta verificada y en vivo.'
                : `Conectado con +${detectedNumber} pero tu sesión espera +${expected}.`
            };
          } else if (!isLoggedIn) {
            updates.connectedNumber = null;
          }
          if (incomingContacts && incomingContacts.length > 0) {
            updates.waContacts = incomingContacts;
          }
          await chrome.storage.local.set(updates);
          await broadcastLiveStatusSnapshot();
          const { inFlightDispatch } = await chrome.storage.local.get(['inFlightDispatch']);
          sendResponse({ ok: true, inFlightDispatch: inFlightDispatch || null });
          break;
        }

        case 'TICKTOOL_INFLIGHT_COMPLETED': {
          const completedId = message.outboxId;
          const stateBefore = await getDispatcherState();
          inFlightOutboxIdsMemory.delete(completedId);
          await chrome.storage.local.remove(['inFlightDispatch']);
          if (completedId) {
            dispatchedOutboxIdsMemory.add(completedId);
            const nowIso = new Date().toISOString();
            const matched = stateBefore.outboxQueue.find(i => i.id === completedId);
            await markLocalAndCloudStatus(completedId, 'dispatched', {
              dispatchedAt: nowIso,
              watermarkFree: true
            }, matched?._projectId || 'studio-4949838222-b0ffc');
            await chrome.storage.local.set({
              dailyDispatchedCount: stateBefore.dailyDispatchedCount + 1,
              lastDispatchedPhone: matched?.phoneDisplay || matched?.leadName || stateBefore.lastDispatchedPhone,
              lastDispatchedAt: nowIso
            });
            if (matched) {
              logConversationEntryToFirestore(matched, 'outbound').catch(() => {});
            }
          }
          await scheduleNextDispatchIfIdle(false);
          const state = await getDispatcherState();
          await broadcastLiveStatusSnapshot();
          sendResponse({ ok: true, state });
          break;
        }

        case 'TICKTOOL_URL_DISPATCH_COMPLETED': {
          const phone = normalizeDigits(message.phone);
          const last9 = phone.length >= 9 ? phone.slice(-9) : phone;
          await chrome.storage.local.remove(['inFlightDispatch']);
          if (last9) {
            const state = await getDispatcherState();
            const nowIso = new Date().toISOString();
            const matchingItem = state.outboxQueue.find(
              i => i.status === 'pending' && normalizeDigits(i.phone || i.phoneDisplay || i.phoneE164 || i.normalizedPhone).endsWith(last9)
            );
            if (matchingItem) {
              inFlightOutboxIdsMemory.delete(matchingItem.id);
              dispatchedOutboxIdsMemory.add(matchingItem.id);
              await markLocalAndCloudStatus(matchingItem.id, 'dispatched', {
                dispatchedAt: nowIso,
                watermarkFree: true
              }, matchingItem._projectId || 'studio-4949838222-b0ffc');
              await chrome.storage.local.set({
                dailyDispatchedCount: state.dailyDispatchedCount + 1,
                lastDispatchedPhone: matchingItem.phoneDisplay || `+${phone}`,
                lastDispatchedAt: nowIso
              });
              logConversationEntryToFirestore(matchingItem, 'outbound').catch(() => {});
            }
          }
          await scheduleNextDispatchIfIdle(false);
          const state = await getDispatcherState();
          await broadcastLiveStatusSnapshot();
          sendResponse({ ok: true, state });
          break;
        }

        case 'TICKTOOL_DISPATCH_FAILED': {
          const failedId = message.outboxId;
          inFlightOutboxIdsMemory.delete(failedId);
          await chrome.storage.local.remove(['inFlightDispatch']);
          if (failedId) {
            const stateBefore = await getDispatcherState();
            const matched = stateBefore.outboxQueue.find(i => i.id === failedId);
            const nowIso = new Date().toISOString();
            await markLocalAndCloudStatus(failedId, 'failed', {
              failedAt: nowIso,
              failureReason: message.reason || 'DISPATCH_ABORTED'
            }, matched?._projectId || 'studio-4949838222-b0ffc');
          }
          await scheduleNextDispatchIfIdle(false);
          const state = await getDispatcherState();
          await broadcastLiveStatusSnapshot();
          sendResponse({ ok: true, state });
          break;
        }

        case 'TICKTOOL_TEST_SEND_NOW': {
          const cleanPhone = String(message.phone || '').replace(/\D/g, '');
          const contactName = String(message.leadName || message.contactName || 'Prueba Tick Tool').trim();
          const cleanMessage = stripAnyWatermark(
            message.message || 'Hola 👋, prueba de conexión automática desde Vitality Tick Tool (Sin marca de agua).'
          );
          const itemId = message.id || `direct_${Date.now()}`;
          const rawAttachments = Array.isArray(message.attachments) ? message.attachments : [];
          const lightAttachments = stripHeavyAttachmentsForQueue(rawAttachments, itemId);
          const testItem = {
            id: itemId,
            campaignId: message.campaignId || 'direct_individual',
            campaignName: message.campaignName || 'Envío Individual Directo',
            leadName: contactName,
            phoneDisplay: cleanPhone || contactName,
            phoneE164: cleanPhone.length === 9 && cleanPhone.startsWith('9') ? `51${cleanPhone}` : cleanPhone,
            mode: message.mode || (cleanPhone ? 'PHONE_URL' : 'SEARCH_CONTACT_NAME'),
            stepOrder: 0,
            stepLabel: 'Envío Individual',
            messageBody: cleanMessage,
            renderedMessage: cleanMessage,
            attachments: lightAttachments,
            scheduledFor: message.scheduledFor || new Date().toISOString(),
            status: 'pending',
            stopOnReply: true,
            watermarkFree: true,
            operatorId: message.operatorId || ''
          };
          const current = await getDispatcherState();
          // Evitar duplicar si el mismo ID ya existe en la cola
          const filteredQueue = current.outboxQueue.filter(i => i.id !== testItem.id);
          await chrome.storage.local.set({
            outboxQueue: [testItem, ...filteredQueue],
            isPaused: false
          });
          // Registrar también en Firestore whatsapp_outbox para que aparezca en todas las vistas de Cola Outbox
          createFirestoreOutboxDoc(testItem).catch(() => {});

          const schedMs = parseScheduledTimeMs(testItem.scheduledFor);
          let result = { ok: true, scheduled: true };
          if (schedMs <= Date.now() + 3000) {
            result = await processNextOutboxItem(true);
          } else {
            await scheduleNextDispatchIfIdle(false);
          }
          const updatedState = await getDispatcherState();
          sendResponse({ ok: true, ...result, state: updatedState });
          break;
        }

        case 'TICKTOOL_SCHEDULE_INCHAT_MESSAGE': {
          const cleanPhone = String(message.phone || '').replace(/\D/g, '');
          const cleanMessage = stripAnyWatermark(message.message || '');
          const itemId = message.id || `inchat_${Date.now()}`;
          const rawAttachments = Array.isArray(message.attachments) ? message.attachments : [];
          const lightAttachments = stripHeavyAttachmentsForQueue(rawAttachments, itemId);
          const isImmediateInChat = Boolean(message.dispatchedDirectly);
          const nowIso = new Date().toISOString();
          const schedItem = {
            id: itemId,
            campaignId: 'inchat_overlay',
            campaignName: 'Envío desde WhatsApp Web Overlay',
            leadName: message.leadName || 'Chat Activo',
            phoneDisplay: cleanPhone || message.leadName || 'Chat Activo',
            phoneE164: cleanPhone.length === 9 && cleanPhone.startsWith('9') ? `51${cleanPhone}` : cleanPhone,
            mode: message.mode || (cleanPhone ? 'PHONE_URL' : 'SEARCH_CONTACT_NAME'),
            stepOrder: 0,
            stepLabel: 'Overlay WS Web',
            messageBody: cleanMessage,
            renderedMessage: cleanMessage,
            attachments: lightAttachments,
            scheduledFor: message.scheduledFor
              ? new Date(parseScheduledTimeMs(message.scheduledFor)).toISOString()
              : nowIso,
            status: isImmediateInChat ? 'dispatched' : 'pending',
            dispatchedAt: isImmediateInChat ? nowIso : null,
            stopOnReply: true,
            watermarkFree: true
          };
          if (isImmediateInChat) {
            dispatchedOutboxIdsMemory.add(itemId);
          }
          const current = await getDispatcherState();
          const filteredQueue = current.outboxQueue.filter(i => i.id !== schedItem.id);
          await chrome.storage.local.set({
            outboxQueue: [schedItem, ...filteredQueue],
            isPaused: false,
            dailyDispatchedCount: isImmediateInChat
              ? current.dailyDispatchedCount + 1
              : current.dailyDispatchedCount,
            lastDispatchedPhone: isImmediateInChat
              ? cleanPhone ? `+${cleanPhone}` : schedItem.leadName
              : current.lastDispatchedPhone,
            lastDispatchedAt: isImmediateInChat ? nowIso : current.lastDispatchedAt
          });
          // Registrar inmediatamente en Firestore whatsapp_outbox para que aparezca en la Cola Outbox de Vitality Prospecc
          await createFirestoreOutboxDoc(schedItem);

          if (!isImmediateInChat) {
            await scheduleNextDispatchIfIdle(false);
          }
          const updatedState = await getDispatcherState();
          sendResponse({ ok: true, id: itemId, state: updatedState });
          break;
        }

        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
  })();
  return true; // Respuesta asíncrona
});

