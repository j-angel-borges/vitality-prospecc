import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  getDocs,
  where
} from 'firebase/firestore';
import { db } from '@/firebase/firebaseClient';
import { LeadData } from '@/data/leadTypes';
import { LEADS_COLLECTION } from '@/services/cloudCrm';

export const CAMPAIGNS_COLLECTION = 'whatsapp_campaigns';
export const OUTBOX_COLLECTION = 'whatsapp_outbox';
export const CONVERSATIONS_COLLECTION = 'whatsapp_conversations';

export type OutboxStatus = 'pending' | 'dispatched' | 'replied' | 'cancelled' | 'failed';
export type CampaignStatus = 'active' | 'scheduled' | 'paused' | 'completed' | 'cancelled';

export interface ConversationEntry {
  id: string;
  phoneNormalized: string;
  leadId?: string;
  leadName?: string;
  direction: 'outbound' | 'inbound' | 'note';
  timestamp: number;
  channel: 'whatsapp_extension' | 'wa_me' | 'manual';
  text: string;
  campaignId?: string;
  campaignName?: string;
  senderUid?: string;
  senderEmail?: string;
  senderName?: string;
  senderPhone?: string;
  hasMedia?: boolean;
  kpiTag?: string;
}

export interface FollowUpStep {
  id: string;
  stepNumber: number;
  delayValue: number;
  delayUnit: 'minutes' | 'hours' | 'days' | 'datetime';
  delayLabel: string; // e.g. "5 min", "12 hours", "24 hours", "2 days", "custom_rel", "custom_datetime"
  delayMs: number;
  customDateTime?: string; // YYYY-MM-DDTHH:mm
  messageTemplate: string;
}

export interface WhatsAppCampaign {
  id: string;
  name: string;
  audienceSource: string; // e.g. "Prospecc", "__MANUAL__", "__ALL__"
  originTabs?: string[]; // Pestañas reales de origen de los leads incluidos
  selectedLeadIds: string[];
  initialMessage: string;
  followUps: FollowUpStep[];
  stopOnReply: boolean;
  timingMode: 'now' | 'scheduled';
  scheduledStartAt: number; // epoch ms
  jitterMinSec: number; // default 45
  jitterMaxSec: number; // default 110
  dailyBatchLimit: number; // default 35
  status: CampaignStatus;
  completedAt?: number | null;
  senderUid?: string;
  senderEmail?: string;
  senderName?: string;
  senderPhone?: string; // ej. "51942575425"
  senderDisplay?: string; // ej. "+51 942 575 425"
  totalContacts: number;
  totalMessagesQueued: number;
  stats: {
    pending: number;
    dispatched: number;
    replied: number;
    cancelled: number;
  };
  createdAt: number;
  updatedAt: number;
}

export interface WhatsAppOutboxItem {
  id: string;
  campaignId: string;
  campaignName: string;
  leadId: string;
  leadName: string;
  firstName: string;
  displayName: string;
  phone: string;
  normalizedPhone: string; // e.g. "51984549686"
  sheetTab: string;
  distrito: string;
  stepIndex: number; // 0 = initial, 1 = follow-up #1, etc.
  stepLabel: string; // "Mensaje Inicial" | "Follow-up #1 (+5 min)"
  renderedMessage: string;
  attachments?: Array<{ id?: string; name: string; type: string; size: number; dataUrl: string }>;
  stopOnReply: boolean;
  status: OutboxStatus;
  senderUid?: string;
  senderEmail?: string;
  senderName?: string;
  senderPhone?: string;
  senderDisplay?: string;
  jitterSec: number;
  batchDayIndex: number;
  scheduledFor: number; // epoch ms
  dispatchedAt?: number | null;
  repliedAt?: number | null;
  cancelledAt?: number | null;
  failedAt?: number | null;
  errorReason?: string;
  replySnippet?: string;
  createdAt: number;
  updatedAt: number;
}

const LS_CAMPAIGNS_BACKUP = 'vitality_ws_campaigns_v1';
const LS_OUTBOX_BACKUP = 'vitality_ws_outbox_v1';

/**
 * Valida y normaliza un número móvil peruano (+51 9XX XXX XXX o 9 dígitos)
 */
export function normalizePeruPhone(rawPhone?: string): {
  valid: boolean;
  digits: string;
  normalized: string;
  display: string;
} {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) {
    return { valid: false, digits: '', normalized: '', display: '' };
  }

  let localNine = digits;
  if (digits.length === 8) {
    localNine = `9${digits}`;
  } else if (digits.startsWith('51') && digits.length === 11) {
    localNine = digits.slice(2);
  } else if (digits.length > 9 && digits.endsWith(digits.slice(-9)) && digits.slice(-9).startsWith('9')) {
    localNine = digits.slice(-9);
  }

  const isValidPeruMobile = /^9\d{8}$/.test(localNine);
  const normalized = isValidPeruMobile ? `51${localNine}` : digits;
  const display = isValidPeruMobile
    ? `+51 ${localNine.slice(0, 3)} ${localNine.slice(3, 6)} ${localNine.slice(6)}`
    : rawPhone || '';

  return {
    valid: isValidPeruMobile,
    digits: localNine,
    normalized,
    display
  };
}

