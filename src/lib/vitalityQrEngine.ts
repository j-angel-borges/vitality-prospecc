export type QrMode = 'whatsapp' | 'vcard';
export type QrBrand = 'vitality' | 'mobi';

export const LS_ACTIVE_MOBI_REP = 'mobi_active_sales_rep_v1';

export interface VitalitySalesRep {
  id: string;
  label: string;
  aliases: string[];
  whatsappName: string;
  phone: string;
  staticQrUrl: string;
  vcard: string;
}

export const VITALITY_SALES_REPS: VitalitySalesRep[] = [
  {
    id: 'jangel',
    label: 'Jangel',
    aliases: ['Jangel', 'Jose Angel', 'José Angel', 'Angel', 'Angel Borges'],
    whatsappName: 'Angel',
    phone: '51942575425',
    staticQrUrl: '/fondos/qr-jose-a.png',
    vcard: [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Borges;Angel;;;',
      'FN:Angel Borges',
      'ORG:Vitality / Royal Prestige',
      'TEL;TYPE=CELL:+51942575425',
      'END:VCARD',
    ].join('\n'),
  },
  {
    id: 'ricfel',
    label: 'Ricfel',
    aliases: ['Ricfel', 'Ric', 'Ricfel Olaizola'],
    whatsappName: 'Ricfel',
    phone: '51956300051',
    staticQrUrl: '/fondos/qr-ricfel.png',
    vcard: [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Olaizola;Ricfel;;;',
      'FN:Ricfel Olaizola',
      'ORG:Vitality / Royal Prestige',
      'TEL;TYPE=CELL:+51956300051',
      'END:VCARD',
    ].join('\n'),
  },
  {
    id: 'marce',
    label: 'Marce',
    aliases: ['Marce', 'Marcela', 'Marcela Pariacano'],
    whatsappName: 'Marce',
    phone: '51941866722',
    staticQrUrl: '/fondos/qr-marce.png',
    vcard: [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Pariacano;Marcela;;;',
      'FN:Marcela Pariacano',
      'ORG:Vitality / Royal Prestige',
      'TEL;TYPE=CELL:+51941866722',
      'EMAIL:marcelapariacanocampins@gmail.com',
      'END:VCARD',
    ].join('\n'),
  },
  {
    id: 'sami',
    label: 'Sami',
    aliases: ['Sami', 'Samira', 'Samira Borges'],
    whatsappName: 'Sami',
    phone: '51978302007',
    staticQrUrl: '/fondos/qr-sami.png',
    vcard: [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Borges;Samira;;;',
      'FN:Samira Borges',
      'ORG:Vitality / Royal Prestige',
      'TEL;TYPE=CELL:+51978302007',
      'EMAIL:samiborgess1503@gmail.com',
      'END:VCARD',
    ].join('\n'),
  },
  {
    id: 'faviana',
    label: 'Faviana',
    aliases: ['Faviana'],
    whatsappName: 'Faviana',
    phone: '',
    staticQrUrl: '/fondos/qr-faviana.png',
    vcard: '',
  },
  {
    id: 'matias',
    label: 'Matías',
    aliases: ['Matías', 'Matias'],
    whatsappName: 'Matías',
    phone: '',
    staticQrUrl: '/fondos/qr-matias.png',
    vcard: '',
  },
];

const COURTESY_PREFIX_REGEX =
  /^(?:sr\.?|sra\.?|señor|señora|dr\.?|dra\.?|don|doña)(?:\s+|$)/iu;

