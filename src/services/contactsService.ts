/**
 * Servicio completo de Contactos para Vitality ERP:
 * - Lectura y escritura directa vía Google People API (con etiquetas/grupos y control de duplicados)
 * - Exportación vCard 3.0 (.vcf) nativa para iPhone (iOS), iPad, macOS e iCloud
 * - Exportación CSV compatible con Google Contacts
 */

import { LeadData } from '@/data/leadTypes';

export interface GoogleContact {
  resourceName: string;
  name: string;
  phoneRaw: string;
  phoneNormalized: string; // últimos 9 dígitos
}

export interface GoogleContactGroup {
  resourceName: string;
  name: string;
  formattedName?: string;
  groupType?: string;
  memberCount?: number;
}

export type AffixPosition = 'none' | 'prefix' | 'suffix' | 'both';
export type DuplicatePolicy = 'skip' | 'label_only' | 'create_anyway';

export interface ContactFormatOptions {
  affixPosition: AffixPosition;
  prefix: string;
  suffix: string;
  titleCase: boolean;
  formatPeruPhone: boolean;
  includeNotes: boolean;
  labelName: string;
  includeOrgInVCard?: boolean;
}

export interface FormattedLeadContact {
  leadId: string;
  displayName: string;
  givenName: string;
  middleName: string;
  familyName: string;
  phoneFormatted: string;
  phoneNormalized: string;
  notes: string;
  label: string;
  organization: string;
}

export interface SaveToGoogleProgress {
  processed: number;
  total: number;
  created: number;
  skipped: number;
  labeledExisting: number;
  failed: number;
  currentName: string;
}

export interface SaveToGoogleResult {
  total: number;
  created: number;
  skipped: number;
  labeledExisting: number;
  failed: number;
  groupName: string;
  groupResourceName?: string;
  errors: Array<{ leadId: string; name: string; reason: string }>;
}

export type PeopleApiErrorCode =
  | 'UNAUTHORIZED'
  | 'INSUFFICIENT_SCOPE'
  | 'API_DISABLED'
  | 'RATE_LIMIT'
  | 'API_ERROR';

export class GoogleContactsApiError extends Error {
  status: number;
  code: PeopleApiErrorCode;

  constructor(message: string, status: number, code: PeopleApiErrorCode) {
    super(message);
    this.name = 'GoogleContactsApiError';
    this.status = status;
    this.code = code;
  }
}

export const LS_CONTACTS_CACHE = 'vitality_google_contacts_cache_v1';
export const LS_CONTACTS_TIMESTAMP = 'vitality_google_contacts_timestamp_v1';

const LOWERCASE_NAME_PARTICLES = new Set([
  'de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'do', 'dos'
]);

/**
 * Normaliza cualquier formato de teléfono a los últimos 9 dígitos
 */
export function normalizePhone(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 8) {
    return `9${digits}`;
  }
  if (digits.length >= 9) {
    return digits.slice(-9);
  }
  return digits;
}

/**
 * Normaliza un nombre a Title Case limpio para Google Contacts / iOS Contacts.
 */
export function formatContactTitleCase(text?: string | null): string {
  if (!text) return '';
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean || /^[-_.]+$/.test(clean)) return '';

  return clean
    .split(' ')
    .map((word, idx) => {
      const lower = word.toLocaleLowerCase('es-PE');
      if (idx > 0 && LOWERCASE_NAME_PARTICLES.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toLocaleUpperCase('es-PE') + lower.slice(1);
    })
    .join(' ');
}

/**
 * Formatea teléfonos peruanos al estándar internacional "+51 9XX XXX XXX"
 */
export function formatPeruPhoneForContacts(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8) {
    const local = `9${digits}`;
    return `+51 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6, 9)}`;
  }
  if (digits.length === 9 && digits.startsWith('9')) {
    return `+51 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`;
  }
  if (digits.length === 11 && digits.startsWith('519')) {
    const local = digits.slice(2);
    return `+51 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6, 9)}`;
  }
  if (digits.length > 0) {
    return `+${digits}`;
  }
  return raw.trim();
}