const PERU_KNOWN_SURNAMES = new Set([
  'romero', 'sandoval', 'abdala', 'gutierrez', 'carrasco', 'balladares', 'tello',
  'quispe', 'rodriguez', 'gonzales', 'gonzalez', 'garcia', 'perez', 'sanchez',
  'ramirez', 'torres', 'flores', 'diaz', 'vasquez', 'castro', 'morales', 'martinez',
  'lopez', 'mendoza', 'chavez', 'espinoza', 'rojas', 'alvarez', 'herrera', 'medina',
  'paredes', 'silva', 'navarro', 'salazar', 'cruz', 'reyes', 'vega', 'delgado',
  'vargas', 'rios', 'benitez', 'acosta', 'ponce', 'palacios', 'guerrero', 'avila',
  'valencia', 'castillo', 'zamora', 'prado', 'tantalean', 'caballero', 'campos'
]);

/**
 * Extrae First Name y Display Name limpios de un Lead
 * - Elimina prefijos "SR", "SRA", "SR.", "SRA.", "DON", "DOÑA", "FAMILIA"
 * - Limpia sufijos o separadores de agenda tipo "/" ("Ariadna / MmDeAntuane / Mt" -> "Ariadna")
 * - Detecta si solo se dispone de un apellido aislado ("Romero" -> "Familia Romero")
 * - Corrige inversiones de listas escolares tipo "APELLIDO NOMBRE" ("Sandoval Marina" -> "Marina")
 */
export function extractLeadNames(lead: Partial<LeadData>): {
  firstName: string;
  displayName: string;
} {
  let rawName = (lead.nombreMadre || '').trim();

  // Si contiene separador de agenda con '/', tomar solo la primera parte
  if (rawName.includes('/')) {
    rawName = rawName.split('/')[0].trim();
  }

  // Eliminar prefijos comunes de cortesía o roles
  rawName = rawName
    .replace(/^(?:sr\.?|sra\.?|señor\.?|señora\.?|don|doña|familia|dr\.?|dra\.?)\s+/i, '')
    .trim();

  if (!rawName) {
    return { firstName: 'Familia', displayName: 'Estimada Familia' };
  }

  const tokens = rawName
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

  if (tokens.length === 0) {
    return { firstName: 'Familia', displayName: 'Estimada Familia' };
  }

  // Caso 1: Solo un término (ej. "Romero", "Sandoval", "Abdala")
  if (tokens.length === 1) {
    const single = tokens[0];
    const isSurname = PERU_KNOWN_SURNAMES.has(single.toLowerCase());
    if (isSurname) {
      return {
        firstName: `Familia ${single}`,
        displayName: `Familia ${single}`
      };
    }
    return {
      firstName: single,
      displayName: single
    };
  }

  // Caso 2: Dos o más términos. Detectar si el primer término es un apellido y el segundo un nombre de pila
  // Ejemplo: "Sandoval Marina" -> firstName: "Marina", displayName: "Marina Sandoval"
  const firstLower = tokens[0].toLowerCase();
  const secondLower = tokens[1]?.toLowerCase();
  if (PERU_KNOWN_SURNAMES.has(firstLower) && secondLower && !PERU_KNOWN_SURNAMES.has(secondLower)) {
    const givenName = tokens[1];
    const surname = tokens[0];
    const rest = tokens.slice(2).join(' ');
    const reordered = rest ? `${givenName} ${rest} ${surname}` : `${givenName} ${surname}`;
    return {
      firstName: givenName,
      displayName: reordered
    };
  }

  const firstName = tokens[0];
  const formatted = tokens.join(' ');
  return {
    firstName,
    displayName: formatted
  };
}

/**
 * Reemplaza variables dinámicas {First Name}, {Display Name}, {Phone}, {Distrito}, {Origen}, {Asesor}
 * Garantiza CERO marcas de agua (sin "Powered by blueticks.co")
 */