function normalizeText(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase('es-PE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Extrae estrictamente el primer nombre limpio y capitalizado (es-PE),
 * priorizando `firstName` y descartando prefijos de cortesía, segundos nombres y apellidos.
 */
export function extractStrictFirstName(
  firstName?: string,
  fullNameFallback?: string
): string {
  const raw =
    (firstName && firstName.trim()) ||
    (fullNameFallback && fullNameFallback.trim()) ||
    '';
  if (!raw) return '';

  let cleaned = raw.trim();
  while (COURTESY_PREFIX_REGEX.test(cleaned)) {
    cleaned = cleaned.replace(COURTESY_PREFIX_REGEX, '').trim();
  }

  if (!cleaned) return '';

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '';

  const firstToken = tokens[0].replace(/^[,.;:¡!¿?]+|[,.;:¡!¿?]+$/g, '');
  if (!firstToken) return '';

  const firstChar = firstToken.charAt(0).toLocaleUpperCase('es-PE');
  const restChars = firstToken.slice(1).toLocaleLowerCase('es-PE');
  return `${firstChar}${restChars}`;
}

/**
 * Resuelve el representante Vitality por id, label, whatsappName o aliases.
 * Si no coincide, retorna Jangel por defecto.
 */
export function resolveVitalityRep(repIdOrName?: string): VitalitySalesRep {
  const defaultRep = VITALITY_SALES_REPS[0];
  if (!repIdOrName || !repIdOrName.trim()) return defaultRep;

  const target = normalizeText(repIdOrName);
  const found = VITALITY_SALES_REPS.find(
    (rep) =>
      normalizeText(rep.id) === target ||
      normalizeText(rep.label) === target ||
      normalizeText(rep.whatsappName) === target ||
      rep.aliases.some((alias) => normalizeText(alias) === target)
  );

  return found || defaultRep;
}

/**
 * Construye el mensaje exacto aprobado para WhatsApp Vitality.
 */
export function buildVitalityWhatsAppMessage(
  rep: VitalitySalesRep,
  firstName?: string,
  fullNameFallback?: string
): string {
  const cleanFirstName = extractStrictFirstName(firstName, fullNameFallback);
  if (cleanFirstName) {
    return `Hola ${rep.whatsappName}, soy ${cleanFirstName}. Nos conocimos recientemente, cuéntame más de la demostración en vivo que haces.`;
  }
  return `Hola ${rep.whatsappName}, nos conocimos recientemente, cuéntame más de la demostración en vivo que haces.`;
}

/**
 * Construye el mensaje de WhatsApp para prospectos del rubro inmobiliario en Mobi.
 */
export function buildMobiWhatsAppMessage(
  rep: VitalitySalesRep,
  firstName?: string,
  fullNameFallback?: string
): string {
  const cleanFirstName = extractStrictFirstName(firstName, fullNameFallback);
  if (cleanFirstName) {
    return `Hola ${rep.whatsappName}, soy ${cleanFirstName}, cuéntame más sobre Mobi.`;
  }
  return `Hola ${rep.whatsappName}, cuéntame más sobre Mobi.`;
}

/**
 * Genera la URL de WhatsApp (`https://wa.me/...`), mensaje, primer nombre y representante resuelto.
 */
export function buildVitalityWhatsAppUrl(
  repIdOrName?: string,
  firstName?: string,
  fullNameFallback?: string,
  brand: QrBrand = 'vitality'
): {
  url: string;
  message: string;
  firstName: string;
  rep: VitalitySalesRep;
  hasValidPhone: boolean;
} {
  const rep = resolveVitalityRep(repIdOrName);
  const cleanFirstName = extractStrictFirstName(firstName, fullNameFallback);
  const message =
    brand === 'mobi'
      ? buildMobiWhatsAppMessage(rep, firstName, fullNameFallback)
      : buildVitalityWhatsAppMessage(rep, firstName, fullNameFallback);
  const cleanPhone = rep.phone.replace(/\D/g, '');
  const hasValidPhone = cleanPhone.length >= 8;
  const url = hasValidPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
    : '';

  return {
    url,
    message,
    firstName: cleanFirstName,
    rep,
    hasValidPhone,
  };
}

/**
 * Descarga el archivo .vcf de contacto del representante Vitality en el navegador.
 */
export function downloadVitalityVCard(rep: VitalitySalesRep): void {
  if (!rep.vcard) return;
  try {
    const blob = new Blob([rep.vcard], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeFilename = `${rep.label.replace(/\s+/g, '_')}_Vitality.vcf`;
    link.href = url;
    link.setAttribute('download', safeFilename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (error) {
    console.warn('Error descargando vCard Vitality:', error);
  }
}