export function splitBaseName(fullName: string): { first: string; middle: string; last: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: '', middle: '', last: '' };
  if (parts.length === 1) return { first: parts[0], middle: '', last: '' };
  if (parts.length === 2) return { first: parts[0], middle: '', last: parts[1] };
  if (parts.length === 3) return { first: parts[0], middle: '', last: `${parts[1]} ${parts[2]}` };
  return {
    first: `${parts[0]} ${parts[1]}`,
    middle: '',
    last: parts.slice(2).join(' ')
  };
}

function joinClean(a: string, b: string): string {
  const left = a.trim();
  const right = b.trim();
  if (!left) return right;
  if (!right) return left;
  return `${left} ${right}`;
}

export function buildLeadNotesForContacts(lead: LeadData): string {
  const lines: string[] = [];
  if (lead.observaciones?.trim()) lines.push(lead.observaciones.trim());
  if (lead.distrito?.trim()) lines.push(`Distrito: ${lead.distrito.trim()}`);
  if (lead.gestCall?.trim()) lines.push(`Gestión: ${lead.gestCall.trim()}`);
  if (lead.obserCalls?.trim()) lines.push(`Obs. Llamada: ${lead.obserCalls.trim()}`);
  if (lead.salesRep?.trim()) lines.push(`Asesor: ${lead.salesRep.trim()}`);
  if (lead.tipoLead?.trim()) lines.push(`Línea: ${lead.tipoLead === 'rec' ? 'Reclutamiento' : 'Clientes'}`);
  if (lead.timestamp?.trim()) lines.push(`Fecha CRM: ${lead.timestamp.trim()}`);
  return lines.join('\n');
}

/**
 * Formatea un lead de Vitality aplicando prefijo, sufijo, posición, Title Case, teléfono +51 y notas.
 */
export function formatLeadForContacts(
  lead: LeadData,
  options: ContactFormatOptions
): FormattedLeadContact {
  const label = (options.labelName || lead.sheetTab || 'Vitality CRM').trim();
  const rawPhone = (lead.celular || '').trim();
  const phoneNormalized = normalizePhone(rawPhone);
  const phoneFormatted = options.formatPeruPhone
    ? formatPeruPhoneForContacts(rawPhone)
    : rawPhone;

  // Compatible con nombreMadre y también si existe apellido separado
  const combinedRaw = [lead.nombreMadre || '', lead.apellido && !(lead.nombreMadre || '').includes(lead.apellido) ? lead.apellido : '']
    .join(' ')
    .trim()
    .replace(/\s+/g, ' ');
  const isEmptyPlaceholderName = !combinedRaw || /^[-_.]+$/.test(combinedRaw);
  const baseName = isEmptyPlaceholderName
    ? `Prospecto ${label} ${phoneNormalized || lead.id}`.trim()
    : options.titleCase
      ? formatContactTitleCase(combinedRaw)
      : combinedRaw;

  const activePrefix =
    options.affixPosition === 'prefix' || options.affixPosition === 'both'
      ? options.prefix.trim()
      : '';
  const activeSuffix =
    options.affixPosition === 'suffix' || options.affixPosition === 'both'
      ? options.suffix.trim()
      : '';

  const baseParts = splitBaseName(baseName);
  const givenName = activePrefix ? joinClean(activePrefix, baseParts.first) : baseParts.first;
  const middleName = baseParts.middle;
  let familyName = baseParts.last;

  if (activeSuffix) {
    familyName = familyName ? joinClean(familyName, activeSuffix) : activeSuffix;
  }

  const displayName = [givenName, middleName, familyName].filter(Boolean).join(' ');
  const notes = options.includeNotes ? buildLeadNotesForContacts(lead) : '';

  return {
    leadId: lead.id,
    displayName,
    givenName,
    middleName,
    familyName,
    phoneFormatted,
    phoneNormalized,
    notes,
    label,
    organization: options.includeOrgInVCard ? label : ''
  };
}

/**
 * Obtener contactos cacheados en localStorage
 */