export function renderDynamicMessage(
  template: string,
  lead: Partial<LeadData>,
  senderName?: string
): string {
  const { firstName, displayName } = extractLeadNames(lead);
  const phoneInfo = normalizePeruPhone(lead.celular);
  const distrito = (lead.distrito || 'Lima').replace(/,+$/, '').trim();
  const origen = (lead.sheetTab || 'Prospecc').replace(/\s*\(.*?\)\s*/g, '').trim();
  const asesor = (senderName || lead.salesRep || 'Vitality').trim();

  let rendered = (template || '')
    .replace(/\{First Name\}/gi, firstName)
    .replace(/\{Display Name\}/gi, displayName)
    .replace(/\{Phone\}/gi, phoneInfo.display || lead.celular || '')
    .replace(/\{Distrito\}/gi, distrito)
    .replace(/\{Origen\}/gi, origen)
    .replace(/\{Asesor\}/gi, asesor)
    .replace(/Powered by blueticks\.co/gi, '')
    .trim();

  // Limpiar espacios dobles o puntuaciones huérfanas
  rendered = rendered
    .replace(/Hola\s*,\s*/gi, 'Hola, ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return rendered;
}

/**
 * Generador de Jitter Aleatorio Anti-Baneo (por defecto entre 45,000ms y 110,000ms)
 */
export function generateJitterDelayMs(minSec = 45, maxSec = 110): number {
  const minMs = Math.max(0, minSec) * 1000;
  const maxMs = Math.max(minMs, maxSec * 1000);
  if (maxMs === 0) return 0;
  // Fórmula obligatoria anti-baneo
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

/**
 * Crea una campaña completa en `whatsapp_campaigns` y encola todos los mensajes
 * (iniciales + árbol de follow-ups) en `whatsapp_outbox` con Jitter y límite de lote diario.
 */
export async function createCampaignAndOutbox(params: {
  name: string;
  audienceSource: string;
  leads: LeadData[];
  initialMessage: string;
  followUps: FollowUpStep[];
  attachments?: Array<{ id?: string; name: string; type: string; size: number; dataUrl: string }>;
  stopOnReply: boolean;
  timingMode: 'now' | 'scheduled';
  scheduledStartAt?: number;
  jitterMinSec?: number;
  jitterMaxSec?: number;
  dailyBatchLimit?: number;
  senderUid?: string;
  senderEmail?: string;
  senderName?: string;
  senderPhone?: string;
  senderDisplay?: string;
}): Promise<{ campaign: WhatsAppCampaign; outboxItems: WhatsAppOutboxItem[] }> {
  const now = Date.now();
  const campaignId = `cmp-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const jitterMinSec = params.jitterMinSec ?? 45;
  const jitterMaxSec = params.jitterMaxSec ?? 110;
  const dailyBatchLimit = params.dailyBatchLimit ?? 35;
  const baseStartTime =
    params.timingMode === 'scheduled' && params.scheduledStartAt && params.scheduledStartAt > now
      ? params.scheduledStartAt
      : now;

  const validLeads = params.leads.filter((l) => normalizePeruPhone(l.celular).valid);
  const outboxItems: WhatsAppOutboxItem[] = [];

  let cumulativeCursorMs = baseStartTime;
  let currentDayIndex = 0;
  let messagesInCurrentDay = 0;

  validLeads.forEach((lead, idx) => {
    const phoneInfo = normalizePeruPhone(lead.celular);
    const { firstName, displayName } = extractLeadNames(lead);

    // Control de lote diario (ej. 35 mensajes/día)
    if (messagesInCurrentDay >= dailyBatchLimit) {
      currentDayIndex += 1;
      messagesInCurrentDay = 0;
      // Saltar 24h al siguiente bloque operativo
      cumulativeCursorMs = baseStartTime + currentDayIndex * 24 * 60 * 60 * 1000;
    }

    const jitterMs = idx === 0 ? 0 : generateJitterDelayMs(jitterMinSec, jitterMaxSec);
    cumulativeCursorMs += jitterMs;
    messagesInCurrentDay += 1;

    const initialScheduledFor = cumulativeCursorMs;

    // Paso 0: Mensaje Inicial
    const initialItem: WhatsAppOutboxItem = {
      id: `out-${campaignId}-${lead.id}-s0`,
      campaignId,
      campaignName: params.name,
      leadId: lead.id,
      leadName: lead.nombreMadre,
      firstName,
      displayName,
      phone: phoneInfo.display,
      normalizedPhone: phoneInfo.normalized,
      sheetTab: lead.sheetTab || 'Prospecc',
      distrito: lead.distrito || '',
      stepIndex: 0,
      stepLabel: 'Mensaje Inicial',
      renderedMessage: renderDynamicMessage(params.initialMessage, lead, params.senderName),
      attachments: Array.isArray(params.attachments) ? params.attachments : [],
      stopOnReply: params.stopOnReply,
      status: 'pending',
      senderUid: params.senderUid || '',
      senderEmail: params.senderEmail || '',
      senderName: params.senderName || '',
      senderPhone: params.senderPhone || '',
      senderDisplay: params.senderDisplay || '',
      jitterSec: Math.round(jitterMs / 1000),
      batchDayIndex: currentDayIndex + 1,
      scheduledFor: initialScheduledFor,
      dispatchedAt: null,
      repliedAt: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now
    };
    outboxItems.push(initialItem);

    // Pasos 1..N: Árbol de Follow-ups encadenados
    let previousStepTime = initialScheduledFor;
    params.followUps.forEach((fu, fIdx) => {
      let followUpScheduledFor: number;
      let followUpJitterMs = 0;
      let humanLabel = fu.delayLabel;

      if ((fu.delayLabel === 'custom_datetime' || fu.delayUnit === 'datetime') && fu.customDateTime) {
        const parsed = new Date(fu.customDateTime).getTime();
        const leadOffsetMs = Math.max(0, initialScheduledFor - baseStartTime);
        followUpScheduledFor = !isNaN(parsed) ? parsed + leadOffsetMs : previousStepTime + 5 * 60 * 1000;
        followUpJitterMs = 0;
        humanLabel = !isNaN(parsed)
          ? new Date(parsed).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
          : fu.customDateTime;
      } else {
        const isShortExactDelay = fu.delayMs <= 30 * 60 * 1000;
        followUpJitterMs = isShortExactDelay ? 0 : generateJitterDelayMs(jitterMinSec, jitterMaxSec);
        followUpScheduledFor = previousStepTime + fu.delayMs + followUpJitterMs;
        if (fu.delayLabel === 'custom_rel') {
          const uLabel = fu.delayUnit === 'minutes' ? 'min' : fu.delayUnit === 'days' ? 'días' : 'h';
          humanLabel = `+${fu.delayValue} ${uLabel}`;
        } else {
          humanLabel = `+${fu.delayLabel}`;
        }
      }
      previousStepTime = followUpScheduledFor;

      const followUpItem: WhatsAppOutboxItem = {
        id: `out-${campaignId}-${lead.id}-s${fIdx + 1}`,
        campaignId,
        campaignName: params.name,
        leadId: lead.id,
        leadName: lead.nombreMadre,
        firstName,
        displayName,
        phone: phoneInfo.display,
        normalizedPhone: phoneInfo.normalized,
        sheetTab: lead.sheetTab || 'Prospecc',
        distrito: lead.distrito || '',
        stepIndex: fIdx + 1,
        stepLabel: `Follow-up #${fIdx + 1} (${humanLabel})`,
        renderedMessage: renderDynamicMessage(fu.messageTemplate, lead, params.senderName),
        stopOnReply: params.stopOnReply,
        status: 'pending',
        senderUid: params.senderUid || '',
        senderEmail: params.senderEmail || '',
        senderName: params.senderName || '',
        senderPhone: params.senderPhone || '',
        senderDisplay: params.senderDisplay || '',
        jitterSec: Math.round(followUpJitterMs / 1000),
        batchDayIndex: currentDayIndex + 1,
        scheduledFor: followUpScheduledFor,
        dispatchedAt: null,
        repliedAt: null,
        cancelledAt: null,
        createdAt: now,
        updatedAt: now
      };
      outboxItems.push(followUpItem);
    });
  });

  const originTabs = Array.from(
    new Set(validLeads.map((l) => String(l.sheetTab || '').trim() || 'Prospecc'))
  );

  const campaign: WhatsAppCampaign = {
    id: campaignId,
    name: params.name,
    audienceSource: params.audienceSource,
    originTabs,
    selectedLeadIds: validLeads.map((l) => l.id),
    initialMessage: params.initialMessage,
    followUps: params.followUps,
    stopOnReply: params.stopOnReply,
    timingMode: params.timingMode,
    scheduledStartAt: baseStartTime,
    jitterMinSec,
    jitterMaxSec,
    dailyBatchLimit,
    status: params.timingMode === 'scheduled' && baseStartTime > now + 60000 ? 'scheduled' : 'active',
    completedAt: null,
    senderUid: params.senderUid || '',
    senderEmail: params.senderEmail || '',
    senderName: params.senderName || '',
    senderPhone: params.senderPhone || '',
    senderDisplay: params.senderDisplay || '',
    totalContacts: validLeads.length,
    totalMessagesQueued: outboxItems.length,
    stats: {
      pending: outboxItems.length,
      dispatched: 0,
      replied: 0,
      cancelled: 0
    },
    createdAt: now,
    updatedAt: now
  };

  // Respaldo inmediato en localStorage
  try {
    const prevCampaigns: WhatsAppCampaign[] = JSON.parse(localStorage.getItem(LS_CAMPAIGNS_BACKUP) || '[]');
    localStorage.setItem(LS_CAMPAIGNS_BACKUP, JSON.stringify([campaign, ...prevCampaigns]));
    const prevOutbox: WhatsAppOutboxItem[] = JSON.parse(localStorage.getItem(LS_OUTBOX_BACKUP) || '[]');
    localStorage.setItem(LS_OUTBOX_BACKUP, JSON.stringify([...outboxItems, ...prevOutbox]));
  } catch (e) {}

  // Persistir en Firestore: colección `whatsapp_campaigns` y `whatsapp_outbox`
  try {
    await setDoc(doc(db, CAMPAIGNS_COLLECTION, campaign.id), campaign, { merge: true });
    await Promise.all(
      outboxItems.map((item) => setDoc(doc(db, OUTBOX_COLLECTION, item.id), item, { merge: true }))
    );
    // Estampar trazabilidad de campaña en los leads del CRM (no bloqueante)
    Promise.all(
      validLeads.map((lead) =>
        setDoc(
          doc(db, LEADS_COLLECTION, lead.id),
          {
            lastCampaignId: campaign.id,
            lastCampaignName: campaign.name,
            lastCampaignStatus: campaign.status,
            lastCampaignAt: now,
            whatsappContactedAt: now
          },
          { merge: true }
        ).catch(() => {})
      )
    ).catch(() => {});
  } catch (err) {
    console.warn('Error guardando campaña en Firestore (guardado en caché local):', err);
  }

  return { campaign, outboxItems };
}

