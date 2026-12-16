import React, { useState, useEffect, useMemo, useRef } from 'react';
import { LeadData, DEFAULT_SHEET_TABS } from '@/data/leadTypes';
import { saveCloudLead } from '@/services/cloudCrm';
import { CrmUserProfile, normalizeSessionWhatsAppPhone } from '@/services/authService';
import { ConversationHistoryDrawer } from './dispatcher/ConversationHistoryDrawer';
import {
  FollowUpStep,
  WhatsAppCampaign,
  WhatsAppOutboxItem,
  normalizePeruPhone,
  extractLeadNames,
  renderDynamicMessage,
  createCampaignAndOutbox,
  subscribeToCampaigns,
  subscribeToOutbox,
  updateOutboxItemStatus,
  deleteOutboxItem,
  deleteMultipleOutboxItems,
  handleInboundProspectReply,
  toggleCampaignStatus,
  cancelAllCampaignsAndHaltDispatcher,
  deleteCampaignAndOutbox,
  addContactConversationEntry
} from '@/services/whatsappCampaigns';

export interface ExcludedCampaignFilterEntry {
  campaignId: string;
  campaignName: string;
  leadIds: string[];
  phones: string[];
}

export interface CampaignPreviewFilterConfig {
  applyToSpread: boolean;
  status: 'all' | 'completed' | 'active' | 'scheduled' | 'paused' | 'cancelled';
  dateSort: 'desc' | 'asc'; // desc = mayor a menor (más reciente), asc = menor a mayor
  sheetTab: string; // 'all' | nombre de pestaña
  replyStatus: 'all' | 'replied' | 'not_replied';
}

export const DEFAULT_CAMPAIGN_PREVIEW_FILTER: CampaignPreviewFilterConfig = {
  applyToSpread: false,
  status: 'all',
  dateSort: 'desc',
  sheetTab: 'all',
  replyStatus: 'all'
};

interface TickToolModalProps {
  leads: LeadData[];
  filteredLeads?: LeadData[];
  sheetTabs?: string[];
  allowedTabs?: string[];
  preselectedLeadIds?: string[];
  initialSourceTab?: string;
  activeSourceTab?: string;
  initialSection?: 'wizard' | 'queue' | 'preview';
  isStandalone?: boolean;
  isDark?: boolean;
  currentUserProfile?: CrmUserProfile | null;
  effectiveWhatsAppNumber?: string;
  effectiveWhatsAppDisplay?: string;
  onOpenWhatsAppAccountModal?: () => void;
  onClose?: () => void;
  onAddManualLead?: (lead: LeadData) => void;
  includedCampaignIds?: string[];
  onToggleIncludeCampaign?: (entry: ExcludedCampaignFilterEntry) => void;
  onClearIncludedCampaigns?: () => void;
  excludedCampaignIds?: string[];
  onToggleExcludeCampaign?: (entry: ExcludedCampaignFilterEntry) => void;
  onClearExcludedCampaigns?: () => void;
  campaignPreviewFilter?: CampaignPreviewFilterConfig;
  onChangeCampaignPreviewFilter?: (next: CampaignPreviewFilterConfig) => void;
}

const toLocalDateTimeInputValue = (epochMs: number): string => {
  const d = new Date(epochMs || Date.now() + 5 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const DELAY_PRESETS: Array<{
  label: string;
  displayLabel: string;
  value: number;
  unit: 'minutes' | 'hours' | 'days' | 'datetime';
  ms: number;
}> = [
  { label: '1 min', displayLabel: '+1 min', value: 1, unit: 'minutes', ms: 60 * 1000 },
  { label: '5 min', displayLabel: '+5 min', value: 5, unit: 'minutes', ms: 5 * 60 * 1000 },
  { label: '10 min', displayLabel: '+10 min', value: 10, unit: 'minutes', ms: 10 * 60 * 1000 },
  { label: '15 min', displayLabel: '+15 min', value: 15, unit: 'minutes', ms: 15 * 60 * 1000 },
  { label: '30 min', displayLabel: '+30 min', value: 30, unit: 'minutes', ms: 30 * 60 * 1000 },
  { label: '1 hour', displayLabel: '+1 hora', value: 1, unit: 'hours', ms: 3600 * 1000 },
  { label: '6 hours', displayLabel: '+6 horas', value: 6, unit: 'hours', ms: 6 * 3600 * 1000 },
  { label: '12 hours', displayLabel: '+12 horas', value: 12, unit: 'hours', ms: 12 * 3600 * 1000 },
  { label: '24 hours', displayLabel: '+24 horas', value: 24, unit: 'hours', ms: 24 * 3600 * 1000 },
  { label: '2 days', displayLabel: '+48 horas', value: 2, unit: 'days', ms: 48 * 3600 * 1000 },
  { label: '3 days', displayLabel: '+72 horas', value: 3, unit: 'days', ms: 72 * 3600 * 1000 },
  { label: 'custom_rel', displayLabel: 'Tiempo exacto', value: 5, unit: 'minutes', ms: 5 * 60 * 1000 },
  { label: 'custom_datetime', displayLabel: 'Fecha y Hora', value: 0, unit: 'datetime', ms: 5 * 60 * 1000 }
];

const SvgIcon = {
  Zap: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  ),
  Layers: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  ),
  Inbox: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  ),
  Cpu: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="16" height="16" rx="2" ry="2" />
      <rect x="9" y="9" width="6" height="6" />
      <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
      <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
      <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
      <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
    </svg>
  ),
  Tag: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  ),
  Globe: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  ),
  Search: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  ),
  Paperclip: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  ),
  File: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  ),
  GitBranch: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
  ),
  Clock: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  ),
  Calendar: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  ),
  Shield: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  ),
  Refresh: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 4 23 10 17 10" />
      <polyline points="1 20 1 14 7 14" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </svg>
  ),
  Archive: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="21 8 21 21 3 21 3 8" />
      <rect x="1" y="3" width="22" height="5" />
      <line x1="10" y1="12" x2="14" y2="12" />
    </svg>
  ),
  Trash: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  ),
  Play: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="5 3 19 12 5 21 5 3" />
    </svg>
  ),
  Pause: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="4" width="4" height="16" />
      <rect x="14" y="4" width="4" height="16" />
    </svg>
  ),
  Send: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  ),
  MessageSquare: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  Folder: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  ),
  Maximize: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  ),
  Edit3: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  ),
  Plus: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  ),
  Save: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </svg>
  ),
  UserPlus: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <line x1="20" y1="8" x2="20" y2="14" />
      <line x1="23" y1="11" x2="17" y2="11" />
    </svg>
  ),
  Check: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  ),
  Filter: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  ),
  EyeOff: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  )
};

export interface CustomCampaignTemplate {
  id: string;
  title: string;
  body: string;
  attachments?: Array<{ id: string; name: string; type: string; size: number; dataUrl: string }>;
  createdAt?: number;
}

export const VITALITY_DEFAULT_FALLBACK_TAB = DEFAULT_SHEET_TABS[0] || 'Prospecc';

const LS_CAMPAIGN_DRAFT = 'vitality_campaign_draft_v1';
const LS_VISIBLE_DISPATCHER_COLS = 'vitality_dispatcher_columns_v1';

type ExtraAudienceColumn = 'gestCall' | 'obserCalls' | 'estadoCrm' | 'salesRep' | 'nivelPreocupacion' | 'lastSent' | 'replied' | 'history';

const EXTRA_AUDIENCE_COLUMNS: Array<{ key: ExtraAudienceColumn; label: string }> = [
  { key: 'gestCall', label: 'Gestión Call' },
  { key: 'obserCalls', label: 'Obs. Calls' },
  { key: 'estadoCrm', label: 'Estado CRM' },
  { key: 'salesRep', label: 'Asesor' },
  { key: 'nivelPreocupacion', label: 'Dolor' },
  { key: 'lastSent', label: 'Últ. Envío' },
  { key: 'replied', label: 'Respuesta' },
  { key: 'history', label: 'Historial 💬' }
];

const DEFAULT_MESSAGE_TEMPLATES: CustomCampaignTemplate[] = [
  // ── LÍNEA A: FAMILIAS & SALUD NUTRICIONAL ──────────────────────────────────
  {
    id: 'tpl-familias-degustacion',
    title: 'Degustación Saludable en Casa (Familias)',
    body: 'Hola {First Name}, te saluda José Ángel del equipo de Vitality. Un gusto haber conectado contigo en {Origen}. Te escribo para coordinar la cortesía de una degustación saludable en tu hogar en {Distrito}, donde preparamos una receta deliciosa cocinando sin agua ni aceite y mostramos los beneficios del Acero Quirúrgico 316L para la salud de tu familia. ¿Te quedaría bien agendar para esta semana?',
    attachments: [],
    createdAt: 1700000000000
  },
  {
    id: 'tpl-familias-nutricion-316l',
    title: 'Nutrición Familiar & Acero Quirúrgico 316L',
    body: '¡Hola {Display Name}! Te saludamos de Vitality. Queríamos compartirte una propuesta pensada especialmente para el bienestar y la nutrición en tu hogar en {Distrito}. Descubre cómo maximizar los nutrientes de tus alimentos cocinando sin agua ni aceite con la tecnología de Acero Quirúrgico 316L. ¿Te gustaría conocer cómo disfrutar de esta experiencia culinaria en casa?',
    attachments: [],
    createdAt: 1700000001000
  },
  {
    id: 'tpl-familias-reactivacion',
    title: 'Seguimiento Familiar & Bienestar Nutricional',
    body: 'Hola {First Name}, espero que todo marche excelente en casa. Te contacto de Vitality para saber si pudiste revisar la invitación para tu degustación culinaria saludable. Reservamos un par de fechas exclusivas en {Distrito} para mostrarles cómo cuidar la alimentación familiar sin alterar su rutina. ¿Prefieres que coordinemos por este medio o mediante una breve llamada?',
    attachments: [],
    createdAt: 1700000002000
  },
  // ── LÍNEA B: RECLUTAMIENTO EJECUTIVO JUVENIL ──────────────────────────────
  {
    id: 'tpl-reclutamiento-ejecutivo',
    title: 'Convocatoria Ejecutivo Comercial Juvenil',
    body: 'Hola {First Name}, te saluda el equipo de Selección y Talento de Vitality. Revisando tu perfil y tu proyección en {Origen}, te contactamos para invitarte a postular a nuestro programa de formación en ventas de alto valor y desarrollo comercial. Un esquema enfocado 100% en meritocracia, liderazgo y desarrollo profesional. ¿Te gustaría participar en una breve sesión informativa virtual esta semana?',
    attachments: [],
    createdAt: 1700000003000
  },
  {
    id: 'tpl-reclutamiento-liderazgo',
    title: 'Programa de Liderazgo Comercial & Ventas de Alto Valor',
    body: '¡Hola {Display Name}! Te escribimos del área de Desarrollo Ejecutivo de Vitality. Estamos seleccionando jóvenes con alto dinamismo para formar parte de nuestro equipo comercial de alto valor. Ofrecemos entrenamiento especializado en negociación ejecutiva, desarrollo de liderazgo y un plan de carrera meritocrático con altos ingresos por desempeño. ¿Tienes disponibilidad para una entrevista de 15 minutos?',
    attachments: [],
    createdAt: 1700000004000
  }
];