export function getCachedContacts(): GoogleContact[] {
  try {
    const raw = localStorage.getItem(LS_CONTACTS_CACHE);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {}
  return [];
}

/**
 * Guardar contactos en caché
 */
export function setCachedContacts(contacts: GoogleContact[]) {
  try {
    localStorage.setItem(LS_CONTACTS_CACHE, JSON.stringify(contacts));
    localStorage.setItem(LS_CONTACTS_TIMESTAMP, String(Date.now()));
  } catch {}
}

function classifyPeopleApiError(status: number, bodyText: string): GoogleContactsApiError {
  const lower = bodyText.toLowerCase();
  if (status === 401) {
    return new GoogleContactsApiError(
      'Tu sesión de Google expiró (401). Haz clic en "Renovar permiso de Google" para continuar.',
      401,
      'UNAUTHORIZED'
    );
  }
  if (
    status === 403 &&
    (lower.includes('service_disabled') ||
      lower.includes('has not been used in project') ||
      lower.includes('is disabled'))
  ) {
    return new GoogleContactsApiError(
      'Google People API (people.googleapis.com) aún no está habilitada en el proyecto GCP de Vitality (studio-4949838222-b0ffc).',
      403,
      'API_DISABLED'
    );
  }
  if (
    status === 403 &&
    (lower.includes('insufficient') ||
      lower.includes('scope') ||
      lower.includes('permission') ||
      lower.includes('access_denied'))
  ) {
    return new GoogleContactsApiError(
      'Tu sesión actual necesita permiso de escritura en Google Contacts. Haz clic en "Renovar permiso de Google" y marca la casilla de Contactos.',
      403,
      'INSUFFICIENT_SCOPE'
    );
  }
  if (status === 429) {
    return new GoogleContactsApiError(
      'Límite temporal de solicitudes de Google People API alcanzado (429). Intenta nuevamente en unos segundos.',
      429,
      'RATE_LIMIT'
    );
  }
  return new GoogleContactsApiError(
    `Google People API (${status}): ${bodyText.slice(0, 220)}`,
    status,
    'API_ERROR'
  );
}

/**
 * Consultar contactos desde Google People API con el access token de OAuth
 */
export async function fetchGoogleContacts(accessToken: string): Promise<GoogleContact[]> {
  const contacts: GoogleContact[] = [];
  let pageToken: string | undefined = undefined;

  try {
    do {
      const url = new URL('https://people.googleapis.com/v1/people/me/connections');
      url.searchParams.set('personFields', 'names,phoneNumbers');
      url.searchParams.set('pageSize', '1000');
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const res = await fetch(url.toString(), {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json'
        }
      });

      if (!res.ok) {
        const errorText = await res.text();
        console.error('Google People API HTTP error:', res.status, errorText);
        throw classifyPeopleApiError(res.status, errorText);
      }

      const data = await res.json();
      const connections = data.connections || [];

      for (const person of connections) {
        const name = person.names?.[0]?.displayName || 'Sin Nombre';
        const phones = person.phoneNumbers || [];
        for (const p of phones) {
          const raw = p.value || '';
          const norm = normalizePhone(raw);
          if (norm && norm.length >= 7) {
            contacts.push({
              resourceName: person.resourceName || '',
              name,
              phoneRaw: raw,
              phoneNormalized: norm
            });
          }
        }
      }

      pageToken = data.nextPageToken;
    } while (pageToken);

    setCachedContacts(contacts);
    return contacts;
  } catch (err: any) {
    console.error('Error fetching google contacts:', err);
    throw err;
  }
}

/**
 * Crea un mapa indexado de contactos por los últimos 9 dígitos para O(1) lookups
 */
export function createContactsMap(contacts: GoogleContact[]): Map<string, GoogleContact> {
  const map = new Map<string, GoogleContact>();
  for (const c of contacts) {
    if (c.phoneNormalized) {
      map.set(c.phoneNormalized, c);
    }
  }
  return map;
}

/**
 * Lista las etiquetas (Contact Groups) existentes en Google Contacts.
 */