/**
 * Suscripción en tiempo real a `whatsapp_campaigns`
 */
export function subscribeToCampaigns(onUpdate: (campaigns: WhatsAppCampaign[]) => void): () => void {
  const q = query(collection(db, CAMPAIGNS_COLLECTION));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: WhatsAppCampaign[] = [];
      snapshot.forEach((docSnap) => {
        list.push({ ...(docSnap.data() as WhatsAppCampaign), id: docSnap.id });
      });
      // Protección anti-pérdida: si Firestore viene vacío pero hay respaldo local, resincronizar
      if (list.length === 0) {
        try {
          const backup = JSON.parse(localStorage.getItem(LS_CAMPAIGNS_BACKUP) || '[]');
          if (backup.length > 0) {
            backup.forEach((c: any) => {
              setDoc(doc(db, CAMPAIGNS_COLLECTION, c.id), c, { merge: true }).catch(() => {});
            });
            onUpdate(backup);
            return;
          }
        } catch (e) {}
      }

      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      try {
        localStorage.setItem(LS_CAMPAIGNS_BACKUP, JSON.stringify(list));
      } catch (e) {}
      onUpdate(list);
    },
    () => {
      try {
        const backup = JSON.parse(localStorage.getItem(LS_CAMPAIGNS_BACKUP) || '[]');
        onUpdate(backup);
      } catch {
        onUpdate([]);
      }
    }
  );
}