export const TickToolModal: React.FC<TickToolModalProps> = ({
  leads,
  filteredLeads,
  sheetTabs = DEFAULT_SHEET_TABS,
  allowedTabs,
  preselectedLeadIds = [],
  initialSourceTab = VITALITY_DEFAULT_FALLBACK_TAB,
  activeSourceTab,
  initialSection = 'wizard',
  isStandalone = false,
  isDark = false,
  currentUserProfile,
  effectiveWhatsAppNumber = '',
  effectiveWhatsAppDisplay = '',
  onOpenWhatsAppAccountModal,
  onClose,
  onAddManualLead,
  includedCampaignIds = [],
  onToggleIncludeCampaign,
  onClearIncludedCampaigns,
  excludedCampaignIds = [],
  onToggleExcludeCampaign,
  onClearExcludedCampaigns,
  campaignPreviewFilter,
  onChangeCampaignPreviewFilter
}) => {
  // Top navigation tabs: Wizard | Outbox Queue | Extension Preview
  const [activeSection, setActiveSection] = useState<'wizard' | 'queue' | 'preview'>(initialSection);
  const [showAllCampaigns, setShowAllCampaigns] = useState<boolean>(false);
  const [localPreviewFilter, setLocalPreviewFilter] = useState<CampaignPreviewFilterConfig>(
    DEFAULT_CAMPAIGN_PREVIEW_FILTER
  );

  const activePreviewFilter = campaignPreviewFilter || localPreviewFilter;
  const updatePreviewFilter = (patch: Partial<CampaignPreviewFilterConfig>) => {
    const next: CampaignPreviewFilterConfig = { ...activePreviewFilter, ...patch };
    if (onChangeCampaignPreviewFilter) {
      onChangeCampaignPreviewFilter(next);
    } else {
      setLocalPreviewFilter(next);
    }
  };

  const hasActivePreviewCriteria =
    activePreviewFilter.status !== 'all' ||
    activePreviewFilter.sheetTab !== 'all' ||
    activePreviewFilter.replyStatus !== 'all' ||
    activePreviewFilter.dateSort !== 'desc';

  const includedCampaignIdSet = useMemo(
    () => new Set<string>(Array.isArray(includedCampaignIds) ? includedCampaignIds : []),
    [includedCampaignIds]
  );

  const excludedCampaignIdSet = useMemo(
    () => new Set<string>(Array.isArray(excludedCampaignIds) ? excludedCampaignIds : []),
    [excludedCampaignIds]
  );
  const [useSpreadFilteredLeads, setUseSpreadFilteredLeads] = useState<boolean>(Boolean(filteredLeads));
  const [isColumnMenuOpen, setIsColumnMenuOpen] = useState<boolean>(false);
  const [visibleExtraCols, setVisibleExtraCols] = useState<ExtraAudienceColumn[]>(() => {
    if (typeof window === 'undefined') return ['gestCall', 'estadoCrm', 'lastSent', 'history'];
    try {
      const raw = localStorage.getItem(LS_VISIBLE_DISPATCHER_COLS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as ExtraAudienceColumn[];
      }
    } catch {}
    return ['gestCall', 'estadoCrm', 'lastSent', 'history'];
  });
  const toggleExtraCol = (col: ExtraAudienceColumn) => {
    setVisibleExtraCols((prev) => {
      const next = prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col];
      try {
        localStorage.setItem(LS_VISIBLE_DISPATCHER_COLS, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Cajón canónico de conversaciones 💬
  const [historyDrawerContact, setHistoryDrawerContact] = useState<{
    phoneNormalized: string;
    phoneDisplay: string;
    leadName: string;
    leadId?: string;
  } | null>(null);

  // Filtro por remitente (solo visible para ultra_admin / superadmin)
  const isAdminRole =
    currentUserProfile?.role === 'ultra_admin' || currentUserProfile?.role === 'superadmin';
  const [senderFilter, setSenderFilter] = useState<string>('ALL');

  const isMobileDevice =
    typeof navigator !== 'undefined' &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  // Recuperar borrador si existe en localStorage
  const savedDraft = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(LS_CAMPAIGN_DRAFT);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (parsed.campaignName || parsed.initialMessage || (parsed.selectedIds && parsed.selectedIds.length > 0))) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Error reading campaign draft:', e);
    }
    return null;
  }, []);

  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(() => {
    if (savedDraft?.wizardStep && savedDraft.wizardStep >= 1 && savedDraft.wizardStep <= 4) {
      return savedDraft.wizardStep as 1 | 2 | 3 | 4;
    }
    return 1;
  });

  // Extra manually added leads (stored locally & synced to cloud)
  const [extraLeads, setExtraLeads] = useState<LeadData[]>(() => {
    try {
      // Purga estricta de residuos de Zentry para erradicar cualquier contaminación cruzada
      if (typeof window !== 'undefined') {
        [
          'zentry_custom_templates_v2',
          'zentry_manual_leads_v2',
          'zentry_archived_outbox_v1',
          'zentry_ws_outbox_v1',
          'zentry_ws_campaigns_v1'
        ].forEach((k) => {
          try {
            localStorage.removeItem(k);
          } catch (_) {}
        });
      }
      const raw = localStorage.getItem('vitality_manual_leads_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const allLeads = useMemo(() => {
    const baseSource = useSpreadFilteredLeads && Array.isArray(filteredLeads) ? filteredLeads : leads;
    const ids = new Set(baseSource.map((l) => l.id));
    const uniqueExtras = extraLeads.filter((el) => !ids.has(el.id));
    return [...baseSource, ...uniqueExtras];
  }, [leads, filteredLeads, useSpreadFilteredLeads, extraLeads]);

  // Step 1: Audience State
  const [audienceMode, setAudienceMode] = useState<'tab' | 'manual'>(() => {
    if (savedDraft?.audienceMode) return savedDraft.audienceMode;
    return preselectedLeadIds.length > 0 ? 'manual' : 'tab';
  });
  const [selectedOriginTab, setSelectedOriginTab] = useState<string>(() => {
    if (savedDraft?.selectedOriginTab && savedDraft.selectedOriginTab !== 'Expo M (JA)') {
      return savedDraft.selectedOriginTab;
    }
    return activeSourceTab || initialSourceTab || VITALITY_DEFAULT_FALLBACK_TAB;
  });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (savedDraft?.selectedIds && Array.isArray(savedDraft.selectedIds)) {
      return new Set(savedDraft.selectedIds);
    }
    return new Set(preselectedLeadIds);
  });
  const [audienceSearch, setAudienceSearch] = useState<string>('');
  const audTableRef = useRef<HTMLDivElement | null>(null);

  // Sync selected origin tab when activeSourceTab changes from parent bottom tabs
  const isSourceTabInitialMount = useRef<boolean>(true);
  useEffect(() => {
    if (isSourceTabInitialMount.current) {
      isSourceTabInitialMount.current = false;
      if (savedDraft?.selectedOriginTab) {
        return; // Respetar la pestaña del borrador al abrir
      }
    }
    if (activeSourceTab !== undefined) {
      setSelectedOriginTab(activeSourceTab);
      setAudienceMode('tab');
    }
  }, [activeSourceTab]);

  // Outbox Queue Filters, Selection & Archiving State
  const [outboxStatusFilter, setOutboxStatusFilter] = useState<string>('all');
  const [outboxCampaignFilter, setOutboxCampaignFilter] = useState<string>('all');
  const [outboxSearch, setOutboxSearch] = useState<string>('');
  const [selectedOutboxIds, setSelectedOutboxIds] = useState<Set<string>>(() => new Set());
  const [archivedOutboxIds, setArchivedOutboxIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('vitality_archived_outbox_v1');
      return new Set(raw ? JSON.parse(raw) : []);
    } catch {
      return new Set();
    }
  });

  const persistArchivedSet = (nextSet: Set<string>) => {
    setArchivedOutboxIds(nextSet);
    try {
      localStorage.setItem('vitality_archived_outbox_v1', JSON.stringify(Array.from(nextSet)));
    } catch {
      // ignore storage errors
    }
  };

  // Templates State with localStorage persistence (Vitality Native)
  const [templates, setTemplates] = useState<CustomCampaignTemplate[]>(() => {
    try {
      const raw = localStorage.getItem('vitality_custom_templates_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const sanitized = parsed.filter(
            (t) => !/zentry|colegio|tablet|parental/i.test((t.title || '') + ' ' + (t.body || ''))
          );
          if (sanitized.length > 0) return sanitized;
        }
      }
    } catch (err) {
      console.warn('Error reading saved templates:', err);
    }
    return DEFAULT_MESSAGE_TEMPLATES;
  });

  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(() => {
    try {
      const raw = localStorage.getItem('vitality_custom_templates_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed[0].id;
      }
    } catch {}
    return DEFAULT_MESSAGE_TEMPLATES[0].id;
  });

  // Monitor EN VIVO de Extensión Chrome + Cuenta WhatsApp Web vinculada a esta sesión
  const [waLiveState, setWaLiveState] = useState<{
    extInstalled: boolean;
    extVersion: string | null;
    waConnected: boolean;
    connectedNumber: string | null;
    lastHeartbeatAt: number | null;
    isPaused: boolean;
    dailyDispatchedCount: number;
    dailyLimit: number;
  }>({
    extInstalled: false,
    extVersion: null,
    waConnected: false,
    connectedNumber: null,
    lastHeartbeatAt: null,
    isPaused: false,
    dailyDispatchedCount: 0,
    dailyLimit: 100
  });

  const normalizedExpectedPhone = useMemo(
    () => normalizeSessionWhatsAppPhone(effectiveWhatsAppNumber).normalized,
    [effectiveWhatsAppNumber]
  );

  const normalizedConnectedPhone = useMemo(
    () => normalizeSessionWhatsAppPhone(waLiveState.connectedNumber).normalized,
    [waLiveState.connectedNumber]
  );

  const isAccountMatched = useMemo(() => {
    if (!normalizedExpectedPhone || !normalizedConnectedPhone) return true;
    return (
      normalizedConnectedPhone === normalizedExpectedPhone ||
      normalizedConnectedPhone.slice(-9) === normalizedExpectedPhone.slice(-9)
    );
  }, [normalizedExpectedPhone, normalizedConnectedPhone]);

  const [waAccountState, setWaAccountState] = useState<{
    checked: boolean;
    isAuthorized: boolean;
    connectedNumber: string | null;
    statusReason?: string;
  }>({
    checked: false,
    isAuthorized: true,
    connectedNumber: null
  });
  const [isUnauthorizedAccountModalOpen, setIsUnauthorizedAccountModalOpen] = useState<boolean>(false);

  // Modals & UI helpers state
  const [isSaveTemplateModalOpen, setIsSaveTemplateModalOpen] = useState<boolean>(false);
  const [saveTemplateTitle, setSaveTemplateTitle] = useState<string>('');
  const [editingTemplate, setEditingTemplate] = useState<CustomCampaignTemplate | null>(null);
  const [editTemplateTitle, setEditTemplateTitle] = useState<string>('');
  const [editTemplateBody, setEditTemplateBody] = useState<string>('');

  const [isManualNumberModalOpen, setIsManualNumberModalOpen] = useState<boolean>(false);
  const [manualPhoneInput, setManualPhoneInput] = useState<string>('');
  const [manualNameInput, setManualNameInput] = useState<string>('');
  const [manualDistrictInput, setManualDistrictInput] = useState<string>('');
  const [manualTabInput, setManualTabInput] = useState<string>('');

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimeoutRef = useRef<any>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  const persistTemplates = (next: CustomCampaignTemplate[]) => {
    setTemplates(next);
    try {
      localStorage.setItem('vitality_custom_templates_v1', JSON.stringify(next));
    } catch (err) {
      console.warn('LocalStorage limit reached, saving lightweight templates:', err);
      try {
        const lightweight = next.map((t) => ({
          ...t,
          attachments: (t.attachments || []).map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            size: a.size,
            dataUrl: a.dataUrl && a.dataUrl.length > 50000 ? '' : a.dataUrl
          }))
        }));
        localStorage.setItem('vitality_custom_templates_v1', JSON.stringify(lightweight));
      } catch (err2) {
        console.error('Error saving templates to storage:', err2);
      }
    }
  };

  const handleApplyTemplate = (tpl: CustomCampaignTemplate) => {
    setActiveTemplateId(tpl.id);
    setInitialMessage(tpl.body);
    if (tpl.attachments && tpl.attachments.length > 0) {
      setCampaignAttachments(tpl.attachments);
    }
    showToast(`Plantilla "${tpl.title}" cargada`);
  };

  const handleSaveAsTemplate = () => {
    const trimmedTitle = saveTemplateTitle.trim();
    if (!trimmedTitle) {
      alert('Por favor ingresa un título para la plantilla.');
      return;
    }
    if (!initialMessage.trim()) {
      alert('El mensaje de la plantilla no puede estar vacío.');
      return;
    }

    const newTpl: CustomCampaignTemplate = {
      id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmedTitle,
      body: initialMessage,
      attachments: campaignAttachments.length > 0 ? [...campaignAttachments] : [],
      createdAt: Date.now()
    };

    const nextTemplates = [...templates, newTpl];
    persistTemplates(nextTemplates);
    setActiveTemplateId(newTpl.id);
    setIsSaveTemplateModalOpen(false);
    setSaveTemplateTitle('');
    showToast(`✅ Plantilla "${newTpl.title}" guardada con éxito`);
  };

  const handleStartEditTemplate = (tpl: CustomCampaignTemplate) => {
    setEditingTemplate(tpl);
    setEditTemplateTitle(tpl.title);
    setEditTemplateBody(tpl.body);
  };

  const handleSaveEditedTemplate = () => {
    if (!editingTemplate) return;
    const trimmedTitle = editTemplateTitle.trim();
    if (!trimmedTitle) {
      alert('El título no puede estar vacío.');
      return;
    }

    const updated = templates.map((t) => {
      if (t.id === editingTemplate.id) {
        return {
          ...t,
          title: trimmedTitle,
          body: editTemplateBody
        };
      }
      return t;
    });

    persistTemplates(updated);
    setEditingTemplate(null);
    showToast(`Plantilla "${trimmedTitle}" actualizada`);
  };

  const handleDeleteTemplate = (tpl: CustomCampaignTemplate) => {
    if (window.confirm(`¿Estás seguro de eliminar la plantilla "${tpl.title}"?`)) {
      const filtered = templates.filter((t) => t.id !== tpl.id);
      persistTemplates(filtered);
      if (activeTemplateId === tpl.id) {
        setActiveTemplateId(null);
      }
      showToast(`Plantilla "${tpl.title}" eliminada`);
    }
  };

  const handleAddManualLead = async (phone: string, name?: string, tab?: string, district?: string) => {
    const cleanDigits = phone.replace(/\D/g, '');
    if (cleanDigits.length < 8) {
      alert('Ingresa un número telefónico válido de al menos 8 dígitos.');
      return;
    }

    const norm = normalizePeruPhone(phone);
    // Usar norm.display (+51 933 709 385) o norm.digits (933709385) para asegurar que el celular nunca sea undefined
    const finalPhone = norm.valid ? (norm.display || norm.digits) : phone.trim();
    const finalName = name && name.trim() ? name.trim() : `Contacto ${cleanDigits.slice(-9)}`;
    const finalTab = tab || (selectedOriginTab === '__ALL__' ? (initialSourceTab || VITALITY_DEFAULT_FALLBACK_TAB) : selectedOriginTab);
    const finalDistrito = district && district.trim() ? district.trim() : 'Lima';
    const newId = `lead-manual-${Date.now()}-${cleanDigits.slice(-4)}`;

    const newLead: LeadData = {
      id: newId,
      nombreMadre: finalName,
      celular: finalPhone,
      sheetTab: finalTab,
      distrito: finalDistrito,
      observaciones: 'Nuevo / Agregado Manual',
      timestamp: new Date().toISOString(),
      nivelPreocupacion: '',
      conocimientoDano: '',
      edadHijos: '',
      preguntaCondicional: '',
      respuestaCondicional: '',
      interesSolucion: ''
    };

    // 1. Extra leads state & localStorage
    const nextExtras = [newLead, ...extraLeads];
    setExtraLeads(nextExtras);
    try {
      localStorage.setItem('vitality_manual_leads_v1', JSON.stringify(nextExtras));
    } catch (e) {
      console.warn('LocalStorage error saving manual leads:', e);
    }

    // 2. Automatically select this lead
    setSelectedIds((prev) => new Set([...prev, newLead.id]));
    setAudienceMode('manual');

    // 3. Save to cloud Firestore CRM
    try {
      await saveCloudLead(newLead);
    } catch (e) {
      console.warn('Cloud save lead error:', e);
    }

    // 4. Update parent
    if (onAddManualLead) {
      onAddManualLead(newLead);
    }

    // 5. Clean up UI states
    setIsManualNumberModalOpen(false);
    setManualPhoneInput('');
    setManualNameInput('');
    setManualDistrictInput('');
    setAudienceSearch('');

    showToast(`Contacto ${finalName} (${finalPhone}) agregado a la campaña`);
  };

  // Step 2: Message & Follow-ups State
  const [campaignName, setCampaignName] = useState<string>(() => {
    if (savedDraft?.campaignName) return savedDraft.campaignName;
    return `Campaña Vitality — ${initialSourceTab || 'Expo M'}`;
  });
  const [initialMessage, setInitialMessage] = useState<string>(() => {
    if (savedDraft?.initialMessage !== undefined && savedDraft?.initialMessage !== null) return savedDraft.initialMessage;
    return templates[0]?.body || DEFAULT_MESSAGE_TEMPLATES[0].body;
  });
  const [followUps, setFollowUps] = useState<FollowUpStep[]>(() => {
    if (savedDraft?.followUps && Array.isArray(savedDraft.followUps)) {
      return savedDraft.followUps;
    }
    return [
    {
      id: 'fu-1',
      stepNumber: 1,
      delayValue: 24,
      delayUnit: 'hours',
      delayLabel: '24 hours',
      delayMs: 24 * 3600 * 1000,
      customDateTime: toLocalDateTimeInputValue(Date.now() + 24 * 3600 * 1000),
      messageTemplate:
        'Hola {First Name}, solo pasaba por aquí para saber si pudiste ver mi mensaje anterior sobre Vitality - Royal Prestige. Quedo atento por si tienes alguna consulta.'
    }
    ];
  });
  const [stopOnReply, setStopOnReply] = useState<boolean>(true);
  const [previewLeadIndex, setPreviewLeadIndex] = useState<number>(0);
  const [campaignAttachments, setCampaignAttachments] = useState<
    Array<{ id: string; name: string; type: string; size: number; dataUrl: string }>
  >([]);

  const handleCampaignFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    files.forEach((f) => {
      const reader = new FileReader();
      reader.onload = () => {
        setCampaignAttachments((prev) => [
          ...prev,
          {
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: f.name,
            type: f.type || 'application/octet-stream',
            size: f.size,
            dataUrl: String(reader.result || '')
          }
        ]);
      };
      reader.readAsDataURL(f);
    });
    e.target.value = '';
  };

  // Step 3: Timing & Anti-Ban Jitter State
  const [timingMode, setTimingMode] = useState<'now' | 'scheduled'>(() => savedDraft?.timingMode || 'now');
  const [scheduledDate, setScheduledDate] = useState<string>(() => {
    const d = new Date(Date.now() + 3600 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [scheduledTime, setScheduledTime] = useState<string>('18:30');
  const [jitterMinSec, setJitterMinSec] = useState<number>(() => savedDraft?.jitterMinSec ?? 45);
  const [jitterMaxSec, setJitterMaxSec] = useState<number>(() => savedDraft?.jitterMaxSec ?? 110);
  const [dailyBatchLimit, setDailyBatchLimit] = useState<number>(() => savedDraft?.dailyBatchLimit ?? 35);

  // Step 4 & Live Firestore State
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccessBanner, setSaveSuccessBanner] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<WhatsAppCampaign[]>([]);
  const [outbox, setOutbox] = useState<WhatsAppOutboxItem[]>([]);

  // Live Preview / Simulator State
  const [simPaused, setSimPaused] = useState<boolean>(false);
  const [simJitterCountdown, setSimJitterCountdown] = useState<number>(0);
  const [simActiveItem, setSimActiveItem] = useState<WhatsAppOutboxItem | null>(null);
  const [simLog, setSimLog] = useState<string[]>([
    '[vitality-ws-dispatcher] Service Worker v2.0 listo.',
    '[Anti-Ban Engine] Jitter calibrado: 45s - 110s + hard-lock anti-ráfaga.',
    `[Security Guard] Identidad de sesión: ${effectiveWhatsAppDisplay || 'Pendiente configurar en tu perfil'}.`,
    '[Firestore Sync] Conectado a whatsapp_campaigns, whatsapp_outbox y whatsapp_conversations.'
  ]);
  const [outboxHydrated, setOutboxHydrated] = useState<boolean>(false);

  // Subscribe to Firestore collections
  useEffect(() => {
    const unsubCampaigns = subscribeToCampaigns(setCampaigns);
    const unsubOutbox = subscribeToOutbox((items) => {
      setOutbox(items);
      setOutboxHydrated(true);
    });
    return () => {
      unsubCampaigns();
      unsubOutbox();
    };
  }, []);

  // Ping periódico EN VIVO a la extensión Chrome vitality-ws-dispatcher v2.0
  useEffect(() => {
    if (typeof window === 'undefined' || isMobileDevice) return;
    const pingExt = () => {
      try {
        window.postMessage({ type: 'VITALITY_TICKTOOL_PING' }, '*');
        if (currentUserProfile) {
          window.postMessage(
            {
              type: 'VITALITY_SYNC_OPERATOR_CONFIG',
              payload: {
                uid: currentUserProfile.uid,
                email: currentUserProfile.email,
                displayName: currentUserProfile.displayName || currentUserProfile.assignedRepName || 'Operador Vitality',
                role: currentUserProfile.role,
                expectedSenderPhone: normalizedExpectedPhone,
                expectedSenderDisplay: effectiveWhatsAppDisplay
              }
            },
            '*'
          );
        }
      } catch (_) {}
    };
    pingExt();
    const interval = window.setInterval(pingExt, 5500);
    return () => window.clearInterval(interval);
  }, [currentUserProfile, normalizedExpectedPhone, effectiveWhatsAppDisplay, isMobileDevice]);

  // Auto-guardado en segundo plano de borrador para evitar pérdida de progreso al cambiar de vista o cerrar
  useEffect(() => {
    // Si ya enviamos la campaña o no hay nada escrito, no sobreescribir innecesariamente
    if (typeof window === 'undefined') return;
    try {
      const draftData = {
        wizardStep,
        campaignName,
        audienceMode,
        selectedOriginTab,
        selectedIds: Array.from(selectedIds),
        initialMessage,
        followUps,
        timingMode,
        scheduledDate,
        scheduledTime,
        jitterMinSec,
        jitterMaxSec,
        dailyBatchLimit,
        updatedAt: Date.now()
      };
      localStorage.setItem(LS_CAMPAIGN_DRAFT, JSON.stringify(draftData));
    } catch (e) {
      console.warn('Error guardando borrador:', e);
    }
  }, [
    wizardStep,
    campaignName,
    selectedOriginTab,
    selectedIds,
    initialMessage,
    followUps,
    timingMode,
    scheduledDate,
    scheduledTime,
    jitterMinSec,
    jitterMaxSec,
    dailyBatchLimit
  ]);

  const handleDiscardDraft = () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(LS_CAMPAIGN_DRAFT);
    }
    setWizardStep(1);
    setCampaignName(`Campaña Vitality — ${initialSourceTab || 'Expo M'}`);
    setInitialMessage(templates[0]?.body || DEFAULT_MESSAGE_TEMPLATES[0].body);
    setSelectedIds(new Set(preselectedLeadIds));
    showToast('Borrador descartado');
  };

  // Listen for CRM selection events and live WhatsApp extension telemetry
  useEffect(() => {
    const handleMsg = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return;
      const { type, leadIds, accountVerification, state, extensionInstalled } = e.data;

      if ((type === 'VITALITY_CRM_SELECTION' || type === 'Vitality_CRM_SELECTION') && Array.isArray(leadIds)) {
        if (leadIds.length > 0) {
          setAudienceMode('manual');
          setSelectedIds(new Set(leadIds));
        }
      }

      // Actualizar estado EN VIVO desde PONG, STATUS_UPDATED o WA_LIVE_STATUS
      if (
        type === 'VITALITY_TICKTOOL_PONG' ||
        type === 'Vitality_TICKTOOL_PONG' ||
        type === 'VITALITY_TICKTOOL_STATUS_UPDATED' ||
        type === 'Vitality_TICKTOOL_STATUS_UPDATED' ||
        type === 'VITALITY_WA_LIVE_STATUS'
      ) {
        const st = state || e.data.payload || {};
        const detectedNum =
          st?.accountVerification?.connectedNumber ||
          st?.connectedNumber ||
          e.data.connectedNumber ||
          null;
        setWaLiveState((prev) => ({
          extInstalled: extensionInstalled !== undefined ? Boolean(extensionInstalled) : true,
          extVersion: st?.extensionVersion || e.data.extensionVersion || prev.extVersion,
          waConnected: Boolean(st?.waConnected ?? e.data.waConnected ?? prev.waConnected),
          connectedNumber: detectedNum || prev.connectedNumber,
          lastHeartbeatAt: st?.lastHeartbeatAt || Date.now(),
          isPaused: Boolean(st?.isPaused ?? prev.isPaused),
          dailyDispatchedCount: Number(st?.dailyDispatchedCount ?? prev.dailyDispatchedCount),
          dailyLimit: Number(st?.dailyLimit ?? prev.dailyLimit)
        }));
      }

      // Verificación de cuenta recibida desde la extensión Vitality WS Dispatcher
      const verification = accountVerification || state?.accountVerification;
      if (verification) {
        const number = verification.connectedNumber || null;
        const normConn = normalizeSessionWhatsAppPhone(number).normalized;
        const localMatch =
          !normalizedExpectedPhone ||
          !normConn ||
          normConn === normalizedExpectedPhone ||
          normConn.slice(-9) === normalizedExpectedPhone.slice(-9);
        const isAuth = Boolean(verification.isAuthorized) && localMatch;
        setWaAccountState({
          checked: true,
          isAuthorized: isAuth,
          connectedNumber: number,
          statusReason: isAuth ? 'AUTHORIZED' : 'UNAUTHORIZED_ACCOUNT'
        });

        if (!isAuth && normConn && normalizedExpectedPhone) {
          setIsUnauthorizedAccountModalOpen(true);
        }
      }

      if (type === 'VITALITY_ACCOUNT_SECURITY_ALERT' || type === 'Vitality_ACCOUNT_SECURITY_ALERT') {
        const num = e.data.connectedNumber || null;
        setWaAccountState({
          checked: true,
          isAuthorized: false,
          connectedNumber: num,
          statusReason: 'UNAUTHORIZED_ACCOUNT'
        });
        setIsUnauthorizedAccountModalOpen(true);
      }
    };
    window.addEventListener('message', handleMsg);
    return () => window.removeEventListener('message', handleMsg);
  }, [normalizedExpectedPhone]);

  // Sync audience selection when switching origin tab in 'tab' mode
  const getLeadTab = (l: LeadData) => (l.sheetTab && l.sheetTab.trim() !== '' ? l.sheetTab : VITALITY_DEFAULT_FALLBACK_TAB);

    const isInitialMount = useRef<boolean>(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      // Si ya teníamos un borrador con selectedIds, respetarlo
      if (savedDraft?.selectedIds && savedDraft.selectedIds.length > 0) {
        return;
      }
    }
    if (audienceMode === 'tab') {
      const matching = allLeads.filter((l) =>
        selectedOriginTab === '__ALL__' ? true : getLeadTab(l) === selectedOriginTab
      );
      setSelectedIds(new Set(matching.map((l) => l.id)));
      setCampaignName(
        `Campaña WS — ${selectedOriginTab === '__ALL__' ? 'Base General' : selectedOriginTab}`
      );
      if (audTableRef.current) {
        audTableRef.current.scrollTop = 0;
      }
    }
  }, [audienceMode, selectedOriginTab, allLeads]);

  // Filtered and sorted leads for Step 1 table (strictly respects selected bottom tab filter!)
  const visibleAudienceLeads = useMemo(() => {
    const q = audienceSearch.trim().toLowerCase();
    const filtered = allLeads.filter((l) => {
      if (selectedOriginTab !== '__ALL__' && getLeadTab(l) !== selectedOriginTab) {
        return false;
      }
      if (!q) return true;
      return (
        (l.nombreMadre || '').toLowerCase().includes(q) ||
        (l.celular || '').toLowerCase().includes(q) ||
        getLeadTab(l).toLowerCase().includes(q) ||
        (l.distrito || '').toLowerCase().includes(q)
      );
    });
    return filtered.slice().sort((a, b) => {
      const aSel = selectedIds.has(a.id) ? 1 : 0;
      const bSel = selectedIds.has(b.id) ? 1 : 0;
      if (aSel !== bSel) return bSel - aSel;
      return 0;
    });
  }, [allLeads, selectedIds, selectedOriginTab, audienceSearch]);

  const selectedLeadsList = useMemo(() => {
    return allLeads.filter((l) => selectedIds.has(l.id));
  }, [allLeads, selectedIds]);

  const validSelectedLeads = useMemo(() => {
    return selectedLeadsList.filter((l) => normalizePeruPhone(l.celular).valid);
  }, [selectedLeadsList]);

  const invalidSelectedCount = selectedLeadsList.length - validSelectedLeads.length;

  const samplePreviewLead: LeadData = useMemo(() => {
    if (validSelectedLeads.length > 0) {
      return validSelectedLeads[previewLeadIndex % validSelectedLeads.length];
    }
    return (
      allLeads[0] || {
        id: 'demo-1',
        nombreMadre: 'Cindy Huarcaya Castañeda',
        celular: '984549686',
        distrito: 'Bellavista Callao',
        sheetTab: VITALITY_DEFAULT_FALLBACK_TAB,
        timestamp: '',
        nivelPreocupacion: 10,
        conocimientoDano: '',
        edadHijos: '',
        preguntaCondicional: '',
        respuestaCondicional: '',
        interesSolucion: 'Sí',
        observaciones: ''
      }
    );
  }, [validSelectedLeads, previewLeadIndex, allLeads]);

  // Follow-up handlers
  const handleAddFollowUp = () => {
    const nextNum = followUps.length + 1;
    setFollowUps((prev) => [
      ...prev,
      {
        id: `fu-${Date.now()}`,
        stepNumber: nextNum,
        delayValue: 5,
        delayUnit: 'minutes',
        delayLabel: '5 min',
        delayMs: 5 * 60 * 1000,
        customDateTime: toLocalDateTimeInputValue(Date.now() + 5 * 60 * 1000),
        messageTemplate:
          'Hola {First Name}, ¿tuviste oportunidad de revisar el mensaje anterior? Quedo atento para apoyarte.'
      }
    ]);
  };

  const handleUpdateFollowUpDelay = (id: string, presetLabel: string) => {
    const preset = DELAY_PRESETS.find((p) => p.label === presetLabel) || DELAY_PRESETS[1];
    setFollowUps((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        if (presetLabel === 'custom_datetime') {
          const defaultDt = f.customDateTime || toLocalDateTimeInputValue(Date.now() + 5 * 60 * 1000);
          const parsed = new Date(defaultDt).getTime();
          const diffMs = !isNaN(parsed) ? Math.max(60 * 1000, parsed - Date.now()) : 5 * 60 * 1000;
          return {
            ...f,
            delayLabel: 'custom_datetime',
            delayUnit: 'datetime',
            customDateTime: defaultDt,
            delayMs: diffMs
          };
        }
        if (presetLabel === 'custom_rel') {
          const val = Math.max(1, f.delayValue || 5);
          const unit: 'minutes' | 'hours' | 'days' =
            f.delayUnit === 'minutes' || f.delayUnit === 'hours' || f.delayUnit === 'days' ? f.delayUnit : 'minutes';
          const unitMs = unit === 'minutes' ? 60 * 1000 : unit === 'days' ? 24 * 3600 * 1000 : 3600 * 1000;
          return {
            ...f,
            delayLabel: 'custom_rel',
            delayValue: val,
            delayUnit: unit,
            delayMs: val * unitMs
          };
        }
        return {
          ...f,
          delayValue: preset.value,
          delayUnit: preset.unit,
          delayLabel: preset.label,
          delayMs: preset.ms
        };
      })
    );
  };

  const handleUpdateFollowUpCustomRel = (
    id: string,
    newVal: number,
    newUnit: 'minutes' | 'hours' | 'days'
  ) => {
    const val = Math.max(1, Number(newVal) || 1);
    const unitMs = newUnit === 'minutes' ? 60 * 1000 : newUnit === 'days' ? 24 * 3600 * 1000 : 3600 * 1000;
    setFollowUps((prev) =>
      prev.map((f) =>
        f.id === id
          ? {
              ...f,
              delayLabel: 'custom_rel',
              delayValue: val,
              delayUnit: newUnit,
              delayMs: val * unitMs
            }
          : f
      )
    );
  };

  const handleUpdateFollowUpDateTime = (id: string, newDateTime: string) => {
    const parsed = new Date(newDateTime).getTime();
    const diffMs = !isNaN(parsed) ? Math.max(30 * 1000, parsed - Date.now()) : 5 * 60 * 1000;
    setFollowUps((prev) =>
      prev.map((f) =>
        f.id === id
          ? {
              ...f,
              delayLabel: 'custom_datetime',
              delayUnit: 'datetime',
              customDateTime: newDateTime,
              delayMs: diffMs
            }
          : f
      )
    );
  };

  const handleUpdateFollowUpText = (id: string, text: string) => {
    setFollowUps((prev) => prev.map((f) => (f.id === id ? { ...f, messageTemplate: text } : f)));
  };

  const handleRemoveFollowUp = (id: string) => {
    setFollowUps((prev) =>
      prev
        .filter((f) => f.id !== id)
        .map((f, idx) => ({
          ...f,
          stepNumber: idx + 1
        }))
    );
  };

  const insertPlaceholder = (placeholder: string) => {
    setInitialMessage((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${placeholder}`);
  };

  // Save Campaign to Firestore
  const handleSaveCampaign = async () => {
    if (validSelectedLeads.length === 0) return;

    if (!normalizedExpectedPhone) {
      if (onOpenWhatsAppAccountModal) {
        onOpenWhatsAppAccountModal();
      } else {
        alert('Configura primero tu número principal de WhatsApp en tu sesión para poder encolar campañas.');
      }
      return;
    }

    // Validación dinámica contra la cuenta vinculada a esta sesión
    if (waLiveState.waConnected && normalizedConnectedPhone && !isAccountMatched) {
      setIsUnauthorizedAccountModalOpen(true);
      return;
    }
    if (waAccountState.checked && !waAccountState.isAuthorized) {
      setIsUnauthorizedAccountModalOpen(true);
      return;
    }

    setIsSaving(true);
    setSaveSuccessBanner(null);

    let scheduledStartAt = Date.now();
    if (timingMode === 'scheduled' && scheduledDate && scheduledTime) {
      const parsed = new Date(`${scheduledDate}T${scheduledTime}:00`).getTime();
      if (!isNaN(parsed)) scheduledStartAt = parsed;
    }

    const senderDisplayName =
      currentUserProfile?.displayName || currentUserProfile?.assignedRepName || 'Operador Vitality';

    const result = await createCampaignAndOutbox({
      name: campaignName.trim() || 'Campaña Vitality WS',
      audienceSource: audienceMode === 'tab' ? selectedOriginTab : 'Selección Manual',
      leads: validSelectedLeads,
      initialMessage,
      followUps,
      attachments: campaignAttachments,
      stopOnReply,
      timingMode,
      scheduledStartAt,
      jitterMinSec,
      jitterMaxSec,
      dailyBatchLimit,
      senderUid: currentUserProfile?.uid || '',
      senderEmail: currentUserProfile?.email || '',
      senderName: senderDisplayName,
      senderPhone: normalizedExpectedPhone,
      senderDisplay: effectiveWhatsAppDisplay || `+${normalizedExpectedPhone}`
    });

    // Notify Chrome extension if installed + push full outbox items with attachments (Vitality WS Dispatcher)
    try {
      const pushPayload = {
        items: result.outboxItems,
        campaignId: result.campaign.id,
        campaignName: result.campaign.name,
        dispatchImmediately: timingMode === 'now',
        authorizedNumber: normalizedExpectedPhone,
        senderUid: currentUserProfile?.uid || '',
        senderEmail: currentUserProfile?.email || ''
      };
      window.postMessage({ type: 'Vitality_TICKTOOL_PUSH_QUEUE', payload: pushPayload, ...pushPayload }, '*');
      window.postMessage({ type: 'VITALITY_TICKTOOL_PUSH_QUEUE', payload: pushPayload, ...pushPayload }, '*');
      window.postMessage({ type: 'Vitality_WS_DISPATCH_CAMPAIGN', campaignId: result.campaign.id, totalQueued: result.outboxItems.length }, '*');
    } catch (e) {}

    setIsSaving(false);
    setSaveSuccessBanner(
      `Campaña "${result.campaign.name}" guardada (${effectiveWhatsAppDisplay || `+${normalizedExpectedPhone}`}) • ${result.campaign.totalContacts} contactos, ${result.outboxItems.length} mensajes en cola.`
    );
    setTimeout(() => {
      setActiveSection('queue');
    }, 1100);
  };

  // Simulator helper: simulate dispatching next pending message with jitter
  const handleSimulateNextDispatch = async () => {
    if (simPaused) return;
    const nextPending = outbox.find((item) => item.status === 'pending');
    if (!nextPending) {
      setSimLog((prev) => [`[${new Date().toLocaleTimeString()}] Sin mensajes pendientes en cola.`, ...prev]);
      return;
    }

    const jitterMs = Math.floor(Math.random() * (110000 - 45000 + 1)) + 45000;
    const jitterSec = Math.round(jitterMs / 1000);
    setSimActiveItem(nextPending);
    setSimJitterCountdown(jitterSec);

    setSimLog((prev) => [
      `[Jitter] Delay aleatorio: ${jitterSec}s para ${nextPending.displayName} +${nextPending.normalizedPhone}`,
      `[WhatsApp Web] web.whatsapp.com/send?phone=${nextPending.normalizedPhone}`,
      ...prev
    ]);

    await updateOutboxItemStatus(nextPending.id, 'dispatched');
    setSimLog((prev) => [
      `[Enviado] ${nextPending.displayName} • ${nextPending.stepLabel} -> dispatched.`,
      ...prev
    ]);
  };

  // Simulator helper: simulate inbound reply trigger
  const handleSimulateInboundReply = async (item: WhatsAppOutboxItem) => {
    const res = await handleInboundProspectReply(
      item.normalizedPhone,
      `¡Hola! Sí me interesa agendar la demo de cocina y salud de Royal Prestige para mi familia.`
    );
    setSimLog((prev) => [
      `[Inbound Stop] Respuesta detectada de ${item.displayName} +${item.normalizedPhone}.`,
      `[Firestore] Marcado como replied y ${res.cancelledFollowUps} seguimientos cancelados.`,
      ...prev
    ]);
  };

  // Visibilidad por rol: sales_rep ve solo sus propias campañas; ultra_admin/superadmin ven todas con filtro por remitente
  const isOwnedByCurrentUser = (record: { senderUid?: string; senderEmail?: string; senderPhone?: string }) => {
    if (!currentUserProfile) return true;
    const myUid = currentUserProfile.uid;
    const myEmail = (currentUserProfile.email || '').toLowerCase();
    const myPhone9 = normalizedExpectedPhone.slice(-9);
    const recPhone9 = String(record.senderPhone || '').replace(/\D/g, '').slice(-9);
    if (record.senderUid && myUid && record.senderUid === myUid) return true;
    if (record.senderEmail && myEmail && record.senderEmail.toLowerCase() === myEmail) return true;
    if (recPhone9 && myPhone9 && recPhone9 === myPhone9) return true;
    return false;
  };

  const uniqueSenders = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    campaigns.forEach((c) => {
      const key = c.senderUid || c.senderEmail || c.senderPhone || '__LEGACY__';
      if (!map.has(key)) {
        const label =
          c.senderName || c.senderEmail || c.senderDisplay || (c.senderPhone ? `+${c.senderPhone}` : 'Histórico sin remitente');
        map.set(key, {
          key,
          label: c.senderDisplay && !label.includes(c.senderDisplay) ? `${label} (${c.senderDisplay})` : label
        });
      }
    });
    return Array.from(map.values());
  }, [campaigns]);

  const scopedCampaigns = useMemo(() => {
    return campaigns.filter((c) => {
      if (!isAdminRole) {
        return isOwnedByCurrentUser(c);
      }
      if (senderFilter !== 'ALL') {
        const key = c.senderUid || c.senderEmail || c.senderPhone || '__LEGACY__';
        return key === senderFilter;
      }
      return true;
    });
  }, [campaigns, isAdminRole, senderFilter, currentUserProfile, normalizedExpectedPhone]);

  const scopedCampaignIds = useMemo(() => new Set(scopedCampaigns.map((c) => c.id)), [scopedCampaigns]);

  const scopedOutbox = useMemo(() => {
    return outbox.filter((o) => {
      if (!isAdminRole) {
        return isOwnedByCurrentUser(o) || scopedCampaignIds.has(o.campaignId);
      }
      if (senderFilter !== 'ALL') {
        const key = o.senderUid || o.senderEmail || o.senderPhone || '__LEGACY__';
        return key === senderFilter || scopedCampaignIds.has(o.campaignId);
      }
      return true;
    });
  }, [outbox, isAdminRole, senderFilter, scopedCampaignIds, currentUserProfile, normalizedExpectedPhone]);

  // Índice rápido de último envío y respuesta por teléfono para enriquecer columnas de Audiencia
  const outboxStatsByPhone = useMemo(() => {
    const map = new Map<string, { lastDispatchedAt: number | null; replied: boolean; totalSent: number }>();
    outbox.forEach((o) => {
      const p9 = String(o.normalizedPhone || '').replace(/\D/g, '').slice(-9);
      if (!p9) return;
      const prev = map.get(p9) || { lastDispatchedAt: null, replied: false, totalSent: 0 };
      if (o.status === 'dispatched' || o.status === 'replied') {
        prev.totalSent += 1;
        const ts = Number(o.dispatchedAt || o.updatedAt || 0);
        if (ts > (prev.lastDispatchedAt || 0)) prev.lastDispatchedAt = ts;
      }
      if (o.status === 'replied') prev.replied = true;
      map.set(p9, prev);
    });
    return map;
  }, [outbox]);

  // Estadísticas reales por campaña + auto-completado cuando pending === 0
  const campaignOutboxStats = useMemo(() => {
    const map = new Map<string, { total: number; pending: number; dispatched: number; replied: number; cancelled: number }>();
    outbox.forEach((o) => {
      if (!o.campaignId) return;
      const cur = map.get(o.campaignId) || { total: 0, pending: 0, dispatched: 0, replied: 0, cancelled: 0 };
      cur.total += 1;
      if (o.status === 'pending') cur.pending += 1;
      else if (o.status === 'dispatched') cur.dispatched += 1;
      else if (o.status === 'replied') cur.replied += 1;
      else if (o.status === 'cancelled') cur.cancelled += 1;
      map.set(o.campaignId, cur);
    });
    return map;
  }, [outbox]);

  const autoCompletedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!outboxHydrated || campaigns.length === 0) return;
    campaigns.forEach((cmp) => {
      if (cmp.status === 'completed' || cmp.status === 'cancelled') return;
      if (autoCompletedIdsRef.current.has(cmp.id)) return;
      const st = campaignOutboxStats.get(cmp.id);
      if (st && st.total > 0 && st.pending === 0 && (st.dispatched > 0 || st.replied > 0)) {
        autoCompletedIdsRef.current.add(cmp.id);
        toggleCampaignStatus(cmp.id, 'completed').catch(() => {
          autoCompletedIdsRef.current.delete(cmp.id);
        });
      }
    });
  }, [outboxHydrated, campaigns, campaignOutboxStats]);

  // Repetir campaña (Toda la audiencia o Solo sin respuesta)
  const handleRepeatCampaign = (cmp: WhatsAppCampaign, mode: 'all' | 'no_reply' = 'no_reply') => {
    const campOutboxItems = outbox.filter((o) => o.campaignId === cmp.id);
    const repliedPhones = new Set(
      campOutboxItems
        .filter((o) => o.status === 'replied')
        .map((o) => String(o.normalizedPhone || '').replace(/\D/g, '').slice(-9))
    );
    const idSet = new Set<string>();
    const fullLeadsSource = leads.length > 0 ? leads : allLeads;
    const existingIds = new Set(fullLeadsSource.map((l) => l.id));

    const addIfEligible = (leadId: string, phoneRaw?: string) => {
      if (mode === 'no_reply') {
        const p9 = String(phoneRaw || '').replace(/\D/g, '').slice(-9);
        if (p9 && repliedPhones.has(p9)) return;
      }
      if (leadId) idSet.add(leadId);
    };

    if (Array.isArray(cmp.selectedLeadIds)) {
      cmp.selectedLeadIds.forEach((lid) => {
        const found = fullLeadsSource.find((l) => l.id === lid);
        if (found) addIfEligible(found.id, found.celular);
      });
    }
    campOutboxItems.forEach((o) => {
      if (o.leadId && existingIds.has(o.leadId)) {
        addIfEligible(o.leadId, o.normalizedPhone || o.phone);
      } else {
        const normO = normalizePeruPhone(o.normalizedPhone || o.phone).normalized;
        if (normO) {
          const matchByPhone = fullLeadsSource.find((l) => normalizePeruPhone(l.celular).normalized === normO);
          if (matchByPhone) addIfEligible(matchByPhone.id, matchByPhone.celular);
        }
      }
    });

    const matchedLeads = fullLeadsSource.filter((l) => idSet.has(l.id));
    const uniqueOriginTabs = Array.from(new Set(matchedLeads.map((l) => getLeadTab(l)).filter(Boolean)));
    const resolvedTab =
      uniqueOriginTabs.length === 1 ? uniqueOriginTabs[0] : '__ALL__';

    setUseSpreadFilteredLeads(false);
    setAudienceMode('manual');
    setAudienceSearch('');
    setSelectedOriginTab(resolvedTab);
    setSelectedIds(idSet);

    const cleanBaseName = String(cmp.name || 'Campaña Vitality').replace(/\s*\(Repetición\)$/i, '').trim();
    setCampaignName(`${cleanBaseName} (Repetición)`);
    setInitialMessage(cmp.initialMessage || '');
    setStopOnReply(cmp.stopOnReply !== false);

    if (Array.isArray(cmp.followUps) && cmp.followUps.length > 0) {
      setFollowUps(
        cmp.followUps.map((fu, idx) => ({
          ...fu,
          id: `fu-rep-${Date.now()}-${idx}`,
          stepNumber: idx + 1
        }))
      );
    } else {
      setFollowUps([]);
    }

    const firstWithAtt = campOutboxItems.find((o) => Array.isArray(o.attachments) && o.attachments.length > 0);
    if (firstWithAtt && Array.isArray(firstWithAtt.attachments)) {
      setCampaignAttachments(
        firstWithAtt.attachments
          .filter((a) => Boolean(a && a.dataUrl))
          .map((a, idx) => ({
            id: a.id || `att-rep-${Date.now()}-${idx}`,
            name: a.name,
            type: a.type,
            size: a.size,
            dataUrl: a.dataUrl
          }))
      );
    } else {
      setCampaignAttachments([]);
    }

    setTimingMode(cmp.timingMode || 'now');
    setJitterMinSec(cmp.jitterMinSec || 45);
    setJitterMaxSec(cmp.jitterMaxSec || 110);
    setDailyBatchLimit(cmp.dailyBatchLimit || 35);
    setWizardStep(1);
    setActiveSection('wizard');
    showToast(
      `Campaña cargada (${idSet.size} contacto(s)${mode === 'no_reply' ? ' sin respuesta' : ''})`
    );
  };

  const isItemArchived = (item: WhatsAppOutboxItem) =>
    archivedOutboxIds.has(item.id) || Boolean((item as any).archived);

  const activeOutboxItems = useMemo(
    () => scopedOutbox.filter((i) => !isItemArchived(i)),
    [scopedOutbox, archivedOutboxIds]
  );
  const archivedOutboxCount = useMemo(
    () => scopedOutbox.filter((i) => isItemArchived(i)).length,
    [scopedOutbox, archivedOutboxIds]
  );

  const pendingOutboxCount = activeOutboxItems.filter((i) => i.status === 'pending').length;
  const dispatchedOutboxCount = activeOutboxItems.filter((i) => i.status === 'dispatched').length;
  const repliedOutboxCount = activeOutboxItems.filter((i) => i.status === 'replied').length;
  const cancelledOutboxCount = activeOutboxItems.filter((i) => i.status === 'cancelled').length;
  const activeBatchProgress = Math.min(dailyBatchLimit, dispatchedOutboxCount + repliedOutboxCount);

  const campaignTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    scopedCampaigns.forEach((c) => {
      if (c.id) map[c.id] = c.name || c.id;
    });
    scopedOutbox.forEach((o) => {
      if (o.campaignId && !map[o.campaignId]) {
        map[o.campaignId] = o.campaignName || `Campaña (${o.campaignId.slice(-6)})`;
      }
    });
    return map;
  }, [scopedCampaigns, scopedOutbox]);

  const filteredOutbox = useMemo(() => {
    const q = outboxSearch.trim().toLowerCase();
    return scopedOutbox.filter((item) => {
      const archived = isItemArchived(item);
      if (outboxStatusFilter === 'archived') {
        if (!archived) return false;
      } else {
        if (archived) return false;
        if (outboxStatusFilter !== 'all' && item.status !== outboxStatusFilter) return false;
      }
      if (includedCampaignIdSet.size > 0) {
        if (!includedCampaignIdSet.has(item.campaignId)) return false;
      } else if (outboxCampaignFilter !== 'all' && item.campaignId !== outboxCampaignFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.displayName || ''} ${item.normalizedPhone || ''} ${item.renderedMessage || ''} ${campaignTitleMap[item.campaignId] || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedOutbox, archivedOutboxIds, outboxStatusFilter, outboxCampaignFilter, includedCampaignIdSet, outboxSearch, campaignTitleMap]);

  // Pestañas disponibles para el selector sheetTab (limitadas a allowedTabs si viene definido)
  const availableSheetTabsForFilter = useMemo(() => {
    if (Array.isArray(allowedTabs) && allowedTabs.length > 0) {
      return Array.from(new Set(allowedTabs.map((t) => String(t || '').trim()).filter(Boolean)));
    }
    const tabSet = new Set<string>(sheetTabs.map((t) => String(t || '').trim()).filter(Boolean));
    scopedCampaigns.forEach((c) => {
      if (Array.isArray(c.originTabs)) {
        c.originTabs.forEach((t) => {
          const clean = String(t || '').trim();
          if (clean) tabSet.add(clean);
        });
      } else if (c.audienceSource && c.audienceSource !== '__ALL__' && c.audienceSource !== '__MANUAL__') {
        tabSet.add(c.audienceSource);
      }
    });
    return Array.from(tabSet);
  }, [allowedTabs, sheetTabs, scopedCampaigns]);

  // Construye el payload de exclusión/inclusión para sincronizar contactos de una campaña con el Spread
  const buildCampaignExclusionEntry = (cmp: WhatsAppCampaign): ExcludedCampaignFilterEntry => {
    const campOutboxItems = outbox.filter((o) => o.campaignId === cmp.id);
    const leadIdSet = new Set<string>(Array.isArray(cmp.selectedLeadIds) ? cmp.selectedLeadIds.filter(Boolean) : []);
    const phoneSet = new Set<string>();

    campOutboxItems.forEach((o) => {
      if (o.leadId) leadIdSet.add(o.leadId);
      const norm = normalizePeruPhone(o.normalizedPhone || o.phone).normalized;
      if (norm) phoneSet.add(norm);
    });

    if (leadIdSet.size > 0) {
      allLeads.forEach((l) => {
        if (leadIdSet.has(l.id)) {
          const norm = normalizePeruPhone(l.celular).normalized;
          if (norm) phoneSet.add(norm);
        }
      });
    }

    return {
      campaignId: cmp.id,
      campaignName: cmp.name || 'Campaña',
      leadIds: Array.from(leadIdSet),
      phones: Array.from(phoneSet)
    };
  };

  // Campañas filtradas y ordenadas según activePreviewFilter
  const filteredScopedCampaigns = useMemo(() => {
    const allowedTabSet =
      Array.isArray(allowedTabs) && allowedTabs.length > 0
        ? new Set(allowedTabs.map((t) => String(t || '').trim().toLowerCase()))
        : null;

    const list = scopedCampaigns.filter((cmp) => {
      const st = campaignOutboxStats.get(cmp.id);
      const pendingCount = st?.pending || 0;
      const totalCount = st?.total || cmp.totalMessagesQueued || 0;
      const effectiveStatus =
        cmp.status === 'cancelled'
          ? 'cancelled'
          : cmp.status === 'paused'
          ? 'paused'
          : cmp.status === 'completed' || (totalCount > 0 && pendingCount === 0 && (st?.dispatched || 0) + (st?.replied || 0) > 0)
          ? 'completed'
          : cmp.status;

      if (activePreviewFilter.status !== 'all' && effectiveStatus !== activePreviewFilter.status) {
        return false;
      }

      const cmpTabs = Array.isArray(cmp.originTabs) && cmp.originTabs.length > 0
        ? cmp.originTabs
        : cmp.audienceSource && cmp.audienceSource !== '__ALL__' && cmp.audienceSource !== '__MANUAL__'
        ? [cmp.audienceSource]
        : [];

      if (allowedTabSet && cmpTabs.length > 0) {
        const hasAllowed = cmpTabs.some((t) => allowedTabSet.has(String(t || '').trim().toLowerCase()));
        if (!hasAllowed) return false;
      }

      if (activePreviewFilter.sheetTab !== 'all') {
        const targetTab = activePreviewFilter.sheetTab.trim().toLowerCase();
        const matchesTab = cmpTabs.some((t) => String(t || '').trim().toLowerCase() === targetTab);
        if (!matchesTab) return false;
      }

      if (activePreviewFilter.replyStatus === 'replied') {
        if ((st?.replied || 0) === 0) return false;
      } else if (activePreviewFilter.replyStatus === 'not_replied') {
        if ((st?.replied || 0) > 0) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      const diff = (b.createdAt || 0) - (a.createdAt || 0);
      return activePreviewFilter.dateSort === 'asc' ? -diff : diff;
    });

    return list;
  }, [scopedCampaigns, campaignOutboxStats, activePreviewFilter, allowedTabs]);

  // Alerta preventiva "Texto primero" cuando se adjunta media a leads fríos
  const coldLeadsInSelectionCount = useMemo(() => {
    return validSelectedLeads.filter((l) => {
      const p9 = normalizePeruPhone(l.celular).digits;
      const st = outboxStatsByPhone.get(p9);
      return !st || st.totalSent === 0;
    }).length;
  }, [validSelectedLeads, outboxStatsByPhone]);

  const handleArchiveIds = (ids: string[]) => {
    if (ids.length === 0) return;
    const next = new Set(archivedOutboxIds);
    ids.forEach((id) => next.add(id));
    persistArchivedSet(next);
    setSelectedOutboxIds((prev) => {
      const n = new Set(prev);
      ids.forEach((id) => n.delete(id));
      return n;
    });
  };

  const handleUnarchiveIds = (ids: string[]) => {
    if (ids.length === 0) return;
    const next = new Set(archivedOutboxIds);
    ids.forEach((id) => next.delete(id));
    persistArchivedSet(next);
    setSelectedOutboxIds((prev) => {
      const n = new Set(prev);
      ids.forEach((id) => n.delete(id));
      return n;
    });
  };

  const handleDeleteOutboxItem = async (itemId: string) => {
    if (!window.confirm('¿Eliminar definitivamente este mensaje de la cola?')) return;
    const nextOutbox = outbox.filter((o) => o.id !== itemId);
    setOutbox(nextOutbox);
    setSelectedOutboxIds((prev) => {
      const n = new Set(prev);
      n.delete(itemId);
      return n;
    });
    try {
      await deleteOutboxItem(itemId);
      window.postMessage(
        {
          type: 'VITALITY_TICKTOOL_PUSH_QUEUE',
          items: nextOutbox,
          payload: { items: nextOutbox }
        },
        '*'
      );
      showToast('Mensaje eliminado de la cola');
    } catch (err) {
      console.warn('Error eliminando mensaje de la cola:', err);
      showToast('Error al eliminar mensaje');
    }
  };

  const handleDeleteOutboxIds = async (idsToDelete: string[]) => {
    if (idsToDelete.length === 0) return;
    if (!window.confirm(`¿Eliminar definitivamente ${idsToDelete.length} mensaje(s) de la cola?`)) return;
    const deleteSet = new Set(idsToDelete);
    const nextOutbox = outbox.filter((o) => !deleteSet.has(o.id));
    setOutbox(nextOutbox);
    setSelectedOutboxIds(new Set());
    try {
      await deleteMultipleOutboxItems(idsToDelete);
      window.postMessage(
        {
          type: 'VITALITY_TICKTOOL_PUSH_QUEUE',
          items: nextOutbox,
          payload: { items: nextOutbox }
        },
        '*'
      );
      showToast(`${idsToDelete.length} mensaje(s) eliminados de la cola`);
    } catch (err) {
      console.warn('Error eliminando mensajes de la cola:', err);
      showToast('Error al eliminar mensajes');
    }
  };

  const handleEmergencyHaltAll = async () => {
    if (!window.confirm('⚠️ PARADA DE EMERGENCIA: ¿Pausar todas las campañas y cancelar todos los mensajes pendientes en cola?')) {
      return;
    }
    const res = await cancelAllCampaignsAndHaltDispatcher();
    showToast(`Parada ejecutada: ${res.cancelledCampaigns} campañas pausadas, ${res.cancelledItems} mensajes cancelados`);
  };

  const contentNode = (
    <div
      style={{
        background: '#FFFFFF',
        borderRadius: isStandalone ? '0' : '16px',
        width: '100%',
        maxWidth: isStandalone ? '100%' : '1060px',
        height: isStandalone ? '100%' : 'auto',
        minHeight: isStandalone ? '0' : 'auto',
        maxHeight: isStandalone ? '100%' : '92vh',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: isStandalone ? 'none' : '0 24px 60px rgba(15, 23, 42, 0.25)',
        border: isStandalone ? 'none' : '1px solid #E2E8F0',
        overflow: 'hidden',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
        flex: isStandalone ? 1 : undefined
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Header Bar */}
      <div
        style={{
          padding: '12px 20px',
          background: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 60%, #311042 100%)',
          color: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              background: 'rgba(16, 185, 129, 0.2)',
              border: '1px solid rgba(16, 185, 129, 0.45)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#34D399'
            }}
          >
            <SvgIcon.Zap />
          </div>
          <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, letterSpacing: '-0.01em' }}>
            Campañas WhatsApp
          </h3>

          {/* Indicador EN VIVO de WhatsApp Web + Cuenta de Sesión */}
          <button
            type="button"
            onClick={() => onOpenWhatsAppAccountModal && onOpenWhatsAppAccountModal()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '4px 10px',
              borderRadius: '999px',
              border: isMobileDevice
                ? '1px solid rgba(251, 191, 36, 0.5)'
                : !normalizedExpectedPhone
                ? '1px solid rgba(251, 191, 36, 0.6)'
                : !waLiveState.extInstalled
                ? '1px solid rgba(248, 113, 113, 0.55)'
                : !waLiveState.waConnected
                ? '1px solid rgba(251, 191, 36, 0.55)'
                : !isAccountMatched
                ? '1px solid rgba(239, 68, 68, 0.85)'
                : '1px solid rgba(52, 211, 153, 0.65)',
              background: isMobileDevice
                ? 'rgba(245, 158, 11, 0.16)'
                : !normalizedExpectedPhone
                ? 'rgba(245, 158, 11, 0.18)'
                : !waLiveState.extInstalled
                ? 'rgba(239, 68, 68, 0.18)'
                : !waLiveState.waConnected
                ? 'rgba(245, 158, 11, 0.18)'
                : !isAccountMatched
                ? 'rgba(239, 68, 68, 0.3)'
                : 'rgba(16, 185, 129, 0.22)',
              color: '#FFFFFF',
              fontSize: '0.71rem',
              fontWeight: 700,
              cursor: onOpenWhatsAppAccountModal ? 'pointer' : 'default'
            }}
            title="Haz clic para vincular o cambiar tu número principal de WhatsApp Web"
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: isMobileDevice
                  ? '#FBBF24'
                  : !normalizedExpectedPhone
                  ? '#FBBF24'
                  : !waLiveState.extInstalled
                  ? '#F87171'
                  : !waLiveState.waConnected
                  ? '#FBBF24'
                  : !isAccountMatched
                  ? '#EF4444'
                  : '#34D399',
                boxShadow:
                  waLiveState.extInstalled && waLiveState.waConnected && isAccountMatched
                    ? '0 0 8px #34D399'
                    : 'none'
              }}
            />
            <span>
              {isMobileDevice
                ? `📱 Móvil (consulta) • ${effectiveWhatsAppDisplay || 'Sin número'}`
                : !normalizedExpectedPhone
                ? 'Configurar mi WhatsApp Web'
                : !waLiveState.extInstalled
                ? `Extensión no detectada • Mi WS: ${effectiveWhatsAppDisplay}`
                : !waLiveState.waConnected
                ? `Esperando WhatsApp Web • ${effectiveWhatsAppDisplay}`
                : !isAccountMatched
                ? `⚠️ Cuenta distinta (+${normalizedConnectedPhone}) ≠ ${effectiveWhatsAppDisplay}`
                : `EN VIVO • ${effectiveWhatsAppDisplay}`}
            </span>
          </button>
        </div>

        {/* Navigation Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setActiveSection('wizard')}
            style={{
              border: 'none',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              background: activeSection === 'wizard' ? '#10B981' : 'rgba(255,255,255,0.1)',
              color: '#FFFFFF',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <SvgIcon.Layers />
            <span>Campañas</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('queue')}
            style={{
              border: 'none',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              background: activeSection === 'queue' ? '#10B981' : 'rgba(255,255,255,0.1)',
              color: '#FFFFFF',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <SvgIcon.Inbox />
            <span>Cola</span>
            <span
              style={{
                background: 'rgba(0,0,0,0.3)',
                padding: '1px 6px',
                borderRadius: '999px',
                fontSize: '0.68rem'
              }}
            >
              {pendingOutboxCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('preview')}
            style={{
              border: '1px solid rgba(194, 244, 231, 0.35)',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              background: activeSection === 'preview' ? '#533B87' : 'rgba(83, 59, 135, 0.35)',
              color: '#EBF1F5',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <SvgIcon.Cpu />
            <span>Extensión</span>
          </button>
          {onClose && !isStandalone && (
            <button
              type="button"
              onClick={onClose}
              style={{
                border: 'none',
                background: 'rgba(255,255,255,0.12)',
                color: '#FFFFFF',
                width: '30px',
                height: '30px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontWeight: 700
              }}
              title="Cerrar"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Banner de Borrador Activo */}
      {savedDraft && (
        <div
          style={{
            background: '#FEF3C7',
            borderBottom: '1px solid #FCD34D',
            padding: '6px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.74rem',
            color: '#92400E'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span>📝</span>
            <span><strong>Borrador recuperado:</strong> Se han restaurado tus avances y configuración de campaña previa.</span>
          </div>
          <button
            type="button"
            onClick={handleDiscardDraft}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#B45309',
              fontSize: '0.72rem',
              fontWeight: 700,
              cursor: 'pointer',
              textDecoration: 'underline'
            }}
          >
            Descartar borrador
          </button>
        </div>
      )}

      {/* Sub-bar with Stepper when in Wizard mode */}
      {activeSection === 'wizard' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: '8px',
            padding: '10px 20px',
            background: '#F8FAFC',
            borderBottom: '1px solid #E2E8F0'
          }}
        >
          {[
            { step: 1, title: '1. Audiencia', sub: `${validSelectedLeads.length} válidos` },
            { step: 2, title: '2. Mensaje', sub: `1 + ${followUps.length} seguimiento` },
            { step: 3, title: '3. Envío', sub: `${jitterMinSec}s–${jitterMaxSec}s • ${dailyBatchLimit}/día` },
            { step: 4, title: '4. Confirmar', sub: 'Guardar y Encolar' }
          ].map((item) => {
            const isCurrent = wizardStep === item.step;
            const isDone = wizardStep > item.step;
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => setWizardStep(item.step as 1 | 2 | 3 | 4)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '8px 12px',
                  borderRadius: '10px',
                  border: isCurrent
                    ? '1.5px solid #533B87'
                    : isDone
                    ? '1px solid #86EFAC'
                    : '1px solid #E2E8F0',
                  background: isCurrent ? '#F5F3FF' : isDone ? '#F0FDF4' : '#FFFFFF',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 0.15s ease'
                }}
              >
                <span
                  style={{
                    fontSize: '0.76rem',
                    fontWeight: 800,
                    color: isCurrent ? '#533B87' : isDone ? '#15803D' : '#334155'
                  }}
                >
                  {isDone ? '✓ ' : ''}
                  {item.title}
                </span>
                <span style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '2px' }}>{item.sub}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Scrollable Content Area */}
      <div style={{ padding: '18px 20px', overflowY: 'auto', flex: 1, background: '#F8FAFC' }}>
        {saveSuccessBanner && (
          <div
            style={{
              marginBottom: '14px',
              padding: '12px 16px',
              borderRadius: '10px',
              background: '#ECFDF5',
              border: '1px solid #6EE7B7',
              color: '#065F46',
              fontSize: '0.84rem',
              fontWeight: 700
            }}
          >
            {saveSuccessBanner}
          </div>
        )}

        {/* ==================== SECTION 1: WIZARD 4 PASOS ==================== */}
        {activeSection === 'wizard' && (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
            {/* PASO 1: AUDIENCE */}
            {wizardStep === 1 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minHeight: 0 }}>
                <div
                  style={{
                    background: '#FFFFFF',
                    padding: '16px',
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    flex: 1,
                    minHeight: 0
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <h4 style={{ margin: 0, fontSize: '0.92rem', color: '#0F172A', fontWeight: 800 }}>
                        Audiencia
                      </h4>
                      <span
                        style={{
                          background: '#F1F5F9',
                          color: '#475569',
                          border: '1px solid #CBD5E1',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          fontSize: '0.74rem',
                          fontWeight: 700
                        }}
                      >
                        {selectedOriginTab === '__ALL__' ? 'Todas las pestañas' : selectedOriginTab}
                      </span>
                      {Array.isArray(filteredLeads) && (
                        <button
                          type="button"
                          onClick={() => setUseSpreadFilteredLeads((prev) => !prev)}
                          style={{
                            border: useSpreadFilteredLeads ? '1px solid #2563EB' : '1px solid #CBD5E1',
                            background: useSpreadFilteredLeads ? '#EFF6FF' : '#FFFFFF',
                            color: useSpreadFilteredLeads ? '#1D4ED8' : '#475569',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            fontSize: '0.7rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                          title="Alternar entre los filtros activos del Spread y todos los leads"
                        >
                          {useSpreadFilteredLeads ? `Filtros Spread (${filteredLeads.length})` : `Toda la base (${leads.length})`}
                        </button>
                      )}
                      <div style={{ position: 'relative' }}>
                        <button
                          type="button"
                          onClick={() => setIsColumnMenuOpen((prev) => !prev)}
                          style={{
                            border: '1px solid #CBD5E1',
                            background: '#FFFFFF',
                            color: '#334155',
                            padding: '3px 9px',
                            borderRadius: '6px',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          Columnas ⚙
                        </button>
                        {isColumnMenuOpen && (
                          <div
                            style={{
                              position: 'absolute',
                              top: 'calc(100% + 4px)',
                              left: 0,
                              zIndex: 30,
                              background: '#FFFFFF',
                              border: '1px solid #CBD5E1',
                              borderRadius: '10px',
                              padding: '8px 10px',
                              boxShadow: '0 12px 24px rgba(15,23,42,0.16)',
                              minWidth: '175px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px'
                            }}
                          >
                            <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase' }}>
                              Columnas visibles
                            </div>
                            {EXTRA_AUDIENCE_COLUMNS.map((col) => (
                              <label
                                key={col.key}
                                style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '0.74rem', fontWeight: 600, color: '#0F172A', cursor: 'pointer' }}
                              >
                                <input
                                  type="checkbox"
                                  checked={visibleExtraCols.includes(col.key)}
                                  onChange={() => toggleExtraCol(col.key)}
                                />
                                <span>{col.label}</span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Audience Stats Pills */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <span
                        style={{
                          background: '#ECFDF5',
                          color: '#059669',
                          border: '1px solid #A7F3D0',
                          padding: '5px 10px',
                          borderRadius: '8px',
                          fontSize: '0.76rem',
                          fontWeight: 800
                        }}
                      >
                        ✓ {validSelectedLeads.length} válidos
                      </span>
                      {invalidSelectedCount > 0 && (
                        <span
                          style={{
                            background: '#FEF2F2',
                            color: '#DC2626',
                            border: '1px solid #FECACA',
                            padding: '5px 10px',
                            borderRadius: '8px',
                            fontSize: '0.75rem',
                            fontWeight: 700
                          }}
                        >
                          {invalidSelectedCount} inválidos
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Search & Manual Checkbox Controls */}
                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      background: '#F8FAFC',
                      padding: '8px 10px',
                      borderRadius: '10px',
                      border: '1px solid #E2E8F0'
                    }}
                  >
                    <div style={{ position: 'relative', flex: 1, minWidth: '220px' }}>
                      <span
                        style={{
                          position: 'absolute',
                          left: '10px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: '#64748B',
                          display: 'flex',
                          alignItems: 'center',
                          pointerEvents: 'none'
                        }}
                      >
                        <SvgIcon.Search />
                      </span>
                      <input
                        type="text"
                        value={audienceSearch}
                        onChange={(e) => setAudienceSearch(e.target.value)}
                        placeholder="Buscar contacto, teléfono, grupo o distrito..."
                        style={{
                          width: '100%',
                          padding: '7px 30px 7px 32px',
                          borderRadius: '8px',
                          border: '1.5px solid #CBD5E1',
                          fontSize: '0.78rem',
                          boxSizing: 'border-box'
                        }}
                      />
                      {audienceSearch && (
                        <button
                          type="button"
                          onClick={() => setAudienceSearch('')}
                          style={{
                            position: 'absolute',
                            right: '8px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            border: 'none',
                            background: 'transparent',
                            color: '#64748B',
                            fontWeight: 900,
                            cursor: 'pointer'
                          }}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAudienceMode('manual');
                        setSelectedIds(new Set(visibleAudienceLeads.map((l) => l.id)));
                      }}
                      style={{
                        padding: '7px 11px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        color: '#2563EB'
                      }}
                    >
                      Seleccionar todos • {visibleAudienceLeads.length}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAudienceMode('manual');
                        setSelectedIds(new Set());
                      }}
                      style={{
                        padding: '7px 11px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        fontSize: '0.74rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        color: '#64748B'
                      }}
                    >
                      Limpiar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const digits = audienceSearch.replace(/\D/g, '');
                        setManualPhoneInput(digits || audienceSearch.trim());
                        setManualNameInput('');
                        setManualDistrictInput('');
                        setManualTabInput(selectedOriginTab === '__ALL__' ? (initialSourceTab || VITALITY_DEFAULT_FALLBACK_TAB) : selectedOriginTab);
                        setIsManualNumberModalOpen(true);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1.5px solid #059669',
                        background: '#ECFDF5',
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                        color: '#065F46'
                      }}
                    >
                      <SvgIcon.UserPlus />
                      <span>+ Número directo</span>
                    </button>
                  </div>

                  {/* Smart Prompt when search is empty or number not found */}
                  {visibleAudienceLeads.length === 0 && (
                    <div
                      style={{
                        padding: '12px 16px',
                        borderRadius: '10px',
                        background: '#F0F9FF',
                        border: '1.5px solid #BAE6FD',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontSize: '1.3rem' }}>📱</span>
                        <div>
                          <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0369A1' }}>
                            {audienceSearch.trim()
                              ? `El número o búsqueda "${audienceSearch.trim()}" no está en esta lista de leads`
                              : 'No hay leads para el filtro seleccionado'}
                          </div>
                          <div style={{ fontSize: '0.74rem', color: '#0284C7' }}>
                            Puedes agregar este número directamente para que reciba la campaña y sus seguimientos programados.
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const digits = audienceSearch.replace(/\D/g, '');
                          setManualPhoneInput(digits || audienceSearch.trim());
                          setManualNameInput('');
                          setManualDistrictInput('');
                          setManualTabInput(selectedOriginTab === '__ALL__' ? (initialSourceTab || VITALITY_DEFAULT_FALLBACK_TAB) : selectedOriginTab);
                          setIsManualNumberModalOpen(true);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '7px 14px',
                          borderRadius: '8px',
                          border: 'none',
                          background: '#0284C7',
                          color: '#FFFFFF',
                          fontSize: '0.78rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                          boxShadow: '0 2px 4px rgba(2,132,199,0.25)'
                        }}
                      >
                        <SvgIcon.UserPlus />
                        <span>+ Agregar "{audienceSearch.trim() || 'Número'}" al flujo</span>
                      </button>
                    </div>
                  )}

                  {/* Contact Checkbox Table (Fills complete vertical height) */}
                  <div
                    ref={audTableRef}
                    style={{
                      flex: 1,
                      minHeight: isStandalone ? 'calc(100vh - 420px)' : '340px',
                      maxHeight: isStandalone ? 'calc(100vh - 380px)' : '520px',
                      overflowY: 'auto',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px'
                    }}
                  >
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                      <thead style={{ background: '#F1F5F9', position: 'sticky', top: 0, zIndex: 2 }}>
                        <tr>
                          <th style={{ padding: '8px 10px', textAlign: 'left', width: '36px' }}>✓</th>
                          <th style={{ padding: '8px 10px', textAlign: 'left' }}>Contacto</th>
                          <th style={{ padding: '8px 10px', textAlign: 'left' }}>WhatsApp</th>
                          <th style={{ padding: '8px 10px', textAlign: 'left' }}>Origen</th>
                          <th style={{ padding: '8px 10px', textAlign: 'left' }}>Distrito</th>
                          {visibleExtraCols.includes('gestCall') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Gestión Call</th>}
                          {visibleExtraCols.includes('obserCalls') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Obs. Calls</th>}
                          {visibleExtraCols.includes('estadoCrm') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Estado CRM</th>}
                          {visibleExtraCols.includes('salesRep') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Asesor</th>}
                          {visibleExtraCols.includes('nivelPreocupacion') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Dolor</th>}
                          {visibleExtraCols.includes('lastSent') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Últ. Envío</th>}
                          {visibleExtraCols.includes('replied') && <th style={{ padding: '8px 10px', textAlign: 'left' }}>Respuesta</th>}
                          <th style={{ padding: '8px 10px', textAlign: 'left' }}>Estado</th>
                          {visibleExtraCols.includes('history') && <th style={{ padding: '8px 10px', textAlign: 'center' }}>Chat</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleAudienceLeads.map((lead) => {
                          const isChecked = selectedIds.has(lead.id);
                          const phoneInfo = normalizePeruPhone(lead.celular);
                          const waStats = outboxStatsByPhone.get(phoneInfo.digits);
                          return (
                            <tr
                              key={lead.id}
                              onClick={() => {
                                setAudienceMode('manual');
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(lead.id)) next.delete(lead.id);
                                  else next.add(lead.id);
                                  return next;
                                });
                              }}
                              style={{
                                borderTop: '1px solid #F1F5F9',
                                background: isChecked ? '#F5F3FF' : '#FFFFFF',
                                cursor: 'pointer'
                              }}
                            >
                              <td style={{ padding: '7px 10px' }}>
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {}}
                                  style={{ accentColor: '#533B87', cursor: 'pointer' }}
                                />
                              </td>
                              <td style={{ padding: '7px 10px', fontWeight: 700, color: '#0F172A' }}>
                                {lead.nombreMadre}
                                {lead.id.startsWith('lead-manual-') && (
                                  <span
                                    style={{
                                      marginLeft: '6px',
                                      fontSize: '0.62rem',
                                      background: '#FEF3C7',
                                      color: '#92400E',
                                      border: '1px solid #FCD34D',
                                      padding: '1px 5px',
                                      borderRadius: '4px',
                                      fontWeight: 800
                                    }}
                                  >
                                    Directo
                                  </span>
                                )}
                                {isChecked && (
                                  <span
                                    style={{
                                      marginLeft: '6px',
                                      fontSize: '0.64rem',
                                      background: '#DDD6FE',
                                      color: '#533B87',
                                      padding: '1px 6px',
                                      borderRadius: '999px',
                                      fontWeight: 800
                                    }}
                                  >
                                    Seleccionado
                                  </span>
                                )}
                              </td>
                              <td style={{ padding: '7px 10px', fontFamily: 'monospace', color: '#334155', whiteSpace: 'nowrap' }}>
                                {phoneInfo.display || lead.celular}
                              </td>
                              <td style={{ padding: '7px 10px' }}>
                                <span
                                  style={{
                                    background: '#EFF6FF',
                                    color: '#2563EB',
                                    padding: '2px 6px',
                                    borderRadius: '6px',
                                    fontSize: '0.7rem',
                                    fontWeight: 700,
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  {getLeadTab(lead)}
                                </span>
                              </td>
                              <td style={{ padding: '7px 10px', color: '#64748B' }}>{lead.distrito || '-'}</td>
                              {visibleExtraCols.includes('gestCall') && (
                                <td style={{ padding: '7px 10px', color: '#334155', fontSize: '0.72rem' }}>{lead.gestCall || '—'}</td>
                              )}
                              {visibleExtraCols.includes('obserCalls') && (
                                <td style={{ padding: '7px 10px', color: '#475569', fontSize: '0.72rem', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {lead.obserCalls || '—'}
                                </td>
                              )}
                              {visibleExtraCols.includes('estadoCrm') && (
                                <td style={{ padding: '7px 10px', fontSize: '0.7rem', fontWeight: 700, color: '#6B21A8' }}>
                                  {lead.estadoCrm || 'nuevo'}
                                </td>
                              )}
                              {visibleExtraCols.includes('salesRep') && (
                                <td style={{ padding: '7px 10px', fontSize: '0.72rem', color: '#475569' }}>{lead.salesRep || '—'}</td>
                              )}
                              {visibleExtraCols.includes('nivelPreocupacion') && (
                                <td style={{ padding: '7px 10px', fontSize: '0.72rem', fontWeight: 700, color: '#DC2626' }}>
                                  {lead.nivelPreocupacion ? `${lead.nivelPreocupacion}/10` : '—'}
                                </td>
                              )}
                              {visibleExtraCols.includes('lastSent') && (
                                <td style={{ padding: '7px 10px', fontSize: '0.7rem', color: '#475569', whiteSpace: 'nowrap' }}>
                                  {waStats?.lastDispatchedAt
                                    ? new Date(waStats.lastDispatchedAt).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit' })
                                    : 'Sin envío'}
                                </td>
                              )}
                              {visibleExtraCols.includes('replied') && (
                                <td style={{ padding: '7px 10px', fontSize: '0.7rem', fontWeight: 700, color: waStats?.replied ? '#059669' : '#94A3B8' }}>
                                  {waStats?.replied ? '✓ Respondió' : '—'}
                                </td>
                              )}
                              <td style={{ padding: '7px 10px', whiteSpace: 'nowrap' }}>
                                {phoneInfo.valid ? (
                                  <span style={{ color: '#059669', fontWeight: 700, fontSize: '0.72rem' }}>
                                    ● Válido
                                  </span>
                                ) : (
                                  <span style={{ color: '#DC2626', fontWeight: 700, fontSize: '0.72rem' }}>
                                    ✕ Inválido
                                  </span>
                                )}
                              </td>
                              {visibleExtraCols.includes('history') && (
                                <td
                                  style={{ padding: '7px 8px', textAlign: 'center' }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (!phoneInfo.normalized) return;
                                    setHistoryDrawerContact({
                                      phoneNormalized: phoneInfo.normalized,
                                      phoneDisplay: phoneInfo.display || lead.celular,
                                      leadName: lead.nombreMadre,
                                      leadId: lead.id
                                    });
                                  }}
                                >
                                  <button
                                    type="button"
                                    style={{
                                      border: '1px solid #CBD5E1',
                                      background: '#FFFFFF',
                                      borderRadius: '6px',
                                      padding: '2px 7px',
                                      cursor: 'pointer',
                                      fontSize: '0.74rem'
                                    }}
                                    title="Ver historial canónico de conversación"
                                  >
                                    💬
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    disabled={validSelectedLeads.length === 0}
                    onClick={() => setWizardStep(2)}
                    style={{
                      background: '#533B87',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '10px 20px',
                      fontSize: '0.84rem',
                      fontWeight: 800,
                      cursor: validSelectedLeads.length > 0 ? 'pointer' : 'not-allowed',
                      opacity: validSelectedLeads.length > 0 ? 1 : 0.5
                    }}
                  >
                    Siguiente: Mensaje ➔
                  </button>
                </div>
              </div>
            )}

            {/* PASO 2: MESSAGE & FOLLOW-UPS */}
            {wizardStep === 2 && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                  gap: '16px',
                  alignItems: 'start'
                }}
              >
                {/* Left Column: Message Editor & Follow-up Tree */}
                <div
                  style={{
                    background: '#FFFFFF',
                    padding: '16px',
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
                  }}
                >
                  <div>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px' }}>
                      Nombre de la Campaña
                    </label>
                    <input
                      type="text"
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>

                  {/* Quick Templates with CRUD */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <span>📋 Plantillas Disponibles ({templates.length})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setInitialMessage('');
                          setCampaignAttachments([]);
                          setActiveTemplateId(null);
                          showToast('Editor reiniciado en blanco');
                        }}
                        style={{
                          fontSize: '0.68rem',
                          background: 'transparent',
                          border: 'none',
                          color: '#6366F1',
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: '2px 4px'
                        }}
                      >
                        + Mensaje en blanco
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {templates.map((tpl) => {
                        const isActive = activeTemplateId === tpl.id;
                        const hasAttachments = Boolean(tpl.attachments && tpl.attachments.length > 0);
                        return (
                          <div
                            key={tpl.id}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              borderRadius: '8px',
                              border: isActive ? '1.5px solid #6366F1' : '1px solid #E2E8F0',
                              background: isActive ? '#EEF2FF' : '#F8FAFC',
                              padding: '2px 4px 2px 8px',
                              gap: '4px',
                              boxShadow: isActive ? '0 1px 3px rgba(99,102,241,0.15)' : 'none',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => handleApplyTemplate(tpl)}
                              title="Haz clic para cargar mensaje y sus archivos adjuntos"
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: isActive ? '#4338CA' : '#1E293B',
                                fontSize: '0.72rem',
                                fontWeight: isActive ? 800 : 600,
                                cursor: 'pointer',
                                padding: '2px 0',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                            >
                              <span>{tpl.title}</span>
                              {hasAttachments && (
                                <span
                                  title={`${tpl.attachments?.length} archivo(s) adjunto(s)`}
                                  style={{
                                    fontSize: '0.62rem',
                                    background: isActive ? '#4338CA' : '#E2E8F0',
                                    color: isActive ? '#FFFFFF' : '#475569',
                                    padding: '1px 5px',
                                    borderRadius: '6px',
                                    fontWeight: 800
                                  }}
                                >
                                  📎 {tpl.attachments?.length}
                                </span>
                              )}
                            </button>

                            {/* Edit Template Title / Content */}
                            <button
                              type="button"
                              title="Editar o renombrar plantilla"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleStartEditTemplate(tpl);
                              }}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#64748B',
                                cursor: 'pointer',
                                padding: '3px',
                                borderRadius: '4px',
                                display: 'flex',
                                alignItems: 'center'
                              }}
                            >
                              <SvgIcon.Edit3 />
                            </button>

                            {/* Delete Template */}
                            <button
                              type="button"
                              title="Eliminar plantilla"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteTemplate(tpl);
                              }}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#94A3B8',
                                cursor: 'pointer',
                                padding: '2px 4px',
                                borderRadius: '4px',
                                fontSize: '0.72rem',
                                fontWeight: 800
                              }}
                              onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = '#DC2626')}
                              onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = '#94A3B8')}
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Dynamic Placeholders */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0F172A' }}>
                        Mensaje Inicial
                      </span>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        {['{First Name}', '{Display Name}', '{Phone}', '{Distrito}', '{Origen}'].map((ph) => (
                          <button
                            key={ph}
                            type="button"
                            onClick={() => insertPlaceholder(ph)}
                            style={{
                              padding: '2px 7px',
                              borderRadius: '6px',
                              border: '1px solid #CBD5E1',
                              background: '#F8FAFC',
                              color: '#1E293B',
                              fontSize: '0.68rem',
                              fontFamily: 'monospace',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            + {ph}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      value={initialMessage}
                      onChange={(e) => setInitialMessage(e.target.value)}
                      rows={4}
                      style={{
                        width: '100%',
                        padding: '10px',
                        borderRadius: '8px',
                        border: '1.5px solid #CBD5E1',
                        fontSize: '0.82rem',
                        lineHeight: 1.45,
                        fontFamily: 'inherit',
                        resize: 'vertical',
                        boxSizing: 'border-box'
                      }}
                    />

                    {/* File Attachment Box for Campaign */}
                    <div
                      style={{
                        marginTop: '8px',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        background: '#F8FAFC',
                        border: '1px dashed #94A3B8',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#334155', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          <SvgIcon.Paperclip />
                          <span>Adjuntar Archivos</span>
                        </span>
                        <label
                          style={{
                            padding: '5px 12px',
                            borderRadius: '7px',
                            background: '#0F172A',
                            color: '#FFFFFF',
                            fontSize: '0.73rem',
                            fontWeight: 800,
                            cursor: 'pointer'
                          }}
                        >
                          + Adjuntar
                          <input
                            type="file"
                            multiple
                            accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                            onChange={handleCampaignFileChange}
                            style={{ display: 'none' }}
                          />
                        </label>
                      </div>
                      {campaignAttachments.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {campaignAttachments.map((att) => (
                            <div
                              key={att.id}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '4px 9px',
                                borderRadius: '7px',
                                background: '#ECFDF5',
                                border: '1px solid #6EE7B7',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                color: '#065F46'
                              }}
                            >
                              {att.type.startsWith('image/') && att.dataUrl ? (
                                <img
                                  src={att.dataUrl}
                                  alt={att.name}
                                  style={{ width: '22px', height: '22px', objectFit: 'cover', borderRadius: '4px' }}
                                />
                              ) : (
                                <SvgIcon.File />
                              )}
                              <span style={{ maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {att.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => setCampaignAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  color: '#DC2626',
                                  fontWeight: 900,
                                  cursor: 'pointer',
                                  padding: '0 2px'
                                }}
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Alerta preventiva "Texto primero" (Salud Meta) */}
                    {campaignAttachments.length > 0 && coldLeadsInSelectionCount > 0 && (
                      <div
                        style={{
                          marginTop: '10px',
                          padding: '9px 12px',
                          borderRadius: '8px',
                          background: '#FFFBEB',
                          border: '1px solid #FCD34D',
                          color: '#92400E',
                          fontSize: '0.74rem',
                          fontWeight: 700
                        }}
                      >
                        ⚠️ Recomendación anti-spam Meta: Tienes {coldLeadsInSelectionCount} lead(s) sin contacto previo y adjuntaste archivo/imagen. En primer contacto en frío suele responder mejor enviar solo texto y mandar flyer en el seguimiento.
                      </div>
                    )}

                    {/* Guardar como Plantilla Button & Update Active */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!initialMessage.trim()) {
                            alert('Escribe un mensaje antes de guardarlo como plantilla.');
                            return;
                          }
                          setSaveTemplateTitle('');
                          setIsSaveTemplateModalOpen(true);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '6px 12px',
                          borderRadius: '8px',
                          border: '1.5px solid #6366F1',
                          background: '#EEF2FF',
                          color: '#4338CA',
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                          transition: 'background 0.15s ease'
                        }}
                      >
                        <SvgIcon.Save />
                        <span>Guardar como plantilla</span>
                        {campaignAttachments.length > 0 && (
                          <span
                            style={{
                              background: '#4338CA',
                              color: '#FFFFFF',
                              padding: '1px 6px',
                              borderRadius: '8px',
                              fontSize: '0.64rem',
                              fontWeight: 800
                            }}
                          >
                            +{campaignAttachments.length} {campaignAttachments.length === 1 ? 'adjunto' : 'adjuntos'}
                          </span>
                        )}
                      </button>

                      {activeTemplateId && (
                        <button
                          type="button"
                          onClick={() => {
                            const target = templates.find((t) => t.id === activeTemplateId);
                            if (!target) return;
                            const updated = templates.map((t) =>
                              t.id === activeTemplateId
                                ? { ...t, body: initialMessage, attachments: campaignAttachments }
                                : t
                            );
                            persistTemplates(updated);
                            showToast(`Plantilla "${target.title}" actualizada con los cambios actuales`);
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            background: 'transparent',
                            border: 'none',
                            color: '#4F46E5',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          <span>↻ Actualizar plantilla seleccionada</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Follow-ups Chain */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <SvgIcon.GitBranch />
                        <span>Seguimientos • {followUps.length}</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleAddFollowUp}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '8px',
                          border: '1px solid #10B981',
                          background: '#ECFDF5',
                          color: '#059669',
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          cursor: 'pointer'
                        }}
                      >
                        + Añadir
                      </button>
                    </div>

                    {followUps.map((fu, idx) => {
                      const humanTimingLabel =
                        fu.delayLabel === 'custom_datetime' && fu.customDateTime
                          ? `${new Date(fu.customDateTime).toLocaleString('es-PE', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}`
                          : fu.delayLabel === 'custom_rel'
                          ? `+${fu.delayValue} ${
                              fu.delayUnit === 'minutes' ? 'min' : fu.delayUnit === 'days' ? 'días' : 'h'
                            }`
                          : DELAY_PRESETS.find((p) => p.label === fu.delayLabel)?.displayLabel || `+${fu.delayLabel}`;

                      return (
                        <div
                          key={fu.id}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '10px',
                            background: '#F8FAFC',
                            border: '1px solid #CBD5E1',
                            borderLeft: '4px solid #533B87',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#533B87' }}>
                                Seguimiento #{idx + 1}
                              </span>
                              <select
                                value={fu.delayLabel}
                                onChange={(e) => handleUpdateFollowUpDelay(fu.id, e.target.value)}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #CBD5E1',
                                  fontSize: '0.73rem',
                                  fontWeight: 700,
                                  background: '#FFFFFF',
                                  color: '#0F172A'
                                }}
                              >
                                {DELAY_PRESETS.map((p) => (
                                  <option key={p.label} value={p.label}>
                                    {p.displayLabel}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveFollowUp(fu.id)}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#EF4444',
                                cursor: 'pointer',
                                fontSize: '0.75rem',
                                fontWeight: 700
                              }}
                            >
                              Eliminar
                            </button>
                          </div>

                          {/* Custom Relative Delay Inputs */}
                          {fu.delayLabel === 'custom_rel' && (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '6px 8px',
                                borderRadius: '8px',
                                background: '#EEF2FF',
                                border: '1px solid #C7D2FE',
                                flexWrap: 'wrap'
                              }}
                            >
                              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#3730A3', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <SvgIcon.Clock />
                                <span>Enviar tras:</span>
                              </span>
                              <input
                                type="number"
                                min={1}
                                max={999}
                                value={fu.delayValue || 5}
                                onChange={(e) =>
                                  handleUpdateFollowUpCustomRel(
                                    fu.id,
                                    Number(e.target.value) || 1,
                                    fu.delayUnit === 'minutes' || fu.delayUnit === 'hours' || fu.delayUnit === 'days'
                                      ? fu.delayUnit
                                      : 'minutes'
                                  )
                                }
                                style={{
                                  width: '64px',
                                  padding: '4px 7px',
                                  borderRadius: '6px',
                                  border: '1px solid #818CF8',
                                  fontSize: '0.75rem',
                                  fontWeight: 800,
                                  color: '#1E1B4B'
                                }}
                              />
                              <select
                                value={
                                  fu.delayUnit === 'minutes' || fu.delayUnit === 'hours' || fu.delayUnit === 'days'
                                    ? fu.delayUnit
                                    : 'minutes'
                                }
                                onChange={(e) =>
                                  handleUpdateFollowUpCustomRel(
                                    fu.id,
                                    fu.delayValue || 5,
                                    e.target.value as 'minutes' | 'hours' | 'days'
                                  )
                                }
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #818CF8',
                                  fontSize: '0.74rem',
                                  fontWeight: 700,
                                  background: '#FFFFFF',
                                  color: '#1E1B4B'
                                }}
                              >
                                <option value="minutes">minutos</option>
                                <option value="hours">horas</option>
                                <option value="days">días</option>
                              </select>
                            </div>
                          )}

                          {/* Exact Date & Time Picker */}
                          {fu.delayLabel === 'custom_datetime' && (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '6px 8px',
                                borderRadius: '8px',
                                background: '#ECFDF5',
                                border: '1px solid #6EE7B7',
                                flexWrap: 'wrap'
                              }}
                            >
                              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#065F46', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <SvgIcon.Calendar />
                                <span>Fecha y hora:</span>
                              </span>
                              <input
                                type="datetime-local"
                                value={fu.customDateTime || toLocalDateTimeInputValue(Date.now() + 5 * 60 * 1000)}
                                onChange={(e) => handleUpdateFollowUpDateTime(fu.id, e.target.value)}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #10B981',
                                  fontSize: '0.74rem',
                                  fontWeight: 700,
                                  background: '#FFFFFF',
                                  color: '#064E3B'
                                }}
                              />
                            </div>
                          )}

                          {/* Quick Timing Shortcut Pills */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                            {[
                              { k: '1 min', lbl: '+1 min' },
                              { k: '5 min', lbl: '+5 min' },
                              { k: '15 min', lbl: '+15 min' },
                              { k: '1 hour', lbl: '+1h' },
                              { k: '24 hours', lbl: '+24h' },
                              { k: 'custom_datetime', lbl: 'Calendario' }
                            ].map((qp) => {
                              const active = fu.delayLabel === qp.k;
                              return (
                                <button
                                  key={qp.k}
                                  type="button"
                                  onClick={() => handleUpdateFollowUpDelay(fu.id, qp.k)}
                                  style={{
                                    padding: '2px 7px',
                                    borderRadius: '6px',
                                    border: active ? '1px solid #533B87' : '1px solid #CBD5E1',
                                    background: active ? '#533B87' : '#FFFFFF',
                                    color: active ? '#FFFFFF' : '#475569',
                                    fontSize: '0.67rem',
                                    fontWeight: 700,
                                    cursor: 'pointer'
                                  }}
                                >
                                  {qp.lbl}
                                </button>
                              );
                            })}
                            <span
                              style={{
                                marginLeft: 'auto',
                                fontSize: '0.67rem',
                                color: '#059669',
                                fontWeight: 800,
                                background: '#ECFDF5',
                                padding: '2px 7px',
                                borderRadius: '6px',
                                border: '1px solid #A7F3D0'
                              }}
                            >
                              {humanTimingLabel}
                            </span>
                          </div>

                          <textarea
                            value={fu.messageTemplate}
                            onChange={(e) => handleUpdateFollowUpText(fu.id, e.target.value)}
                            rows={2}
                            style={{
                              width: '100%',
                              padding: '8px',
                              borderRadius: '6px',
                              border: '1px solid #CBD5E1',
                              fontSize: '0.78rem',
                              fontFamily: 'inherit',
                              boxSizing: 'border-box'
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Stop on Reply Switch */}
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: '10px',
                      background: stopOnReply ? '#ECFDF5' : '#F8FAFC',
                      border: `1px solid ${stopOnReply ? '#6EE7B7' : '#E2E8F0'}`,
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <SvgIcon.Shield />
                      <span>Detener seguimiento al recibir respuesta</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={stopOnReply}
                      onChange={(e) => setStopOnReply(e.target.checked)}
                      style={{ width: '18px', height: '18px', accentColor: '#10B981', cursor: 'pointer' }}
                    />
                  </label>
                </div>

                {/* Right Column: Real-Time WhatsApp Bubble Preview */}
                <div
                  style={{
                    background: '#EFEAE2',
                    borderRadius: '14px',
                    border: '1px solid #CBD5E1',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column'
                  }}
                >
                  {/* WhatsApp Header */}
                  <div
                    style={{
                      background: '#075E54',
                      color: '#FFFFFF',
                      padding: '10px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '50%',
                          background: '#128C7E',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontWeight: 800,
                          fontSize: '0.85rem'
                        }}
                      >
                        {extractLeadNames(samplePreviewLead).firstName.charAt(0)}
                      </div>
                      <div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                          {extractLeadNames(samplePreviewLead).displayName}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: '#A7F3D0' }}>
                          {normalizePeruPhone(samplePreviewLead.celular).display} • en línea
                        </div>
                      </div>
                    </div>

                    {validSelectedLeads.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setPreviewLeadIndex((i) => i + 1)}
                        style={{
                          border: '1px solid rgba(255,255,255,0.3)',
                          background: 'rgba(255,255,255,0.12)',
                          color: '#FFFFFF',
                          borderRadius: '6px',
                          padding: '4px 8px',
                          fontSize: '0.68rem',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                      >
                        <SvgIcon.Refresh />
                        <span>{(previewLeadIndex % validSelectedLeads.length) + 1}/{validSelectedLeads.length}</span>
                      </button>
                    )}
                  </div>

                  {/* Chat Bubbles Canvas */}
                  <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px', minHeight: '290px' }}>
                    {/* Initial Message Bubble */}
                    <div
                      style={{
                        alignSelf: 'flex-end',
                        maxWidth: '88%',
                        background: '#D9FDD3',
                        color: '#111B21',
                        padding: '8px 12px',
                        borderRadius: '10px 0 10px 10px',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.12)',
                        fontSize: '0.8rem',
                        lineHeight: 1.45,
                        whiteSpace: 'pre-wrap'
                      }}
                    >
                      <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#059669', marginBottom: '3px' }}>
                        MENSAJE INICIAL
                      </div>
                      {campaignAttachments.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                          {campaignAttachments.map((att) =>
                            att.type.startsWith('image/') && att.dataUrl ? (
                              <img
                                key={att.id}
                                src={att.dataUrl}
                                alt={att.name}
                                style={{
                                  width: '100%',
                                  maxHeight: '130px',
                                  objectFit: 'cover',
                                  borderRadius: '6px',
                                  border: '1px solid rgba(0,0,0,0.08)'
                                }}
                              />
                            ) : (
                              <div
                                key={att.id}
                                style={{
                                  padding: '5px 8px',
                                  borderRadius: '6px',
                                  background: 'rgba(255,255,255,0.75)',
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  color: '#0F172A',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px'
                                }}
                              >
                                <SvgIcon.Paperclip />
                                <span>{att.name}</span>
                              </div>
                            )
                          )}
                        </div>
                      )}
                      {renderDynamicMessage(initialMessage, samplePreviewLead)}
                      <div style={{ fontSize: '0.64rem', color: '#667781', textAlign: 'right', marginTop: '4px' }}>
                        11:45 a.m. ✓✓
                      </div>
                    </div>

                    {/* Follow-up Bubbles */}
                    {followUps.map((fu, idx) => {
                      const humanBubbleLabel =
                        fu.delayLabel === 'custom_datetime' && fu.customDateTime
                          ? `${new Date(fu.customDateTime).toLocaleString('es-PE', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}`
                          : fu.delayLabel === 'custom_rel'
                          ? `+${fu.delayValue} ${
                              fu.delayUnit === 'minutes' ? 'min' : fu.delayUnit === 'days' ? 'días' : 'h'
                            }`
                          : DELAY_PRESETS.find((p) => p.label === fu.delayLabel)?.displayLabel || `+${fu.delayLabel}`;

                      return (
                        <div
                          key={fu.id}
                          style={{
                            alignSelf: 'flex-end',
                            maxWidth: '88%',
                            background: '#E7F8E3',
                            border: '1px dashed #10B981',
                            color: '#111B21',
                            padding: '8px 12px',
                            borderRadius: '10px 0 10px 10px',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                            fontSize: '0.78rem',
                            lineHeight: 1.4,
                            whiteSpace: 'pre-wrap'
                          }}
                        >
                          <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#533B87', marginBottom: '3px' }}>
                            SEGUIMIENTO #{idx + 1} • {humanBubbleLabel}
                          </div>
                          {renderDynamicMessage(fu.messageTemplate, samplePreviewLead)}
                          <div style={{ fontSize: '0.64rem', color: '#667781', textAlign: 'right', marginTop: '4px' }}>
                            {humanBubbleLabel} ✓✓
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Step Navigation Footer */}
                  <div
                    style={{
                      padding: '10px 14px',
                      background: '#F8FAFC',
                      borderTop: '1px solid #E2E8F0',
                      display: 'flex',
                      justifyContent: 'space-between'
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setWizardStep(1)}
                      style={{
                        padding: '8px 14px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      ⬅ Atrás
                    </button>
                    <button
                      type="button"
                      onClick={() => setWizardStep(3)}
                      style={{
                        padding: '8px 16px',
                        borderRadius: '8px',
                        border: 'none',
                        background: '#533B87',
                        color: '#FFFFFF',
                        fontSize: '0.8rem',
                        fontWeight: 800,
                        cursor: 'pointer'
                      }}
                    >
                      Siguiente: Envío ➔
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* PASO 3: TIMING & CADENCIA ANTI-BANEO */}
            {wizardStep === 3 && (
              <div
                style={{
                  background: '#FFFFFF',
                  padding: '18px',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px'
                }}
              >
                <div>
                  <h4 style={{ margin: 0, fontSize: '0.95rem', color: '#0F172A', fontWeight: 800 }}>
                    Paso 3: Envío y Cadencia
                  </h4>
                </div>

                {/* Start Mode Radio Cards */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                  <div
                    onClick={() => setTimingMode('now')}
                    style={{
                      padding: '14px',
                      borderRadius: '10px',
                      border: timingMode === 'now' ? '2px solid #10B981' : '1px solid #CBD5E1',
                      background: timingMode === 'now' ? '#ECFDF5' : '#F8FAFC',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <SvgIcon.Zap /> Enviar ahora
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748B', marginTop: '4px' }}>
                      Inicia el despacho escalonado entre {jitterMinSec}s y {jitterMaxSec}s.
                    </div>
                  </div>

                  <div
                    onClick={() => setTimingMode('scheduled')}
                    style={{
                      padding: '14px',
                      borderRadius: '10px',
                      border: timingMode === 'scheduled' ? '2px solid #533B87' : '1px solid #CBD5E1',
                      background: timingMode === 'scheduled' ? '#F5F3FF' : '#F8FAFC',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <SvgIcon.Calendar /> Programar inicio
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748B', marginTop: '4px' }}>
                      Ejecutar en la fecha y hora elegida.
                    </div>
                    {timingMode === 'scheduled' && (
                      <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="date"
                          value={scheduledDate}
                          onChange={(e) => setScheduledDate(e.target.value)}
                          style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.78rem' }}
                        />
                        <input
                          type="time"
                          value={scheduledTime}
                          onChange={(e) => setScheduledTime(e.target.value)}
                          style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.78rem' }}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Jitter & Daily Batch Configuration */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
                  <div style={{ padding: '14px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <SvgIcon.Clock /> Intervalo Aleatorio
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: '0.7rem', color: '#64748B', display: 'block' }}>Mínimo seg</label>
                        <input
                          type="number"
                          min={20}
                          max={300}
                          value={jitterMinSec}
                          onChange={(e) => setJitterMinSec(Number(e.target.value) || 45)}
                          style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', fontWeight: 700 }}
                        />
                      </div>
                      <span style={{ fontWeight: 800, marginTop: '14px' }}>a</span>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: '0.7rem', color: '#64748B', display: 'block' }}>Máximo seg</label>
                        <input
                          type="number"
                          min={30}
                          max={600}
                          value={jitterMaxSec}
                          onChange={(e) => setJitterMaxSec(Number(e.target.value) || 110)}
                          style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', fontWeight: 700 }}
                        />
                      </div>
                    </div>
                  </div>

                  <div style={{ padding: '14px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <SvgIcon.Shield /> Límite Diario
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <input
                        type="number"
                        min={5}
                        max={200}
                        value={dailyBatchLimit}
                        onChange={(e) => setDailyBatchLimit(Number(e.target.value) || 35)}
                        style={{ width: '110px', padding: '6px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontWeight: 800 }}
                      />
                      <span style={{ fontSize: '0.78rem', color: '#334155', fontWeight: 600 }}>
                        mensajes / día
                      </span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <button
                    type="button"
                    onClick={() => setWizardStep(2)}
                    style={{
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    ⬅ Atrás
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizardStep(4)}
                    style={{
                      padding: '9px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      background: '#533B87',
                      color: '#FFFFFF',
                      fontSize: '0.82rem',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    Siguiente: Confirmar ➔
                  </button>
                </div>
              </div>
            )}

            {/* PASO 4: REVIEW & GUARDAR EN FIRESTORE */}
            {wizardStep === 4 && (
              <div
                style={{
                  background: '#FFFFFF',
                  padding: '18px',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px'
                }}
              >
                <div>
                  <h4 style={{ margin: 0, fontSize: '0.98rem', color: '#0F172A', fontWeight: 800 }}>
                    Paso 4: Confirmar Campaña
                  </h4>
                  {validSelectedLeads.length === 0 && (
                    <div style={{ marginTop: '8px', padding: '8px 12px', borderRadius: '8px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#DC2626', fontSize: '0.78rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>⚠️ <strong>Sin destinatarios:</strong> Tu campaña no tiene contactos seleccionados (0 válidos).</span>
                      <button
                        type="button"
                        onClick={() => setWizardStep(1)}
                        style={{ border: 'none', background: '#DC2626', color: '#FFFFFF', padding: '4px 10px', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}
                      >
                        Ir a Seleccionar Contactos ➔
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                  <div style={{ padding: '12px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                    <div style={{ fontSize: '0.7rem', color: '#64748B' }}>Audiencia</div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0F172A' }}>
                      {validSelectedLeads.length} contactos
                    </div>
                    <div style={{ fontSize: '0.7rem', color: '#059669', fontWeight: 700 }}>
                      {audienceMode === 'tab' ? selectedOriginTab : 'Selección Manual'}
                    </div>
                  </div>

                  <div style={{ padding: '12px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                    <div style={{ fontSize: '0.7rem', color: '#64748B' }}>Secuencia Total</div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#533B87' }}>
                      {validSelectedLeads.length * (1 + followUps.length)} mensajes
                    </div>
                    <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                      1 Inicial + {followUps.length} Follow-up
                    </div>
                  </div>

                  <div style={{ padding: '12px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                    <div style={{ fontSize: '0.7rem', color: '#64748B' }}>Cadencia y Lote</div>
                    <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#059669' }}>
                      {jitterMinSec}s – {jitterMaxSec}s
                    </div>
                    <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                      Máx. {dailyBatchLimit} envíos/día • {stopOnReply ? 'Auto-Stop ON' : 'Auto-Stop OFF'}
                    </div>
                  </div>
                </div>

                <div style={{ padding: '12px 14px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: '0.78rem' }}>
                  <div style={{ fontWeight: 800, color: '#0F172A', marginBottom: '6px' }}>
                    Resumen de Secuencia:
                  </div>
                  <div style={{ marginBottom: '6px' }}>
                    <strong>• Inicial:</strong> {initialMessage}
                  </div>
                  {followUps.map((f, i) => (
                    <div key={f.id} style={{ marginBottom: '4px', color: '#334155' }}>
                      <strong>• Follow-up #{i + 1} +{f.delayLabel}:</strong> {f.messageTemplate}
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setWizardStep(3)}
                    style={{
                      padding: '9px 16px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    ⬅ Atrás
                  </button>

                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => {
                      if (validSelectedLeads.length === 0) {
                        alert('⚠️ Atención: Hay 0 contactos seleccionados para esta campaña. Por favor ve al Paso 1 (Audiencia) y selecciona tus contactos o elige "Seleccionar todos".');
                        setWizardStep(1);
                        return;
                      }
                      handleSaveCampaign();
                    }}
                    style={{
                      padding: '11px 22px',
                      borderRadius: '10px',
                      border: 'none',
                      background: 'linear-gradient(135deg, #10B981 0%, #059669 100%)',
                      color: '#FFFFFF',
                      fontSize: '0.86rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <SvgIcon.Send />
                    {isSaving ? 'Guardando...' : 'Guardar y Activar Cola'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== SECTION 2: OUTBOX QUEUE & CAMPAIGNS ==================== */}
        {activeSection === 'queue' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Status Summary Bar */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px' }}>
              {[
                { key: 'pending', label: 'Pendientes', count: pendingOutboxCount, bg: '#EFF6FF', color: '#2563EB' },
                { key: 'dispatched', label: 'Enviados', count: dispatchedOutboxCount, bg: '#ECFDF5', color: '#059669' },
                { key: 'replied', label: 'Respondidos', count: repliedOutboxCount, bg: '#F5F3FF', color: '#533B87' },
                { key: 'cancelled', label: 'Cancelados', count: cancelledOutboxCount, bg: '#FEF2F2', color: '#DC2626' },
                { key: 'archived', label: 'Archivados', count: archivedOutboxCount, bg: '#F1F5F9', color: '#475569' }
              ].map((st) => (
                <div
                  key={st.key}
                  onClick={() => setOutboxStatusFilter(outboxStatusFilter === st.key ? 'all' : st.key)}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '10px',
                    background: st.bg,
                    border: outboxStatusFilter === st.key ? `2px solid ${st.color}` : '1px solid rgba(0,0,0,0.06)',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: st.color }}>{st.label}</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800, color: st.color }}>{st.count}</div>
                </div>
              ))}
            </div>

            {/* Active Campaigns List (Filtrada por rol: vendedor ve solo las suyas; admin ve todas con filtro) */}
            {scopedCampaigns.length > 0 && (
              <div style={{ background: '#FFFFFF', padding: '14px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                  <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <SvgIcon.Folder /> {isAdminRole ? `Campañas del Equipo: ${filteredScopedCampaigns.length}/${scopedCampaigns.length}` : `Mis Campañas: ${filteredScopedCampaigns.length}/${scopedCampaigns.length}`}
                    </span>
                    {includedCampaignIds.length > 0 && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: '#10B981',
                          color: '#FFFFFF',
                          fontSize: '0.7rem',
                          fontWeight: 800,
                          border: '1px solid #059669'
                        }}
                        title="Campañas filtradas"
                      >
                        <SvgIcon.Filter />
                        <span>Filtradas ({includedCampaignIds.length})</span>
                        {onClearIncludedCampaigns && (
                          <button
                            type="button"
                            onClick={() => {
                              onClearIncludedCampaigns();
                              setOutboxCampaignFilter('all');
                              showToast('Filtro de campañas limpiado');
                            }}
                            style={{
                              border: 'none',
                              background: 'rgba(255,255,255,0.22)',
                              color: '#FFFFFF',
                              borderRadius: '4px',
                              padding: '0 4px',
                              fontSize: '0.66rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                              lineHeight: 1.3
                            }}
                            title="Quitar filtro"
                          >
                            ✕
                          </button>
                        )}
                      </span>
                    )}
                    {excludedCampaignIds.length > 0 && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: '#059669',
                          color: '#FFFFFF',
                          fontSize: '0.7rem',
                          fontWeight: 800,
                          border: '1px solid #047857'
                        }}
                        title="Campañas excluidas"
                      >
                        <SvgIcon.EyeOff />
                        <span>Excluidas ({excludedCampaignIds.length})</span>
                        {onClearExcludedCampaigns && (
                          <button
                            type="button"
                            onClick={() => {
                              onClearExcludedCampaigns();
                              showToast('Exclusiones de campañas limpiadas');
                            }}
                            style={{
                              border: 'none',
                              background: 'rgba(255,255,255,0.22)',
                              color: '#FFFFFF',
                              borderRadius: '4px',
                              padding: '0 4px',
                              fontSize: '0.66rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                              lineHeight: 1.3
                            }}
                            title="Quitar exclusiones"
                          >
                            ✕
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                  {isAdminRole && uniqueSenders.length > 1 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Remitente:</span>
                      <select
                        value={senderFilter}
                        onChange={(e) => setSenderFilter(e.target.value)}
                        style={{
                          padding: '4px 9px',
                          borderRadius: '7px',
                          border: '1px solid #CBD5E1',
                          fontSize: '0.73rem',
                          fontWeight: 700,
                          color: '#0F172A',
                          background: '#FFFFFF'
                        }}
                      >
                        <option value="ALL">Todos ({campaigns.length})</option>
                        {uniqueSenders.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Barra de Filtros Sincronizados (Cola <-> Spread) */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '7px',
                    flexWrap: 'wrap',
                    background: '#F8FAFC',
                    padding: '8px 10px',
                    borderRadius: '10px',
                    border: activePreviewFilter.applyToSpread ? '1.5px solid #10B981' : '1px solid #E2E8F0',
                    marginBottom: '10px'
                  }}
                >
                  {/* 1. Estado de campaña */}
                  <select
                    value={activePreviewFilter.status}
                    onChange={(e) =>
                      updatePreviewFilter({
                        status: e.target.value as CampaignPreviewFilterConfig['status']
                      })
                    }
                    style={{
                      padding: '5px 8px',
                      borderRadius: '7px',
                      border: '1px solid #CBD5E1',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: '#0F172A',
                      background: '#FFFFFF'
                    }}
                    title="Filtrar estado"
                  >
                    <option value="all">Estado: Todos</option>
                    <option value="completed">Finalizadas</option>
                    <option value="active">Activas</option>
                    <option value="scheduled">Programadas</option>
                    <option value="paused">Pausadas</option>
                    <option value="cancelled">Canceladas</option>
                  </select>

                  {/* 2. Orden por fecha */}
                  <select
                    value={activePreviewFilter.dateSort}
                    onChange={(e) =>
                      updatePreviewFilter({
                        dateSort: e.target.value as CampaignPreviewFilterConfig['dateSort']
                      })
                    }
                    style={{
                      padding: '5px 8px',
                      borderRadius: '7px',
                      border: '1px solid #CBD5E1',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: '#0F172A',
                      background: '#FFFFFF'
                    }}
                    title="Ordenar fecha"
                  >
                    <option value="desc">Fecha: Más recientes</option>
                    <option value="asc">Fecha: Más antiguas</option>
                  </select>

                  {/* 3. Pestaña origen (limitada a allowedTabs si viene definido) */}
                  <select
                    value={
                      activePreviewFilter.sheetTab !== 'all' &&
                      !availableSheetTabsForFilter.includes(activePreviewFilter.sheetTab)
                        ? 'all'
                        : activePreviewFilter.sheetTab
                    }
                    onChange={(e) => updatePreviewFilter({ sheetTab: e.target.value })}
                    style={{
                      padding: '5px 8px',
                      borderRadius: '7px',
                      border: '1px solid #CBD5E1',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: '#0F172A',
                      background: '#FFFFFF',
                      maxWidth: '170px'
                    }}
                    title="Filtrar pestaña"
                  >
                    <option value="all">Pestaña: Todas</option>
                    {availableSheetTabsForFilter.map((tab) => (
                      <option key={tab} value={tab}>
                        {tab}
                      </option>
                    ))}
                  </select>

                  {/* 4. Respuestas */}
                  <select
                    value={activePreviewFilter.replyStatus}
                    onChange={(e) =>
                      updatePreviewFilter({
                        replyStatus: e.target.value as CampaignPreviewFilterConfig['replyStatus']
                      })
                    }
                    style={{
                      padding: '5px 8px',
                      borderRadius: '7px',
                      border: '1px solid #CBD5E1',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: '#0F172A',
                      background: '#FFFFFF'
                    }}
                    title="Filtrar respuestas"
                  >
                    <option value="all">Respuesta: Todas</option>
                    <option value="replied">Con respuestas</option>
                    <option value="not_replied">Sin respuestas</option>
                  </select>

                  {/* 5. Toggle Aplicar al Spread */}
                  <button
                    type="button"
                    onClick={() => {
                      const nextApply = !activePreviewFilter.applyToSpread;
                      updatePreviewFilter({ applyToSpread: nextApply });
                      showToast(
                        nextApply
                          ? 'Filtros de Cola aplicados al Spread (indicador CMP verde activo)'
                          : 'Filtros de Cola desactivados en Spread'
                      );
                    }}
                    style={{
                      padding: '5px 10px',
                      borderRadius: '7px',
                      border: activePreviewFilter.applyToSpread ? '1px solid #059669' : '1px solid #A7F3D0',
                      background: activePreviewFilter.applyToSpread ? '#10B981' : '#ECFDF5',
                      color: activePreviewFilter.applyToSpread ? '#FFFFFF' : '#047857',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      boxShadow: activePreviewFilter.applyToSpread ? '0 2px 5px rgba(16, 185, 129, 0.3)' : 'none'
                    }}
                    title="Sincronizar con Spread"
                  >
                    <SvgIcon.Filter />
                    <span>{activePreviewFilter.applyToSpread ? 'Aplicado en Spread (CMP)' : 'Aplicar al Spread'}</span>
                  </button>

                  {(hasActivePreviewCriteria || activePreviewFilter.applyToSpread) && (
                    <button
                      type="button"
                      onClick={() => {
                        updatePreviewFilter({ ...DEFAULT_CAMPAIGN_PREVIEW_FILTER });
                        showToast('Filtros de campañas restablecidos');
                      }}
                      style={{
                        padding: '5px 8px',
                        borderRadius: '7px',
                        border: '1px solid #CBD5E1',
                        background: '#FFFFFF',
                        color: '#475569',
                        fontSize: '0.71rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                      title="Limpiar filtros"
                    >
                      Limpiar
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {(showAllCampaigns ? filteredScopedCampaigns : filteredScopedCampaigns.slice(0, 12)).map((cmp) => {
                    const isFiltered =
                      includedCampaignIdSet.size > 0
                        ? includedCampaignIdSet.has(cmp.id)
                        : outboxCampaignFilter === cmp.id;
                    const isExcludedFromSpread = excludedCampaignIdSet.has(cmp.id);
                    const st = campaignOutboxStats.get(cmp.id);
                    const sentCount = (st?.dispatched || 0) + (st?.replied || 0);
                    const totalMsgs = st?.total || cmp.totalMessagesQueued || 0;
                    const replyRate = sentCount > 0 ? Math.round(((st?.replied || 0) / sentCount) * 100) : 0;
                    const handleToggleFilterThisCampaign = () => {
                      if (onToggleIncludeCampaign) {
                        const entry = buildCampaignExclusionEntry(cmp);
                        const willInclude = !includedCampaignIdSet.has(cmp.id);
                        onToggleIncludeCampaign(entry);
                        setOutboxCampaignFilter('all');
                        showToast(
                          willInclude
                            ? `Filtrando "${cmp.name}" en Cola y Spread (puedes seleccionar varias)`
                            : `Se quitó "${cmp.name}" del filtro`
                        );
                      } else {
                        setOutboxCampaignFilter(isFiltered ? 'all' : cmp.id);
                      }
                    };
                    return (
                      <div
                        key={cmp.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '9px 12px',
                          borderRadius: '8px',
                          background: isFiltered ? '#F5F3FF' : isExcludedFromSpread ? '#ECFDF5' : '#F8FAFC',
                          border: isFiltered
                            ? '1.5px solid #533B87'
                            : isExcludedFromSpread
                            ? '1.5px solid #10B981'
                            : '1px solid #E2E8F0',
                          flexWrap: 'wrap',
                          gap: '8px'
                        }}
                      >
                        <div
                          onClick={handleToggleFilterThisCampaign}
                          style={{ cursor: 'pointer', flex: 1, minWidth: '220px' }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '0.8rem', color: '#0F172A' }}>
                              {cmp.name}
                            </strong>
                            {(cmp.senderDisplay || cmp.senderName) && (
                              <span
                                style={{
                                  fontSize: '0.66rem',
                                  fontWeight: 700,
                                  padding: '1px 7px',
                                  borderRadius: '999px',
                                  background: '#EFF6FF',
                                  color: '#1D4ED8',
                                  border: '1px solid #BFDBFE'
                                }}
                              >
                                📱 {cmp.senderName ? `${cmp.senderName} • ` : ''}{cmp.senderDisplay || `+${cmp.senderPhone}`}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '2px' }}>
                            {cmp.totalContacts} contactos • Enviados {sentCount}/{totalMsgs} • Respuestas {st?.replied || 0} ({replyRate}%) • {cmp.jitterMinSec}s–{cmp.jitterMaxSec}s
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => handleRepeatCampaign(cmp, 'no_reply')}
                            style={{
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: '1px solid #A7F3D0',
                              background: '#ECFDF5',
                              color: '#047857',
                              fontSize: '0.7rem',
                              fontWeight: 800,
                              cursor: 'pointer'
                            }}
                            title="Repetir sin respuesta"
                          >
                            ↻ Repetir (Sin resp.)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRepeatCampaign(cmp, 'all')}
                            style={{
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: '1px solid #BFDBFE',
                              background: '#EFF6FF',
                              color: '#1D4ED8',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                            title="Repetir todos"
                          >
                            Todos
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleFilterThisCampaign();
                            }}
                            style={{
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: isFiltered ? '1px solid #4C1D95' : '1px solid #DDD6FE',
                              background: isFiltered ? '#533B87' : '#FFFFFF',
                              color: isFiltered ? '#FFFFFF' : '#533B87',
                              fontSize: '0.7rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                            title="Filtrar campaña"
                          >
                            <SvgIcon.Filter />
                            <span>{isFiltered ? 'Filtrando' : 'Filtrar'}</span>
                          </button>
                          {onToggleExcludeCampaign && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const entry = buildCampaignExclusionEntry(cmp);
                                const willExclude = !isExcludedFromSpread;
                                onToggleExcludeCampaign(entry);
                                showToast(
                                  willExclude
                                    ? `Filtro de exclusión activado: "${cmp.name}" oculta del Spread (${Math.max(entry.leadIds.length, entry.phones.length)} contactos)`
                                    : `Exclusión desactivada: "${cmp.name}" visible nuevamente en Spread`
                                );
                              }}
                              style={{
                                padding: '4px 8px',
                                borderRadius: '6px',
                                border: isExcludedFromSpread ? '1px solid #059669' : '1px solid #A7F3D0',
                                background: isExcludedFromSpread ? '#10B981' : '#ECFDF5',
                                color: isExcludedFromSpread ? '#FFFFFF' : '#047857',
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="Excluir del Spread"
                            >
                              <SvgIcon.EyeOff />
                              <span>{isExcludedFromSpread ? 'Excluida' : 'Excluir'}</span>
                            </button>
                          )}
                          <span
                            style={{
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '999px',
                              background:
                                cmp.status === 'completed'
                                  ? '#DBEAFE'
                                  : cmp.status === 'paused'
                                  ? '#FEF3C7'
                                  : '#ECFDF5',
                              color:
                                cmp.status === 'completed'
                                  ? '#1D4ED8'
                                  : cmp.status === 'paused'
                                  ? '#D97706'
                                  : '#059669'
                            }}
                          >
                            {cmp.status === 'completed' ? 'FINALIZADA' : cmp.status.toUpperCase()}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              toggleCampaignStatus(cmp.id, cmp.status === 'paused' ? 'active' : 'paused')
                            }
                            style={{
                              padding: '4px 8px',
                              borderRadius: '6px',
                              border: '1px solid #CBD5E1',
                              background: '#FFFFFF',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                          >
                            {cmp.status === 'paused' ? <><SvgIcon.Play /> Reanudar</> : <><SvgIcon.Pause /> Pausar</>}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`¿Eliminar la campaña "${cmp.name}" y todos sus mensajes en cola?`)) return;
                              try {
                                await deleteCampaignAndOutbox(cmp.id);
                                setOutbox((prev) => prev.filter((o) => o.campaignId !== cmp.id));
                                if (isExcludedFromSpread && onToggleExcludeCampaign) {
                                  onToggleExcludeCampaign(buildCampaignExclusionEntry(cmp));
                                }
                                if (includedCampaignIdSet.has(cmp.id) && onToggleIncludeCampaign) {
                                  onToggleIncludeCampaign(buildCampaignExclusionEntry(cmp));
                                }
                                window.postMessage(
                                  {
                                    type: 'VITALITY_TICKTOOL_CANCEL_CAMPAIGN',
                                    campaignId: cmp.id,
                                    removeFromQueue: true
                                  },
                                  '*'
                                );
                                showToast('Campaña eliminada y sincronizada con la extensión');
                              } catch (err) {
                                console.warn('Error eliminando campaña:', err);
                                showToast('Error eliminando la campaña');
                              }
                            }}
                            style={{
                              padding: '5px 8px',
                              borderRadius: '6px',
                              border: '1px solid #FECACA',
                              background: '#FEF2F2',
                              color: '#DC2626',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center'
                            }}
                            title="Eliminar campaña"
                          >
                            <SvgIcon.Trash />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {filteredScopedCampaigns.length > 12 && (
                    <button
                      type="button"
                      onClick={() => setShowAllCampaigns((prev) => !prev)}
                      style={{
                        alignSelf: 'center',
                        padding: '5px 12px',
                        borderRadius: '8px',
                        border: '1px solid #CBD5E1',
                        background: '#F8FAFC',
                        color: '#334155',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {showAllCampaigns
                        ? 'Mostrar menos'
                        : `Ver todas (${filteredScopedCampaigns.length})`}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Outbox Messages Table */}
            <div style={{ background: '#FFFFFF', padding: '14px', borderRadius: '12px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <SvgIcon.Inbox /> Cola de Mensajes: {filteredOutbox.length}
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {outboxStatusFilter === 'archived' ? (
                    <button
                      type="button"
                      disabled={selectedOutboxIds.size === 0}
                      onClick={() => handleUnarchiveIds(Array.from(selectedOutboxIds))}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: '1.5px solid #2563EB',
                        background: selectedOutboxIds.size > 0 ? '#EFF6FF' : '#F8FAFC',
                        color: selectedOutboxIds.size > 0 ? '#2563EB' : '#94A3B8',
                        fontSize: '0.73rem',
                        fontWeight: 800,
                        cursor: selectedOutboxIds.size > 0 ? 'pointer' : 'not-allowed',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px'
                      }}
                    >
                      <SvgIcon.Refresh /> Restaurar: {selectedOutboxIds.size}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={selectedOutboxIds.size === 0}
                      onClick={() => handleArchiveIds(Array.from(selectedOutboxIds))}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: '1.5px solid #475569',
                        background: selectedOutboxIds.size > 0 ? '#0F172A' : '#F1F5F9',
                        color: selectedOutboxIds.size > 0 ? '#FFFFFF' : '#94A3B8',
                        fontSize: '0.73rem',
                        fontWeight: 800,
                        cursor: selectedOutboxIds.size > 0 ? 'pointer' : 'not-allowed',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px'
                      }}
                    >
                      <SvgIcon.Archive /> Archivar: {selectedOutboxIds.size}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={selectedOutboxIds.size === 0}
                    onClick={() => handleDeleteOutboxIds(Array.from(selectedOutboxIds))}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      border: '1.5px solid #FECACA',
                      background: selectedOutboxIds.size > 0 ? '#FEF2F2' : '#F8FAFC',
                      color: selectedOutboxIds.size > 0 ? '#DC2626' : '#94A3B8',
                      fontSize: '0.73rem',
                      fontWeight: 800,
                      cursor: selectedOutboxIds.size > 0 ? 'pointer' : 'not-allowed',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                    title="Eliminar seleccionados"
                  >
                    <SvgIcon.Trash /> Eliminar: {selectedOutboxIds.size}
                  </button>
                  {pendingOutboxCount > 0 && (
                    <button
                      type="button"
                      onClick={handleEmergencyHaltAll}
                      style={{
                        padding: '6px 10px',
                        borderRadius: '8px',
                        border: '1.5px solid #DC2626',
                        background: '#DC2626',
                        color: '#FFFFFF',
                        fontSize: '0.72rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                      title="Parada de emergencia"
                    >
                      <SvgIcon.Pause /> Parar Todo
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSimulateNextDispatch}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      border: 'none',
                      background: '#10B981',
                      color: '#FFFFFF',
                      fontSize: '0.74rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <SvgIcon.Zap /> Despachar Siguiente
                  </button>
                </div>
              </div>

              {/* Filter by Campaign, Search & Status Filter Pills */}
              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  background: '#F8FAFC',
                  padding: '8px 10px',
                  borderRadius: '10px',
                  border: '1px solid #E2E8F0'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#334155' }}>Campaña:</span>
                  <select
                    value={
                      includedCampaignIds.length > 1
                        ? '__MULTI__'
                        : includedCampaignIds.length === 1
                        ? includedCampaignIds[0]
                        : outboxCampaignFilter
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'all') {
                        setOutboxCampaignFilter('all');
                        if (onClearIncludedCampaigns) onClearIncludedCampaigns();
                      } else if (val !== '__MULTI__') {
                        setOutboxCampaignFilter(val);
                        if (onClearIncludedCampaigns && onToggleIncludeCampaign) {
                          const targetCmp = campaigns.find((c) => c.id === val);
                          onClearIncludedCampaigns();
                          if (targetCmp) {
                            onToggleIncludeCampaign(buildCampaignExclusionEntry(targetCmp));
                          }
                        }
                      }
                    }}
                    style={{
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: '1.5px solid #CBD5E1',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#0F172A',
                      background: '#FFFFFF',
                      maxWidth: '250px'
                    }}
                  >
                    <option value="all">Todas: {Object.keys(campaignTitleMap).length}</option>
                    {includedCampaignIds.length > 1 && (
                      <option value="__MULTI__">
                        ✓ Múltiples ({includedCampaignIds.length} campañas)
                      </option>
                    )}
                    {Object.entries(campaignTitleMap).map(([cid, cname]) => (
                      <option key={cid} value={cid}>
                        {cname}
                      </option>
                    ))}
                  </select>
                </div>

                <input
                  type="text"
                  value={outboxSearch}
                  onChange={(e) => setOutboxSearch(e.target.value)}
                  placeholder="Buscar por nombre, teléfono o mensaje..."
                  style={{
                    flex: 1,
                    minWidth: '180px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1.5px solid #CBD5E1',
                    fontSize: '0.75rem'
                  }}
                />

                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {[
                    { k: 'all', l: `Todos: ${activeOutboxItems.length}` },
                    { k: 'pending', l: `Pendientes: ${pendingOutboxCount}` },
                    { k: 'dispatched', l: `Enviados: ${dispatchedOutboxCount}` },
                    { k: 'replied', l: `Respondidos: ${repliedOutboxCount}` },
                    { k: 'cancelled', l: `Cancelados: ${cancelledOutboxCount}` },
                    { k: 'archived', l: `Archivados: ${archivedOutboxCount}` }
                  ].map((f) => (
                    <button
                      key={f.k}
                      type="button"
                      onClick={() => setOutboxStatusFilter(f.k)}
                      style={{
                        padding: '5px 9px',
                        borderRadius: '7px',
                        border: outboxStatusFilter === f.k ? '1.5px solid #533B87' : '1px solid #CBD5E1',
                        background: outboxStatusFilter === f.k ? '#533B87' : '#FFFFFF',
                        color: outboxStatusFilter === f.k ? '#FFFFFF' : '#475569',
                        fontSize: '0.7rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ maxHeight: '360px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '8px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                  <thead style={{ background: '#F1F5F9', position: 'sticky', top: 0, zIndex: 2 }}>
                    <tr>
                      <th style={{ padding: '8px', textAlign: 'left', width: '32px' }}>
                        <input
                          type="checkbox"
                          checked={
                            filteredOutbox.length > 0 &&
                            filteredOutbox.slice(0, 80).every((i) => selectedOutboxIds.has(i.id))
                          }
                          onChange={(e) => {
                            const visibleIds = filteredOutbox.slice(0, 80).map((i) => i.id);
                            if (e.target.checked) {
                              setSelectedOutboxIds((prev) => {
                                const n = new Set(prev);
                                visibleIds.forEach((id) => n.add(id));
                                return n;
                              });
                            } else {
                              setSelectedOutboxIds((prev) => {
                                const n = new Set(prev);
                                visibleIds.forEach((id) => n.delete(id));
                                return n;
                              });
                            }
                          }}
                          style={{ accentColor: '#533B87', cursor: 'pointer' }}
                        />
                      </th>
                      <th style={{ padding: '8px', textAlign: 'left' }}>Contacto</th>
                      <th style={{ padding: '8px', textAlign: 'left' }}>Campaña / Paso</th>
                      <th style={{ padding: '8px', textAlign: 'left' }}>Mensaje</th>
                      <th style={{ padding: '8px', textAlign: 'left' }}>Delay</th>
                      <th style={{ padding: '8px', textAlign: 'left' }}>Estado</th>
                      <th style={{ padding: '8px', textAlign: 'left' }}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOutbox.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ padding: '28px', textAlign: 'center', color: '#94A3B8' }}>
                          No hay mensajes para este filtro.
                        </td>
                      </tr>
                    ) : (
                      filteredOutbox.slice(0, 80).map((item) => {
                        const isChecked = selectedOutboxIds.has(item.id);
                        const isArchived = isItemArchived(item);
                        return (
                          <tr
                            key={item.id}
                            style={{
                              borderTop: '1px solid #F1F5F9',
                              background: isChecked ? '#F5F3FF' : '#FFFFFF'
                            }}
                          >
                            <td style={{ padding: '8px' }}>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  setSelectedOutboxIds((prev) => {
                                    const n = new Set(prev);
                                    if (e.target.checked) n.add(item.id);
                                    else n.delete(item.id);
                                    return n;
                                  });
                                }}
                                style={{ accentColor: '#533B87', cursor: 'pointer' }}
                              />
                            </td>
                            <td style={{ padding: '8px', fontWeight: 700 }}>
                              <div>{item.displayName}</div>
                              <div style={{ fontSize: '0.68rem', color: '#64748B', fontFamily: 'monospace' }}>
                                +{item.normalizedPhone}
                              </div>
                            </td>
                            <td style={{ padding: '8px' }}>
                              <div
                                style={{
                                  fontSize: '0.66rem',
                                  fontWeight: 700,
                                  color: '#64748B',
                                  maxWidth: '150px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap'
                                }}
                                title={campaignTitleMap[item.campaignId] || item.campaignId}
                              >
                                {campaignTitleMap[item.campaignId] || 'Campaña'}
                              </div>
                              <div style={{ color: '#533B87', fontWeight: 700 }}>{item.stepLabel}</div>
                            </td>
                            <td style={{ padding: '8px', maxWidth: '240px', color: '#334155' }}>
                              <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={item.renderedMessage}>
                                {item.renderedMessage}
                              </div>
                            </td>
                            <td style={{ padding: '8px', fontFamily: 'monospace', color: '#059669', fontWeight: 700 }}>
                              +{item.jitterSec}s
                            </td>
                            <td style={{ padding: '8px' }}>
                              <span
                                style={{
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                  fontWeight: 800,
                                  fontSize: '0.68rem',
                                  background:
                                    item.status === 'dispatched'
                                      ? '#ECFDF5'
                                      : item.status === 'replied'
                                      ? '#F5F3FF'
                                      : item.status === 'cancelled'
                                      ? '#FEF2F2'
                                      : '#EFF6FF',
                                  color:
                                    item.status === 'dispatched'
                                      ? '#059669'
                                      : item.status === 'replied'
                                      ? '#533B87'
                                      : item.status === 'cancelled'
                                      ? '#DC2626'
                                      : '#2563EB'
                                }}
                              >
                                {item.status}
                              </span>
                            </td>
                            <td style={{ padding: '8px' }}>
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                {item.status === 'pending' && (
                                  <a
                                    href={`https://web.whatsapp.com/send?phone=${item.normalizedPhone}&text=${encodeURIComponent(item.renderedMessage)}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={() => {
                                      updateOutboxItemStatus(item.id, 'dispatched');
                                      addContactConversationEntry({
                                        phoneNormalized: item.normalizedPhone,
                                        leadId: item.leadId,
                                        leadName: item.displayName,
                                        direction: 'outbound',
                                        timestamp: Date.now(),
                                        channel: 'wa_me',
                                        text: item.renderedMessage,
                                        campaignId: item.campaignId,
                                        campaignName: item.campaignName,
                                        senderUid: currentUserProfile?.uid,
                                        senderEmail: currentUserProfile?.email,
                                        senderName: currentUserProfile?.displayName,
                                        senderPhone: normalizedExpectedPhone
                                      });
                                    }}
                                    style={{
                                      padding: '3px 7px',
                                      borderRadius: '6px',
                                      background: '#10B981',
                                      color: '#FFFFFF',
                                      textDecoration: 'none',
                                      fontSize: '0.68rem',
                                      fontWeight: 700
                                    }}
                                  >
                                    ↗ Enviar
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setHistoryDrawerContact({
                                      phoneNormalized: item.normalizedPhone,
                                      phoneDisplay: item.phone || `+${item.normalizedPhone}`,
                                      leadName: item.displayName,
                                      leadId: item.leadId
                                    })
                                  }
                                  style={{
                                    padding: '3px 6px',
                                    borderRadius: '6px',
                                    border: '1px solid #CBD5E1',
                                    background: '#FFFFFF',
                                    fontSize: '0.68rem',
                                    cursor: 'pointer'
                                  }}
                                  title="Historial de conversación"
                                >
                                  💬
                                </button>
                                {item.status !== 'replied' && (
                                  <button
                                    type="button"
                                    onClick={() => handleSimulateInboundReply(item)}
                                    style={{
                                      padding: '3px 7px',
                                      borderRadius: '6px',
                                      border: '1px solid #DDD6FE',
                                      background: '#F5F3FF',
                                      color: '#533B87',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '3px'
                                    }}
                                    title="Marcar respuesta entrante"
                                  >
                                    <SvgIcon.MessageSquare /> Respuesta
                                  </button>
                                )}
                                {isArchived ? (
                                  <button
                                    type="button"
                                    onClick={() => handleUnarchiveIds([item.id])}
                                    style={{
                                      padding: '4px 6px',
                                      borderRadius: '6px',
                                      border: '1px solid #BFDBFE',
                                      background: '#EFF6FF',
                                      color: '#2563EB',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center'
                                    }}
                                    title="Restaurar mensaje"
                                  >
                                    <SvgIcon.Refresh />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleArchiveIds([item.id])}
                                    style={{
                                      padding: '4px 6px',
                                      borderRadius: '6px',
                                      border: '1px solid #CBD5E1',
                                      background: '#F8FAFC',
                                      color: '#475569',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center'
                                    }}
                                    title="Archivar mensaje"
                                  >
                                    <SvgIcon.Archive />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteOutboxItem(item.id)}
                                  style={{
                                    padding: '4px 6px',
                                    borderRadius: '6px',
                                    border: '1px solid #FECACA',
                                    background: '#FEF2F2',
                                    color: '#DC2626',
                                    fontSize: '0.68rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center'
                                  }}
                                  title="Eliminar mensaje"
                                >
                                  <SvgIcon.Trash />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ==================== SECTION 3: PREVIEW TICK TOOL & EXTENSIÓN CHROME ==================== */}
        {activeSection === 'preview' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '16px', alignItems: 'start' }}>
            {/* Extension Popup Live Preview */}
            <div
              style={{
                background: '#0F172A',
                color: '#FFFFFF',
                borderRadius: '14px',
                padding: '16px',
                border: '1px solid #334155',
                boxShadow: '0 14px 30px rgba(0,0,0,0.2)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#94A3B8', letterSpacing: '0.04em' }}>
                  EXTENSIÓN • POPUP PREVIEW
                </span>
                <span
                  style={{
                    fontSize: '0.68rem',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    background: 'rgba(16,185,129,0.18)',
                    color: '#6EE7B7',
                    fontWeight: 700
                  }}
                >
                  Manifest V3
                </span>
              </div>

              {/* Status Indicators */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 12px', borderRadius: '8px', background: '#1E293B' }}>
                  <span style={{ fontSize: '0.78rem', color: '#CBD5E1' }}>Estado Sesión</span>
                  <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#10B981' }}>● WhatsApp Web Conectado</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 12px', borderRadius: '8px', background: '#1E293B' }}>
                  <span style={{ fontSize: '0.78rem', color: '#CBD5E1' }}>Campaña Activa</span>
                  <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#C2F4E7' }}>
                    {campaigns[0]?.name ? campaigns[0].name.slice(0, 24) : 'Lista para despachar'}
                  </span>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#1E293B' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '0.78rem', color: '#CBD5E1' }}>Lote en Progreso</span>
                    <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#38BDF8' }}>
                      {activeBatchProgress}/{dailyBatchLimit}
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '8px', background: '#0F172A', borderRadius: '999px', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.min(100, (activeBatchProgress / dailyBatchLimit) * 100)}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #10B981, #38BDF8)'
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Emergency Pause Button */}
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setSimPaused(!simPaused)}
                  style={{
                    flex: 1,
                    padding: '10px',
                    borderRadius: '8px',
                    border: 'none',
                    background: simPaused ? '#10B981' : '#EF4444',
                    color: '#FFFFFF',
                    fontWeight: 800,
                    fontSize: '0.78rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                >
                  {simPaused ? <><SvgIcon.Play /> Reanudar</> : <><SvgIcon.Pause /> Pausa</>}
                </button>
                <button
                  type="button"
                  onClick={handleSimulateNextDispatch}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #334155',
                    background: '#1E293B',
                    color: '#FFFFFF',
                    fontWeight: 700,
                    fontSize: '0.76rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}
                >
                  <SvgIcon.Zap /> Simular Tick
                </button>
              </div>
            </div>

            {/* Live Console & Installation Guide */}
            <div
              style={{
                background: '#FFFFFF',
                borderRadius: '14px',
                padding: '16px',
                border: '1px solid #E2E8F0',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}
            >
              <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <SvgIcon.Cpu /> Consola Anti-Baneo
              </div>
              <div
                style={{
                  background: '#0F172A',
                  color: '#A7F3D0',
                  fontFamily: 'monospace',
                  fontSize: '0.72rem',
                  padding: '10px',
                  borderRadius: '8px',
                  maxHeight: '165px',
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px'
                }}
              >
                {simLog.map((line, idx) => (
                  <div key={idx}>{line}</div>
                ))}
              </div>
              <div style={{ fontSize: '0.74rem', color: '#475569', background: '#F8FAFC', padding: '10px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <strong>Ruta Extensión Chrome:</strong>
                <div style={{ fontFamily: 'monospace', fontSize: '0.7rem', color: '#004D99', marginTop: '4px', wordBreak: 'break-all' }}>
                  D:\1_jose_angel\1_GitHub\Vitality\vitality-ws-dispatcher
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Guardar como Plantilla */}
        {isSaveTemplateModalOpen && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(3px)',
              zIndex: 10000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px'
            }}
            onClick={() => setIsSaveTemplateModalOpen(false)}
          >
            <div
              style={{
                background: '#FFFFFF',
                borderRadius: '12px',
                width: '100%',
                maxWidth: '480px',
                padding: '20px',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ background: '#EEF2FF', padding: '6px', borderRadius: '8px', color: '#4F46E5', display: 'flex' }}>
                    <SvgIcon.Save />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: '#0F172A' }}>
                      Guardar como Plantilla
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.72rem', color: '#64748B' }}>
                      Reutiliza este mensaje y sus archivos en futuras campañas
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSaveTemplateModalOpen(false)}
                  style={{ border: 'none', background: 'transparent', fontSize: '1rem', color: '#94A3B8', cursor: 'pointer', fontWeight: 900 }}
                >
                  ✕
                </button>
              </div>

              <div>
                <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                  Nombre de la Plantilla *
                </label>
                <input
                  type="text"
                  autoFocus
                  value={saveTemplateTitle}
                  onChange={(e) => setSaveTemplateTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveAsTemplate();
                  }}
                  placeholder="Ej: Demo con Catálogo en PDF..."
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1.5px solid #CBD5E1',
                    fontSize: '0.82rem',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <div style={{ background: '#F8FAFC', borderRadius: '8px', padding: '10px 12px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748B' }}>
                  Resumen de la plantilla a guardar:
                </div>
                <div style={{ fontSize: '0.75rem', color: '#1E293B', fontStyle: 'italic', maxHeight: '60px', overflowY: 'auto' }}>
                  "{initialMessage.length > 130 ? `${initialMessage.slice(0, 130)}...` : initialMessage}"
                </div>
                {campaignAttachments.length > 0 ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px' }}>
                    <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#059669', background: '#ECFDF5', padding: '2px 8px', borderRadius: '6px', border: '1px solid #A7F3D0' }}>
                      📎 {campaignAttachments.length} {campaignAttachments.length === 1 ? 'archivo adjunto incluido' : 'archivos adjuntos incluidos'}
                    </span>
                  </div>
                ) : (
                  <div style={{ fontSize: '0.68rem', color: '#94A3B8' }}>
                    Sin archivos adjuntos
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setIsSaveTemplateModalOpen(false)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#64748B',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSaveAsTemplate}
                  disabled={!saveTemplateTitle.trim()}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: saveTemplateTitle.trim() ? '#4F46E5' : '#CBD5E1',
                    color: '#FFFFFF',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    cursor: saveTemplateTitle.trim() ? 'pointer' : 'not-allowed',
                    boxShadow: saveTemplateTitle.trim() ? '0 2px 4px rgba(79,70,229,0.3)' : 'none'
                  }}
                >
                  Guardar Plantilla
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Editar Plantilla */}
        {editingTemplate && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(3px)',
              zIndex: 10000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px'
            }}
            onClick={() => setEditingTemplate(null)}
          >
            <div
              style={{
                background: '#FFFFFF',
                borderRadius: '12px',
                width: '100%',
                maxWidth: '480px',
                padding: '20px',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ background: '#F5F3FF', padding: '6px', borderRadius: '8px', color: '#533B87', display: 'flex' }}>
                    <SvgIcon.Edit3 />
                  </div>
                  <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: '#0F172A' }}>
                    Editar Plantilla
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingTemplate(null)}
                  style={{ border: 'none', background: 'transparent', fontSize: '1rem', color: '#94A3B8', cursor: 'pointer', fontWeight: 900 }}
                >
                  ✕
                </button>
              </div>

              <div>
                <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                  Nombre de la Plantilla
                </label>
                <input
                  type="text"
                  value={editTemplateTitle}
                  onChange={(e) => setEditTemplateTitle(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1.5px solid #CBD5E1',
                    fontSize: '0.82rem',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                  Mensaje
                </label>
                <textarea
                  value={editTemplateBody}
                  onChange={(e) => setEditTemplateBody(e.target.value)}
                  rows={4}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1.5px solid #CBD5E1',
                    fontSize: '0.8rem',
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                    resize: 'vertical'
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setEditingTemplate(null)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#64748B',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditedTemplate}
                  disabled={!editTemplateTitle.trim()}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: '#533B87',
                    color: '#FFFFFF',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  Guardar Cambios
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Agregar Número Directo */}
        {isManualNumberModalOpen && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(3px)',
              zIndex: 10000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px'
            }}
            onClick={() => setIsManualNumberModalOpen(false)}
          >
            <div
              style={{
                background: '#FFFFFF',
                borderRadius: '12px',
                width: '100%',
                maxWidth: '460px',
                padding: '22px',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ background: '#ECFDF5', padding: '6px', borderRadius: '8px', color: '#059669', display: 'flex' }}>
                    <SvgIcon.UserPlus />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: '#0F172A' }}>
                      Agregar Número Directo a la Campaña
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.72rem', color: '#64748B' }}>
                      Participará en el envío masivo y los seguimientos automáticos
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsManualNumberModalOpen(false)}
                  style={{ border: 'none', background: 'transparent', fontSize: '1rem', color: '#94A3B8', cursor: 'pointer', fontWeight: 900 }}
                >
                  ✕
                </button>
              </div>

              <div>
                <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                  Teléfono / WhatsApp *
                </label>
                <input
                  type="text"
                  autoFocus
                  value={manualPhoneInput}
                  onChange={(e) => setManualPhoneInput(e.target.value)}
                  placeholder="Ej: 942 575 425 o +51 942575425"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1.5px solid #CBD5E1',
                    fontSize: '0.84rem',
                    fontFamily: 'monospace',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                  Nombre del Contacto (opcional)
                </label>
                <input
                  type="text"
                  value={manualNameInput}
                  onChange={(e) => setManualNameInput(e.target.value)}
                  placeholder="Ej: José Silva"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    border: '1.5px solid #CBD5E1',
                    fontSize: '0.82rem',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                    Origen / Pestaña
                  </label>
                  <select
                    value={manualTabInput || (selectedOriginTab === '__ALL__' ? (initialSourceTab || VITALITY_DEFAULT_FALLBACK_TAB) : selectedOriginTab)}
                    onChange={(e) => setManualTabInput(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: '8px',
                      border: '1.5px solid #CBD5E1',
                      fontSize: '0.78rem',
                      boxSizing: 'border-box',
                      background: '#FFFFFF'
                    }}
                  >
                    {sheetTabs.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                    <option value="Directo / Manual">Directo / Manual</option>
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                    Distrito (opcional)
                  </label>
                  <input
                    type="text"
                    value={manualDistrictInput}
                    onChange={(e) => setManualDistrictInput(e.target.value)}
                    placeholder="Ej: Santiago de Surco"
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1.5px solid #CBD5E1',
                      fontSize: '0.82rem',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setIsManualNumberModalOpen(false)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#64748B',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => handleAddManualLead(manualPhoneInput, manualNameInput, manualTabInput, manualDistrictInput)}
                  disabled={!manualPhoneInput.trim()}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: manualPhoneInput.trim() ? '#059669' : '#CBD5E1',
                    color: '#FFFFFF',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    cursor: manualPhoneInput.trim() ? 'pointer' : 'not-allowed',
                    boxShadow: manualPhoneInput.trim() ? '0 2px 4px rgba(5,150,105,0.3)' : 'none'
                  }}
                >
                  + Agregar y Seleccionar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Advertencia de Alta Prioridad: Sesión de WhatsApp Incorrecta */}
        {isUnauthorizedAccountModalOpen && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.82)',
              backdropFilter: 'blur(6px)',
              zIndex: 10002,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px'
            }}
          >
            <div
              style={{
                background: '#FFFFFF',
                borderRadius: '16px',
                width: '100%',
                maxWidth: '480px',
                border: '2px solid #EF4444',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                padding: '24px',
                textAlign: 'center'
              }}
            >
              <div
                style={{
                  width: '52px',
                  height: '52px',
                  borderRadius: '50%',
                  background: '#FEE2E2',
                  color: '#DC2626',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 14px auto',
                  fontSize: '26px'
                }}
              >
                ⚠️
              </div>
              <h3 style={{ fontSize: '18px', fontWeight: 800, color: '#1E293B', marginBottom: '8px' }}>
                Sesión de WhatsApp no coincide
              </h3>
              <p style={{ fontSize: '14px', color: '#475569', lineHeight: '1.5', marginBottom: '16px' }}>
                Tu navegador tiene abierto WhatsApp Web con el número{' '}
                {waAccountState.connectedNumber || normalizedConnectedPhone ? (
                  <strong style={{ color: '#DC2626' }}>+{waAccountState.connectedNumber || normalizedConnectedPhone}</strong>
                ) : (
                  <strong style={{ color: '#DC2626' }}>(desconocido / distinto)</strong>
                )}
                , pero tu sesión en Vitality está vinculada a{' '}
                <strong>{effectiveWhatsAppDisplay || `+${normalizedExpectedPhone}`}</strong>.
              </p>
              <div
                style={{
                  background: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  borderRadius: '10px',
                  padding: '12px',
                  marginBottom: '16px',
                  textAlign: 'left'
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#1E40AF', marginBottom: '4px' }}>
                  🛡️ Número vinculado a tu sesión ({currentUserProfile?.email || 'Vitality'}):
                </div>
                <div style={{ fontSize: '16px', fontWeight: 900, color: '#004D99' }}>
                  {effectiveWhatsAppDisplay || (normalizedExpectedPhone ? `+${normalizedExpectedPhone}` : 'Sin configurar')}
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
                  Cambia de cuenta en WhatsApp Web o actualiza el número principal de tu sesión para despachar con seguridad.
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setIsUnauthorizedAccountModalOpen(false)}
                  style={{
                    padding: '9px 14px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    background: '#FFFFFF',
                    color: '#475569',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Cerrar
                </button>
                {onOpenWhatsAppAccountModal && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUnauthorizedAccountModalOpen(false);
                      onOpenWhatsAppAccountModal();
                    }}
                    style={{
                      padding: '9px 14px',
                      borderRadius: '8px',
                      border: '1px solid #10B981',
                      background: '#ECFDF5',
                      color: '#047857',
                      fontSize: '13px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Cambiar mi número
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsUnauthorizedAccountModalOpen(false);
                    window.open('https://web.whatsapp.com', '_blank');
                  }}
                  style={{
                    padding: '9px 16px',
                    borderRadius: '8px',
                    border: 'none',
                    background: '#002244',
                    color: '#FFFFFF',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    boxShadow: '0 2px 4px rgba(0,34,68,0.25)'
                  }}
                >
                  Abrir WhatsApp Web
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Cajón canónico de conversaciones 💬 */}
        <ConversationHistoryDrawer
          isOpen={Boolean(historyDrawerContact)}
          onClose={() => setHistoryDrawerContact(null)}
          phoneNormalized={historyDrawerContact?.phoneNormalized || ''}
          phoneDisplay={historyDrawerContact?.phoneDisplay || ''}
          leadName={historyDrawerContact?.leadName || ''}
          leadId={historyDrawerContact?.leadId}
          senderUid={currentUserProfile?.uid}
          senderEmail={currentUserProfile?.email}
          senderName={currentUserProfile?.displayName || currentUserProfile?.assignedRepName}
          senderPhone={normalizedExpectedPhone}
          isDark={isDark}
        />

        {/* Floating Notification Toast */}
        {toastMessage && (
          <div
            style={{
              position: 'fixed',
              bottom: '24px',
              right: '24px',
              background: '#0F172A',
              color: '#FFFFFF',
              padding: '10px 18px',
              borderRadius: '10px',
              boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)',
              fontSize: '0.8rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              zIndex: 10001
            }}
          >
            <span style={{ color: '#10B981', display: 'flex' }}>
              <SvgIcon.Check />
            </span>
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );

  if (isStandalone) {
    return contentNode;
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.6)',
        backdropFilter: 'blur(4px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={onClose}
    >
      {contentNode}
    </div>
  );
};