export async function listGoogleContactGroups(accessToken: string): Promise<GoogleContactGroup[]> {
  const groups: GoogleContactGroup[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const url = new URL('https://people.googleapis.com/v1/contactGroups');
    url.searchParams.set('pageSize', '1000');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json'
      }
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw classifyPeopleApiError(res.status, errorText);
    }

    const data = await res.json();
    const list = data.contactGroups || [];
    for (const g of list) {
      groups.push({
        resourceName: g.resourceName,
        name: g.name,
        formattedName: g.formattedName,
        groupType: g.groupType,
        memberCount: g.memberCount
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return groups;
}

/**
 * Busca una etiqueta por nombre en Google Contacts o la crea si aún no existe.
 */
export async function ensureGoogleContactGroup(
  accessToken: string,
  labelName: string
): Promise<GoogleContactGroup | null> {
  const trimmed = labelName.trim();
  if (!trimmed) return null;

  const groups = await listGoogleContactGroups(accessToken);
  const existing = groups.find(
    (g) =>
      g.groupType === 'USER_CONTACT_GROUP' &&
      (g.name?.trim().toLowerCase() === trimmed.toLowerCase() ||
        g.formattedName?.trim().toLowerCase() === trimmed.toLowerCase())
  );

  if (existing) {
    return existing;
  }

  const createRes = await fetch('https://people.googleapis.com/v1/contactGroups', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      contactGroup: {
        name: trimmed
      }
    })
  });

  if (!createRes.ok) {
    const errorText = await createRes.text();
    throw classifyPeopleApiError(createRes.status, errorText);
  }

  const created = await createRes.json();
  return {
    resourceName: created.resourceName,
    name: created.name || trimmed,
    formattedName: created.formattedName || trimmed,
    groupType: created.groupType || 'USER_CONTACT_GROUP'
  };
}

async function addMembersToContactGroup(
  accessToken: string,
  groupResourceName: string,
  contactResourceNames: string[]
): Promise<void> {
  if (!groupResourceName || contactResourceNames.length === 0) return;

  const res = await fetch(
    `https://people.googleapis.com/v1/${groupResourceName}/members:modify`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        resourceNamesToAdd: contactResourceNames
      })
    }
  );

  if (!res.ok) {
    const errorText = await res.text();
    throw classifyPeopleApiError(res.status, errorText);
  }
}