/**
 * Suscripción en tiempo real a `whatsapp_outbox`
 */
export function subscribeToOutbox(onUpdate: (items: WhatsAppOutboxItem[]) => void): () => void {
  const q = query(collection(db, OUTBOX_COLLECTION));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: WhatsAppOutboxItem[] = [];
      snapshot.forEach((docSnap) => {
        list.push({ ...(docSnap.data() as WhatsAppOutboxItem), id: docSnap.id });
      });
      // Protección anti-pérdida: si Firestore viene vacío pero hay respaldo local con mensajes, resincronizar
      if (list.length === 0) {
        try {
          const backup = JSON.parse(localStorage.getItem(LS_OUTBOX_BACKUP) || '[]');
          if (backup.length > 0) {
            backup.forEach((item: any) => {
              setDoc(doc(db, OUTBOX_COLLECTION, item.id), item, { merge: true }).catch(() => {});
            });
            onUpdate(backup);
            return;
          }
        } catch (e) {}
      }

      list.sort((a, b) => (a.scheduledFor || 0) - (b.scheduledFor || 0));
      try {
        localStorage.setItem(LS_OUTBOX_BACKUP, JSON.stringify(list));
      } catch (e) {}
      onUpdate(list);
    },
    () => {
      try {
        const backup = JSON.parse(localStorage.getItem(LS_OUTBOX_BACKUP) || '[]');
        onUpdate(backup);
      } catch {
        onUpdate([]);
      }
    }
  );
}

/**
 * Actualiza el estado de un mensaje en `whatsapp_outbox` (pending | dispatched | replied | cancelled)
 */
export async function updateOutboxItemStatus(
  itemId: string,
  status: OutboxStatus,
  extra: Partial<WhatsAppOutboxItem> = {}
): Promise<void> {
  const now = Date.now();
  const payload: Partial<WhatsAppOutboxItem> = {
    status,
    updatedAt: now,
    ...extra
  };
  if (status === 'dispatched') payload.dispatchedAt = now;
  if (status === 'replied') payload.repliedAt = now;
  if (status === 'cancelled') payload.cancelledAt = now;

  try {
    await setDoc(doc(db, OUTBOX_COLLECTION, itemId), payload, { merge: true });
  } catch (err) {
    console.warn('Error actualizando item en whatsapp_outbox:', err);
  }
}

/**
 * Trigger de Parada (Detector de Interrupción Inbound):
 * Cuando el prospecto responde, marca su mensaje como `replied` y aborta (`cancelled`)
 * cualquier follow-up pendiente programado para ese número o lead.
 */
export async function handleInboundProspectReply(
  normalizedPhoneOrLeadId: string,
  replySnippet = 'Respuesta entrante detectada en WhatsApp Web'
): Promise<{ repliedCount: number; cancelledFollowUps: number }> {
  const now = Date.now();
  let repliedCount = 0;
  let cancelledFollowUps = 0;

  try {
    const snap = await getDocs(collection(db, OUTBOX_COLLECTION));
    const updates: Promise<void>[] = [];
    const repliedLeadIds = new Set<string>();

    snap.forEach((docSnap) => {
      const item = docSnap.data() as WhatsAppOutboxItem;
      const matches =
        item.normalizedPhone === normalizedPhoneOrLeadId.replace(/\D/g, '') ||
        item.leadId === normalizedPhoneOrLeadId;

      if (!matches) return;

      if (item.status === 'dispatched') {
        repliedCount += 1;
        if (item.leadId) repliedLeadIds.add(item.leadId);
        updates.push(
          setDoc(
            doc(db, OUTBOX_COLLECTION, docSnap.id),
            {
              status: 'replied',
              repliedAt: now,
              replySnippet,
              updatedAt: now
            },
            { merge: true }
          )
        );
      } else if (item.status === 'pending' && item.stopOnReply !== false) {
        cancelledFollowUps += 1;
        updates.push(
          setDoc(
            doc(db, OUTBOX_COLLECTION, docSnap.id),
            {
              status: 'cancelled',
              cancelledAt: now,
              replySnippet: 'Follow-up abortado automáticamente porque el prospecto respondió',
              updatedAt: now
            },
            { merge: true }
          )
        );
      }
    });

    repliedLeadIds.forEach((leadId) => {
      updates.push(
        setDoc(
          doc(db, LEADS_COLLECTION, leadId),
          {
            whatsappReplyStatus: 'replied',
            whatsappRepliedAt: now
          },
          { merge: true }
        )
      );
    });

    await Promise.all(updates);
  } catch (err) {
    console.warn('Error procesando interrupción Inbound en Firestore:', err);
  }

  return { repliedCount, cancelledFollowUps };
}

/**
 * Sincroniza manualmente desde el Spread si un lead contestó o no contestó por WhatsApp
 * tanto en la colección de leads de Vitality como en sus items de `whatsapp_outbox`.
 */
export async function syncLeadWhatsAppReplyStatus(
  leadId: string,
  normalizedPhone: string,
  replyStatus: 'replied' | 'not_replied'
): Promise<void> {
  const now = Date.now();
  const updates: Promise<void>[] = [];

  if (leadId) {
    updates.push(
      setDoc(
        doc(db, LEADS_COLLECTION, leadId),
        {
          whatsappReplyStatus: replyStatus,
          whatsappRepliedAt: replyStatus === 'replied' ? now : null
        },
        { merge: true }
      )
    );
  }

  try {
    const snap = await getDocs(collection(db, OUTBOX_COLLECTION));
    const cleanPhone = normalizedPhone.replace(/\D/g, '');
    snap.forEach((docSnap) => {
      const item = docSnap.data() as WhatsAppOutboxItem;
      const matches =
        (leadId && item.leadId === leadId) ||
        (cleanPhone && item.normalizedPhone === cleanPhone);
      if (!matches) return;

      if (replyStatus === 'replied' && (item.status === 'dispatched' || item.status === 'pending')) {
        updates.push(
          setDoc(
            doc(db, OUTBOX_COLLECTION, docSnap.id),
            {
              status: item.status === 'dispatched' ? 'replied' : 'cancelled',
              repliedAt: item.status === 'dispatched' ? now : item.repliedAt || null,
              cancelledAt: item.status === 'pending' ? now : item.cancelledAt || null,
              replySnippet:
                item.status === 'dispatched'
                  ? 'Marcado manualmente como Contestó desde Spread'
                  : 'Follow-up cancelado porque el lead contestó',
              updatedAt: now
            },
            { merge: true }
          )
        );
      } else if (replyStatus === 'not_replied' && item.status === 'replied') {
        updates.push(
          setDoc(
            doc(db, OUTBOX_COLLECTION, docSnap.id),
            {
              status: 'dispatched',
              repliedAt: null,
              updatedAt: now
            },
            { merge: true }
          )
        );
      }
    });
  } catch (err) {
    console.warn('Error sincronizando whatsapp_outbox en syncLeadWhatsAppReplyStatus:', err);
  }

  await Promise.all(updates).catch((err) =>
    console.warn('Error en syncLeadWhatsAppReplyStatus:', err)
  );
}

/**
 * Pausa, reanuda, completa o anula una campaña y sincroniza la extensión y los mensajes outbox
 */