async function createGoogleContactPerson(
  accessToken: string,
  contact: FormattedLeadContact,
  groupResourceName?: string
): Promise<{ resourceName: string }> {
  const memberships: Array<{ contactGroupMembership: { contactGroupResourceName: string } }> = [
    { contactGroupMembership: { contactGroupResourceName: 'contactGroups/myContacts' } }
  ];

  if (groupResourceName) {
    memberships.push({
      contactGroupMembership: { contactGroupResourceName: groupResourceName }
    });
  }

  const personPayload: Record<string, any> = {
    names: [
      {
        givenName: contact.givenName,
        ...(contact.middleName ? { middleName: contact.middleName } : {}),
        ...(contact.familyName ? { familyName: contact.familyName } : {})
      }
    ],
    memberships
  };

  if (contact.phoneFormatted) {
    personPayload.phoneNumbers = [
      {
        value: contact.phoneFormatted,
        type: 'mobile'
      }
    ];
  }

  if (contact.notes) {
    personPayload.biographies = [
      {
        value: contact.notes,
        contentType: 'TEXT_PLAIN'
      }
    ];
  }

  const res = await fetch('https://people.googleapis.com/v1/people:createContact', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(personPayload)
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw classifyPeopleApiError(res.status, errorText);
  }

  return res.json();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Guarda masivamente un conjunto de leads de Vitality en Google Contacts vía People API
 */
export async function saveLeadsToGoogleContactsAPI(
  leads: LeadData[],
  accessToken: string,
  options: ContactFormatOptions,
  duplicatePolicy: DuplicatePolicy = 'skip',
  onProgress?: (progress: SaveToGoogleProgress) => void
): Promise<SaveToGoogleResult> {
  const formattedContacts = leads.map((lead) => formatLeadForContacts(lead, options));
  const labelName = options.labelName.trim();

  const targetGroup = labelName ? await ensureGoogleContactGroup(accessToken, labelName) : null;
  const groupResourceName = targetGroup?.resourceName;

  const existingByPhone = new Map<string, GoogleContact>();
  if (duplicatePolicy !== 'create_anyway') {
    const existingContacts = await fetchGoogleContacts(accessToken);
    for (const c of existingContacts) {
      if (c.phoneNormalized && !existingByPhone.has(c.phoneNormalized)) {
        existingByPhone.set(c.phoneNormalized, c);
      }
    }
  }

  let created = 0;
  let skipped = 0;
  let labeledExisting = 0;
  let failed = 0;
  const errors: Array<{ leadId: string; name: string; reason: string }> = [];
  const existingResourceNamesToLabel: string[] = [];

  for (let i = 0; i < formattedContacts.length; i++) {
    const contact = formattedContacts[i];

    const existing =
      contact.phoneNormalized && duplicatePolicy !== 'create_anyway'
        ? existingByPhone.get(contact.phoneNormalized)
        : undefined;

    if (existing) {
      if (duplicatePolicy === 'label_only' && groupResourceName && existing.resourceName) {
        existingResourceNamesToLabel.push(existing.resourceName);
        labeledExisting++;
      } else {
        skipped++;
      }
    } else {
      try {
        const res = await createGoogleContactPerson(accessToken, contact, groupResourceName);
        created++;
        if (contact.phoneNormalized) {
          existingByPhone.set(contact.phoneNormalized, {
            resourceName: res.resourceName || '',
            name: contact.displayName,
            phoneRaw: contact.phoneFormatted,
            phoneNormalized: contact.phoneNormalized
          });
        }
        if (i < formattedContacts.length - 1) {
          await delay(110);
        }
      } catch (err: any) {
        if (
          err instanceof GoogleContactsApiError &&
          (err.code === 'UNAUTHORIZED' ||
            err.code === 'INSUFFICIENT_SCOPE' ||
            err.code === 'API_DISABLED')
        ) {
          throw err;
        }
        failed++;
        errors.push({
          leadId: contact.leadId,
          name: contact.displayName,
          reason: err?.message || 'Error desconocido al crear contacto'
        });
      }
    }

    if (onProgress) {
      onProgress({
        processed: i + 1,
        total: formattedContacts.length,
        created,
        skipped,
        labeledExisting,
        failed,
        currentName: contact.displayName
      });
    }
  }

  if (groupResourceName && existingResourceNamesToLabel.length > 0) {
    const uniqueResourceNames = Array.from(new Set(existingResourceNamesToLabel));
    for (let i = 0; i < uniqueResourceNames.length; i += 200) {
      const chunk = uniqueResourceNames.slice(i, i + 200);
      await addMembersToContactGroup(accessToken, groupResourceName, chunk);
    }
  }

  if (created > 0) {
    setCachedContacts(Array.from(existingByPhone.values()));
  }

  return {
    total: formattedContacts.length,
    created,
    skipped,
    labeledExisting,
    failed,
    groupName: labelName,
    groupResourceName,
    errors
  };
}

// ── Exportación a archivos: Google Contacts CSV & vCard 3.0 (iOS / iCloud) ──

function escapeCsvCell(val: string): string {
  return `"${val.replace(/"/g, '""')}"`;
}

function escapeVCardValue(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

export function buildGoogleContactsCSV(
  leads: LeadData[],
  options: ContactFormatOptions
): string {
  const header = 'First Name,Middle Name,Last Name,Notes,Labels,Phone 1 - Label,Phone 1 - Value';
  const rows = leads.map((lead) => {
    const c = formatLeadForContacts(lead, options);
    const groupCell = c.label ? `${c.label} ::: * myContacts` : '* myContacts';
    return [
      escapeCsvCell(c.givenName),
      escapeCsvCell(c.middleName),
      escapeCsvCell(c.familyName),
      escapeCsvCell(c.notes),
      escapeCsvCell(groupCell),
      escapeCsvCell('Mobile'),
      escapeCsvCell(c.phoneFormatted)
    ].join(',');
  });

  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}

/**
 * Construye un archivo vCard 3.0 (.vcf) optimizado para iPhone (iOS), iPad, macOS e iCloud.com.
 */
export function buildIOSVCard(
  leads: LeadData[],
  options: ContactFormatOptions
): string {
  const cards = leads.map((lead) => {
    const c = formatLeadForContacts(lead, options);
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'PRODID:-//Vitality CRM//Contacts Export//ES',
      `N:${escapeVCardValue(c.familyName)};${escapeVCardValue(c.givenName)};${escapeVCardValue(c.middleName)};;`,
      `FN:${escapeVCardValue(c.displayName)}`
    ];
    if (c.organization) {
      lines.push(`ORG:${escapeVCardValue(c.organization)}`);
    }
    if (c.phoneFormatted) {
      lines.push(`TEL;TYPE=CELL,VOICE:${c.phoneFormatted}`);
    }
    if (c.notes) {
      lines.push(`NOTE:${escapeVCardValue(c.notes)}`);
    }
    if (c.label) {
      lines.push(`CATEGORIES:${escapeVCardValue(c.label)}`);
    }
    lines.push('END:VCARD');
    return lines.join('\r\n');
  });

  return `${cards.join('\r\n')}\r\n`;
}

function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadGoogleContactsCSV(
  leads: LeadData[],
  options: ContactFormatOptions
): void {
  if (!leads.length) return;
  const safeLabel = (options.labelName || 'Vitality').replace(/[^a-zA-Z0-9_-]/g, '_') || 'Vitality';
  const dateStr = new Date().toISOString().slice(0, 10);
  const csv = buildGoogleContactsCSV(leads, options);
  triggerFileDownload(csv, `${safeLabel}_GoogleContacts_${dateStr}.csv`, 'text/csv;charset=utf-8;');
}

export function downloadIOSVCard(
  leads: LeadData[],
  options: ContactFormatOptions
): void {
  if (!leads.length) return;
  const safeLabel = (options.labelName || 'Vitality').replace(/[^a-zA-Z0-9_-]/g, '_') || 'Vitality';
  const dateStr = new Date().toISOString().slice(0, 10);
  const vcf = buildIOSVCard(leads, options);
  triggerFileDownload(vcf, `${safeLabel}_iOS_iCloud_${dateStr}.vcf`, 'text/vcard;charset=utf-8');
}

/**
 * Retrocompatibilidad para exportación rápida CSV desde VitalityAdmin
 */
export function exportLeadsToGoogleContactsCsv(
  leads: Array<{ nombreMadre: string; celular: string; distrito?: string; sheetTab?: string }>,
  filename = 'contactos_vitality_rp.csv'
) {
  if (leads.length === 0) return;

  const headers = ['Name', 'Given Name', 'Family Name', 'Phone 1 - Type', 'Phone 1 - Value', 'Organization 1 - Name', 'Notes'];
  const rows = leads.map((l) => {
    const rawName = (l.nombreMadre || 'Contacto Vitality').trim();
    const phoneWithCountry = formatPeruPhoneForContacts(l.celular);
    const parts = rawName.split(/\s+/);
    const givenName = parts[0] || '';
    const familyName = parts.slice(1).join(' ') || '';
    const notes = `Pestaña: ${l.sheetTab || ''} | Distrito: ${l.distrito || ''} | Generado por Vitality CRM`;

    return [
      escapeCsvCell(rawName),
      escapeCsvCell(givenName),
      escapeCsvCell(familyName),
      escapeCsvCell('Mobile'),
      escapeCsvCell(phoneWithCountry),
      escapeCsvCell('Royal Prestige - Vitality'),
      escapeCsvCell(notes)
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  triggerFileDownload(csvContent, filename, 'text/csv;charset=utf-8;');
}