export async function toggleCampaignStatus(campaignId: string, nextStatus: CampaignStatus): Promise<void> {
  try {
    const now = Date.now();
    await setDoc(
      doc(db, CAMPAIGNS_COLLECTION, campaignId),
      {
        status: nextStatus,
        ...(nextStatus === 'completed' ? { completedAt: now } : {}),
        updatedAt: now
      },
      { merge: true }
    );

    if (nextStatus === 'paused') {
      try {
        const snap = await getDocs(
          query(collection(db, OUTBOX_COLLECTION), where('campaignId', '==', campaignId))
        );
        const updates: Promise<void>[] = [];
        const pausedItems: WhatsAppOutboxItem[] = [];
        snap.forEach((d) => {
          const item = { ...(d.data() as WhatsAppOutboxItem), id: d.id };
          if (item.status === 'pending') {
            pausedItems.push({ ...item, campaignStatus: 'paused' } as any);
            updates.push(
              setDoc(
                doc(db, OUTBOX_COLLECTION, d.id),
                { campaignStatus: 'paused', updatedAt: now },
                { merge: true }
              )
            );
          }
        });
        await Promise.all(updates);
        if (typeof window !== 'undefined' && pausedItems.length > 0) {
          window.postMessage(
            {
              type: 'VITALITY_TICKTOOL_PUSH_QUEUE',
              items: pausedItems,
              campaignId,
              payload: { items: pausedItems, campaignId }
            },
            '*'
          );
        }
      } catch (errSnap) {
        console.warn('Error pausando items de outbox para campaña:', errSnap);
      }
    } else if (nextStatus === 'active') {
      try {
        const snap = await getDocs(
          query(collection(db, OUTBOX_COLLECTION), where('campaignId', '==', campaignId))
        );
        const updates: Promise<void>[] = [];
        const resumedItems: WhatsAppOutboxItem[] = [];
        snap.forEach((d) => {
          const item = { ...(d.data() as WhatsAppOutboxItem), id: d.id };
          if (item.status === 'pending') {
            resumedItems.push({ ...item, campaignStatus: 'active' } as any);
            updates.push(
              setDoc(
                doc(db, OUTBOX_COLLECTION, d.id),
                { campaignStatus: 'active', updatedAt: now },
                { merge: true }
              )
            );
          }
        });
        await Promise.all(updates);
        if (typeof window !== 'undefined') {
          window.postMessage(
            {
              type: 'VITALITY_TICKTOOL_PUSH_QUEUE',
              items: resumedItems,
              campaignId,
              isPaused: false,
              dispatchImmediately: true,
              payload: {
                items: resumedItems,
                campaignId,
                isPaused: false,
                dispatchImmediately: true
              }
            },
            '*'
          );
          window.postMessage({ type: 'VITALITY_TICKTOOL_TOGGLE_PAUSE', isPaused: false }, '*');
        }
      } catch (errSnap) {
        console.warn('Error reanudando items de outbox:', errSnap);
      }
    } else if (nextStatus === 'cancelled') {
      if (typeof window !== 'undefined') {
        window.postMessage({ type: 'VITALITY_TICKTOOL_CANCEL_CAMPAIGN', campaignId }, '*');
      }
      try {
        const snap = await getDocs(
          query(collection(db, OUTBOX_COLLECTION), where('campaignId', '==', campaignId))
        );
        const updates: Promise<void>[] = [];
        snap.forEach((d) => {
          const item = d.data() as WhatsAppOutboxItem;
          if (item.status === 'pending') {
            updates.push(
              setDoc(
                doc(db, OUTBOX_COLLECTION, d.id),
                {
                  status: 'cancelled',
                  campaignStatus: 'cancelled',
                  cancelledAt: now,
                  replySnippet: 'Campaña anulada por el usuario',
                  updatedAt: now
                },
                { merge: true }
              )
            );
          }
        });
        await Promise.all(updates);
      } catch (errSnap) {
        console.warn('Error cancelando items de outbox para campaña:', errSnap);
      }
    }
  } catch (err) {
    console.warn('Error cambiando estado de campaña:', err);
  }
}

/**
 * Parada de Emergencia: Pausa y anula TODAS las campañas activas/programadas,
 * cancela todos los mensajes pendientes en cola y congela la extensión de Chrome.
 */
export async function cancelAllCampaignsAndHaltDispatcher(): Promise<{
  cancelledCampaigns: number;
  cancelledItems: number;
}> {
  let cancelledCampaigns = 0;
  let cancelledItems = 0;
  const now = Date.now();

  try {
    if (typeof window !== 'undefined') {
      window.postMessage({ type: 'VITALITY_TICKTOOL_TOGGLE_PAUSE', isPaused: true }, '*');
      window.postMessage({ type: 'VITALITY_TICKTOOL_CANCEL_ALL' }, '*');
    }

    const campSnap = await getDocs(collection(db, CAMPAIGNS_COLLECTION));
    const campUpdates: Promise<void>[] = [];
    campSnap.forEach((d) => {
      const camp = d.data() as WhatsAppCampaign;
      if (camp.status === 'active' || camp.status === 'scheduled') {
        cancelledCampaigns++;
        campUpdates.push(
          setDoc(
            doc(db, CAMPAIGNS_COLLECTION, d.id),
            { status: 'paused', updatedAt: now },
            { merge: true }
          )
        );
      }
    });
    await Promise.all(campUpdates);

    const outboxSnap = await getDocs(collection(db, OUTBOX_COLLECTION));
    const outboxUpdates: Promise<void>[] = [];
    outboxSnap.forEach((d) => {
      const item = d.data() as WhatsAppOutboxItem;
      if (item.status === 'pending') {
        cancelledItems++;
        outboxUpdates.push(
          setDoc(
            doc(db, OUTBOX_COLLECTION, d.id),
            {
              status: 'cancelled',
              cancelledAt: now,
              replySnippet: 'Campaña anulada por el usuario (Parada de Emergencia)',
              updatedAt: now
            },
            { merge: true }
          )
        );
      }
    });
    await Promise.all(outboxUpdates);

    try {
      localStorage.removeItem(LS_OUTBOX_BACKUP);
    } catch (_) {}
  } catch (err) {
    console.warn('Error en parada de emergencia de campañas:', err);
  }

  return { cancelledCampaigns, cancelledItems };
}

/**
 * Elimina una campaña y sus mensajes pendientes de la cola
 */
export async function deleteCampaignAndOutbox(campaignId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, CAMPAIGNS_COLLECTION, campaignId));
    const snap = await getDocs(query(collection(db, OUTBOX_COLLECTION), where('campaignId', '==', campaignId)));
    const deletions: Promise<void>[] = [];
    snap.forEach((d) => deletions.push(deleteDoc(doc(db, OUTBOX_COLLECTION, d.id))));
    await Promise.all(deletions);
  } catch (err) {
    console.warn('Error eliminando campaña:', err);
  }
}

/**
 * Elimina un mensaje individual de la cola outbox en Firestore
 */
export async function deleteOutboxItem(outboxId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, OUTBOX_COLLECTION, outboxId));
  } catch (err) {
    console.warn('Error eliminando mensaje individual de outbox:', err);
  }
}

/**
 * Elimina múltiples mensajes de la cola outbox en Firestore
 */
export async function deleteMultipleOutboxItems(outboxIds: string[]): Promise<void> {
  try {
    const deletions = outboxIds.map((id) => deleteDoc(doc(db, OUTBOX_COLLECTION, id)));
    await Promise.all(deletions);
  } catch (err) {
    console.warn('Error eliminando múltiples mensajes de outbox:', err);
  }
}

/**
 * Suscripción cronológica al historial canónico de conversaciones de un contacto
 * (preserva el contexto aunque expiren los mensajes temporales de WhatsApp)
 */
export function subscribeToContactConversations(
  phoneNormalized: string,
  onUpdate: (entries: ConversationEntry[]) => void
): () => void {
  const cleanPhone = String(phoneNormalized || '').replace(/\D/g, '');
  if (!cleanPhone) {
    onUpdate([]);
    return () => {};
  }
  const q = query(
    collection(db, CONVERSATIONS_COLLECTION),
    where('phoneNormalized', '==', cleanPhone)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: ConversationEntry[] = [];
      snapshot.forEach((docSnap) => {
        list.push({ ...(docSnap.data() as ConversationEntry), id: docSnap.id });
      });
      list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      onUpdate(list);
    },
    () => {
      onUpdate([]);
    }
  );
}

/**
 * Agrega un evento canónico al historial de conversación de un contacto en Firestore
 */
export async function addContactConversationEntry(
  entry: Omit<ConversationEntry, 'id'> & { id?: string }
): Promise<ConversationEntry> {
  const cleanPhone = String(entry.phoneNormalized || '').replace(/\D/g, '');
  const id = entry.id || `conv-${cleanPhone}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const fullEntry: ConversationEntry = {
    ...entry,
    id,
    phoneNormalized: cleanPhone,
    timestamp: entry.timestamp || Date.now()
  };
  try {
    await setDoc(doc(db, CONVERSATIONS_COLLECTION, id), fullEntry, { merge: true });
  } catch (err) {
    console.warn('Error guardando entrada en whatsapp_conversations:', err);
  }
  return fullEntry;
}

/**
 * Elimina una entrada puntual del historial de conversaciones
 */
export async function deleteContactConversationEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, CONVERSATIONS_COLLECTION, entryId));
  } catch (err) {
    console.warn('Error eliminando entrada de conversación:', err);
  }
}
