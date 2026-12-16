import React, { useState, useEffect, useCallback, useRef } from 'react';
import { LeadData, CallLogEntry, DEFAULT_SHEET_TABS, DEFAULT_REC_TABS, LS_ACTIVE_SHEET_TAB, LS_ACTIVE_ADMIN_REP, LS_LEAD_CATEGORY_VIEW, AdminRep } from '@/data/leadTypes';
export type { AdminRep };
const getSavedSheetTabs = (): string[] => DEFAULT_SHEET_TABS;
import { db } from '@/firebase/firebaseClient';
import {
  subscribeToCloudTabs,
  addCloudTab,
  deleteCloudTab,
  saveCloudLead,
  updateCloudLeadField,
  addCloudCallLog,
  deleteCloudCallLog,
  clearCloudNCLogs,
  deleteCloudLead,
  saveCloudTabsOrder,
  batchUpdateCloudLeads,
  batchCreateCloudLeads
} from '@/services/cloudCrm';
import { TickToolModal } from './TickToolModal';
import {
  normalizePeruPhone,
  subscribeToCampaigns,
  subscribeToOutbox,
  WhatsAppCampaign,
  WhatsAppOutboxItem,
  CampaignStatus
} from '@/services/whatsappCampaigns';
import { VitalityContactsView } from './VitalityContactsView';
import { WhatsAppAccountModal } from './WhatsAppAccountModal';
import { VitalityCalendarView } from './VitalityCalendarView';
import { ClientFichaModal } from './ClientFichaModal';
import { InstallAppButton } from './InstallAppButton';
import { PortalModal } from './PortalModal';
import { LoginGatekeeperModal } from './LoginGatekeeperModal';
import { BatchLeadActionsModal } from './BatchLeadActionsModal';
import { ImportContactsModal } from './ImportContactsModal';
import { FloatingHubHomeButton } from './FloatingHubHomeButton';
import { useAuth } from '@/context/AuthContext';

import {
  CrmUserProfile,
  loginWithGoogle,
  logoutUser,
  getUserProfile,
  getAllCrmUsers,
  updateUserProfile,
  getStoredAccessToken,
  setStoredAccessToken,
  handleRedirectAuth
} from '@/services/authService';
import {
  GoogleContact,
  getCachedContacts,
  fetchGoogleContacts,
  createContactsMap,
  normalizePhone,
  exportLeadsToGoogleContactsCsv
} from '@/services/contactsService';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from '@/firebase/firebaseClient';

interface Props {
  leads: LeadData[];
  onClose: () => void;
  onUpdateLead: (lead: LeadData) => void;
  onDeleteLead: (leadId: string) => void;
}

// ─── LocalStorage Keys ────────────────────────────────────────────────────────
const LS_COLUMNS_CONFIG = 'vitality_table_columns_config_v3';
const LS_COLLAPSED_COLS = 'vitality_admin_collapsed_cols_v2';
const LS_REC_CUSTOM_TABS = 'vitality_rec_custom_tabs_v1';
const LS_LOCAL_EDITS = 'vitality_admin_local_edits_v2';
const LS_EXCLUDED_CAMPAIGNS = 'vitality_crm_excluded_campaigns_v1';
const LS_CAMPAIGN_PREVIEW_FILTER = 'vitality_crm_campaign_preview_filter_v1';

// ─── Tipos locales compatibles Spread ↔ Campañas (merge-safe con TickToolModal) ─
export interface ExcludedCampaignFilterEntry {
  campaignId: string;
  campaignName: string;
  leadIds: string[];
  phones: string[];
}

export interface CampaignPreviewFilterConfig {
  applyToSpread: boolean;
  status: 'all' | 'completed' | 'active' | 'scheduled' | 'paused' | 'cancelled';
  dateSort: 'desc' | 'asc';
  sheetTab: string;
  replyStatus: 'all' | 'replied' | 'not_replied';
}

export const DEFAULT_CAMPAIGN_PREVIEW_FILTER: CampaignPreviewFilterConfig = {
  applyToSpread: false,
  status: 'all',
  dateSort: 'desc',
  sheetTab: 'all',
  replyStatus: 'all'
};

type TickToolModalSyncProps = React.ComponentProps<typeof TickToolModal> & {
  excludedCampaignIds?: string[];
  onToggleExcludeCampaign?: (entry: ExcludedCampaignFilterEntry) => void;
  onClearExcludedCampaigns?: () => void;
  campaignPreviewFilter?: CampaignPreviewFilterConfig;
  onChangeCampaignPreviewFilter?: (next: CampaignPreviewFilterConfig) => void;
  allowedTabs?: string[];
};

const SyncedTickToolModal = TickToolModal as React.ComponentType<TickToolModalSyncProps>;

export const DEFAULT_COLUMN_KEYS: ColumnKey[] = [
  'nombreMadre',
  'celular',
  'gestCall',
  'obserCalls',
  'distrito',
  'observaciones',
  'estadoCrm',
  'assignedRep',
  'timestamp',
  'acciones'
];

export interface ColumnConfig {
  order: ColumnKey[];
  visible: Record<ColumnKey, boolean>;
}

export type ColumnKey =
  | 'nombreMadre'
  | 'celular'
  | 'gestCall'
  | 'obserCalls'
  | 'distrito'
  | 'observaciones'
  | 'estadoCrm'
  | 'assignedRep'
  | 'timestamp'
  | 'edadHijos'
  | 'nivelPreocupacion'
  | 'conocimientoDano'
  | 'preguntaCondicional'
  | 'respuestaCondicional'
  | 'interesSolucion'
  | 'acciones';

interface ColumnMeta {
  key: ColumnKey;
  label: string;
  shortLabel: string;
  minWidth?: string;
  headerBg?: string;
}

// ─── Opciones de Gestión Call ──────────────────────────────────────────────────
export const CALL_STATUS_OPTIONS = [
  { code: 'SC', label: 'Si contestó', color: '#16A34A', bg: '#DCFCE7', border: '#86EFAC', darkColor: '#34D399', darkBg: 'rgba(16, 185, 129, 0.2)', darkBorder: '#059669' },
  { code: 'NC', label: 'No contestó', color: '#D97706', bg: '#FEF3C7', border: '#FCD34D', darkColor: '#FBBF24', darkBg: 'rgba(245, 158, 11, 0.2)', darkBorder: '#D97706' },
  { code: 'Col', label: 'Colgó', color: '#DC2626', bg: '#FEE2E2', border: '#FCA5A5', darkColor: '#F87171', darkBg: 'rgba(239, 68, 68, 0.2)', darkBorder: '#DC2626' },
  { code: 'Bz', label: 'Buzón', color: '#7C3AED', bg: '#EDE9FE', border: '#D8B4FE', darkColor: '#C084FC', darkBg: 'rgba(168, 85, 247, 0.2)', darkBorder: '#9333EA' },
  { code: 'll', label: 'Volver a llamar', color: '#004D99', bg: '#D1E2F5', border: '#93C5FD', darkColor: '#60A5FA', darkBg: 'rgba(59, 130, 246, 0.2)', darkBorder: '#2563EB' },
] as const;

export type CallStatusCode = typeof CALL_STATUS_OPTIONS[number]['code'];

// Helper para fecha corta (ej: 01/09/26 10:15am)
export const formatShortDate = (date: Date = new Date()): string => {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear()).slice(-2);
  let hours = date.getHours();
  const ampm = hours >= 12 ? 'pm' : 'am';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}${ampm}`;
};

export const COLUMNS: ColumnMeta[] = [
  { key: 'nombreMadre', label: 'Nombre Madre', shortLabel: 'Nombre', minWidth: '160px' },
  { key: 'celular', label: 'Celular / WhatsApp', shortLabel: 'Celular', minWidth: '140px' },
  { key: 'gestCall', label: 'Gestión Call', shortLabel: 'Gestión Call', minWidth: '200px', headerBg: '#F0F5FA' },
  { key: 'obserCalls', label: 'Observaciones Calls', shortLabel: 'Obs Calls', minWidth: '240px', headerBg: '#F0F5FA' },
  { key: 'distrito', label: 'Distrito', shortLabel: 'Distrito', minWidth: '120px' },
  { key: 'observaciones', label: 'Observaciones del Lead', shortLabel: 'Obs Lead', minWidth: '220px' },
  { key: 'estadoCrm', label: 'Estado CRM', shortLabel: 'Estado', minWidth: '135px', headerBg: '#FDF4FF' },
  { key: 'assignedRep', label: 'Asignado', shortLabel: 'Asignado', minWidth: '120px' },
  { key: 'timestamp', label: 'Fecha', shortLabel: 'Fecha', minWidth: '110px' },
  { key: 'acciones', label: 'Acciones', shortLabel: 'Acción', minWidth: '60px' }
];

const Icons = {
  Table: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>
    </svg>
  ),
  Kanban: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 5v11"/><path d="M12 5v6"/><path d="M18 5v14"/>
    </svg>
  ),
  Download: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>
    </svg>
  ),
  ArrowLeft: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="19" x2="5" y1="12" y2="12"/><polyline points="12 19 5 12 12 5"/>
    </svg>
  ),
  Search: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
    </svg>
  ),
  Trash2: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
      <line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>
    </svg>
  ),
  FileText: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
      <polyline points="10 9 9 9 8 9"/>
    </svg>
  ),
  Calendar: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="4" rx="2" ry="2"/>
      <line x1="16" x2="16" y1="2" y2="6"/>
      <line x1="8" x2="8" y1="2" y2="6"/>
      <line x1="3" x2="21" y1="10" y2="10"/>
    </svg>
  ),
  MessageCircle: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>
    </svg>
  ),
  ExternalLink: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
    </svg>
  ),
  Edit2: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>
    </svg>
  ),
  Check: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5"/>
    </svg>
  ),
  ChevronDown: () => (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 12 15 18 9"/>
    </svg>
  ),
  ChevronUp: () => (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="18 15 12 9 6 15"/>
    </svg>
  ),
  Columns: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/>
    </svg>
  ),
  MinusSquare: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="5" y1="12" x2="19" y2="12"/>
    </svg>
  ),
  PlusSquare: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
    </svg>
  ),
  History: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
    </svg>
  ),
  Phone: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
    </svg>
  ),
  MoveRight: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
    </svg>
  ),
  Plus: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
    </svg>
  ),
  Filter: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
    </svg>
  ),
  Google: () => (
    <svg width="14" height="14" viewBox="0 0 24 24">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
    </svg>
  ),
  ContactSaved: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#10B981" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
      <polyline points="16 11 18 13 22 9"/>
    </svg>
  ),
  ContactUnsaved: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
      <line x1="19" y1="8" x2="19" y2="12"/>
      <line x1="19" y1="16" x2="19.01" y2="16"/>
    </svg>
  ),
  Refresh: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 4 23 10 17 10"/>
      <polyline points="1 20 1 14 7 14"/>
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
    </svg>
  ),
  AddressBook: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z"/>
      <path d="M6 6h10"/><path d="M6 10h10"/><path d="M6 14h6"/>
      <circle cx="15" cy="14" r="2"/>
    </svg>
  )
};

const ExpandableText: React.FC<{
  text?: string;
  maxChars?: number;
  className?: string;
  style?: React.CSSProperties;
  forceExpandAll?: boolean;
  fullWidth?: boolean;
  isDark?: boolean;
}> = ({
  text = '',
  maxChars = 60,
  className = '',
  style = {},
  forceExpandAll = false,
  fullWidth = true,
  isDark = false
}) => {
  const [localExpanded, setLocalExpanded] = useState<boolean>(false);

  if (!text || text.trim() === '' || text === '-') {
    return <span style={{ color: '#94A3B8' }}>-</span>;
  }

  const isExpanded = forceExpandAll || localExpanded;
  const isLong = text.length > maxChars;

  return (
    <div style={{ ...style, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', width: '100%', maxWidth: '100%' }} className={className}>
      <span style={{
        whiteSpace: isExpanded || fullWidth ? 'pre-wrap' : 'nowrap',
        overflow: isExpanded || fullWidth ? 'visible' : 'hidden',
        textOverflow: isExpanded || fullWidth ? 'clip' : 'ellipsis',
        width: '100%',
        lineHeight: '1.45',
        wordBreak: 'break-word',
        fontSize: '0.85rem'
      }}>
        {isExpanded || fullWidth ? text : (isLong ? `${text.slice(0, maxChars)}...` : text)}
      </span>
      {isLong && !forceExpandAll && !fullWidth && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setLocalExpanded(!localExpanded);
          }}
          style={{
            border: isDark ? '1px solid #334155' : 'none',
            background: isDark ? '#1E293B' : '#F0F5FA',
            color: isDark ? '#60A5FA' : '#004D99',
            fontSize: '0.7rem',
            fontWeight: 700,
            cursor: 'pointer',
            padding: '2px 6px',
            borderRadius: '4px',
            marginTop: '3px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '3px',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
            transition: 'all 0.2s ease'
          }}
          title={isExpanded ? 'Contraer texto' : 'Ver texto completo'}
        >
          {isExpanded ? (
            <>
              <span>Menos</span>
              <Icons.ChevronUp />
            </>
          ) : (
            <>
              <span>Ver más</span>
              <Icons.ChevronDown />
            </>
          )}
        </button>
      )}

          </div>
  );
};

// ─── Inline Editable Text Cell Component ──────────────────────────────────────
interface EditableCellProps {
  leadId: string;
  field: keyof LeadData;
  value: string;
  onSave: (leadId: string, field: keyof LeadData, value: string) => Promise<void>;
  placeholder?: string;
  style?: React.CSSProperties;
  maxChars?: number;
  forceExpandAll?: boolean;
  fullWidth?: boolean;
  isDark?: boolean;
}

const EditableCell: React.FC<EditableCellProps> = ({
  leadId,
  field,
  value,
  onSave,
  placeholder = 'Añadir nota...',
  style = {},
  maxChars = 60,
  forceExpandAll = false,
  fullWidth = true,
  isDark = false
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(value || '');
  const [isSaving, setIsSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setDraft(value || '');
  }, [value]);

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.max(68, textareaRef.current.scrollHeight + 4)}px`;
    }
  }, [isEditing, draft]);

  const handleCommit = async () => {
    setIsSaving(true);
    await onSave(leadId, field, draft);
    setIsSaving(false);
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCommit();
    }
    if (e.key === 'Escape') {
      setDraft(value || '');
      setIsEditing(false);
    }
  };

  if (isEditing) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%', minWidth: '220px' }} onClick={(e) => e.stopPropagation()}>
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoFocus
          style={{
            width: '100%',
            minHeight: '68px',
            fontSize: '0.85rem',
            lineHeight: '1.45',
            padding: '6px 8px',
            border: isDark ? '1.5px solid #60A5FA' : '1.5px solid #4A8FD8',
            borderRadius: '6px',
            outline: 'none',
            fontFamily: 'inherit',
            resize: 'vertical',
            boxShadow: isDark ? '0 0 0 2px rgba(96, 165, 250, 0.25)' : '0 0 0 2px rgba(59, 130, 246, 0.15)',
            background: isDark ? '#1E293B' : '#FFFFFF',
            color: isDark ? '#F8FAFC' : '#1E293B',
            whiteSpace: 'pre-wrap'
          }}
        />
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={handleCommit}
            disabled={isSaving}
            style={{
              border: 'none',
              background: '#10B981',
              color: 'white',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '0.75rem',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px'
            }}
            title="Guardar cambios (Enter)"
          >
            <Icons.Check />
            <span>Guardar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft(value || '');
              setIsEditing(false);
            }}
            style={{
              border: 'none',
              background: '#94A3B8',
              color: 'white',
              borderRadius: '6px',
              padding: '4px 8px',
              fontSize: '0.75rem',
              cursor: 'pointer'
            }}
            title="Cancelar (Esc)"
          >
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '6px', cursor: 'pointer', width: '100%' }}
      onDoubleClick={() => setIsEditing(true)}
      title="Doble clic o clic en el lápiz para editar"
    >
      <ExpandableText
        text={value}
        maxChars={maxChars}
        forceExpandAll={forceExpandAll}
        fullWidth={fullWidth}
        style={style}
        isDark={isDark}
      />
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsEditing(true);
        }}
        style={{
          border: 'none',
          background: 'transparent',
          cursor: 'pointer',
          padding: '2px 4px',
          color: '#94A3B8',
          opacity: 0.7,
          flexShrink: 0,
          marginTop: '2px'
        }}
        title="Editar texto"
      >
        <Icons.Edit2 />
      </button>
    </div>
  );
};

// ─── Componente Celda de Gestión Call (Selector Minimal + Botón Check + Historial) ─
interface GestCallCellProps {
  lead: LeadData;
  currentCode: string;
  history: CallLogEntry[];
  onConfirmCode: (code: string) => Promise<void>;
  onOpenHistory: (lead: LeadData, mode: 'recent' | 'all') => void;
  isDark?: boolean;
}

const GestCallCell: React.FC<GestCallCellProps> = ({
  lead,
  currentCode,
  history,
  onConfirmCode,
  onOpenHistory,
  isDark = false
}) => {
  const [selectedCode, setSelectedCode] = useState<string>(currentCode || '');
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const clickTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    setSelectedCode(currentCode || '');
  }, [currentCode]);

  const activeOpt = CALL_STATUS_OPTIONS.find(o => o.code === selectedCode);
  const isDirty = selectedCode !== (currentCode || '');
  const totalLogs = history.length;

  const handleCheck = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!selectedCode || isSaving) return;
    setIsSaving(true);
    try {
      await onConfirmCode(selectedCode);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1600);
    } catch (err) {
      console.error('Error registrando gestión:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleHistoryClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      onOpenHistory(lead, 'all');
    } else {
      clickTimerRef.current = setTimeout(() => {
        clickTimerRef.current = null;
        onOpenHistory(lead, 'recent');
      }, 250);
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', width: '100%' }}>
      <select
        value={selectedCode}
        onChange={async (e) => {
          const newCode = e.target.value;
          setSelectedCode(newCode);
          setIsSaving(true);
          try {
            await onConfirmCode(newCode);
            setJustSaved(true);
            setTimeout(() => setJustSaved(false), 1600);
          } catch (err) {
            console.error('Error auto-guardando gestión call:', err);
          } finally {
            setIsSaving(false);
          }
        }}
        style={{
          flex: 1,
          padding: '4px 6px',
          borderRadius: '6px',
          border: isDirty 
            ? (isDark ? '1.5px solid #60A5FA' : '1.5px solid #004D99') 
            : (isDark ? '1px solid #334155' : '1px solid #CBD5E1'),
          background: activeOpt 
            ? (isDark ? (activeOpt.darkBg || 'rgba(59, 130, 246, 0.25)') : activeOpt.bg) 
            : (isDark ? '#1E293B' : '#FFFFFF'),
          color: activeOpt 
            ? (isDark ? (activeOpt.darkColor || '#93C5FD') : activeOpt.color) 
            : (isDark ? '#CBD5E1' : '#334155'),
          fontWeight: 700,
          fontSize: '0.78rem',
          outline: 'none',
          cursor: 'pointer',
          boxShadow: isDirty ? '0 0 0 2px rgba(96, 165, 250, 0.25)' : 'none',
          transition: 'all 0.2s ease'
        }}
        title="Selecciona una opción y da clic en ✓ para guardar la gestión"
      >
        <option value="">-- Sin registrar --</option>
        {CALL_STATUS_OPTIONS.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.code} • {opt.label}
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={handleCheck}
        disabled={!selectedCode || isSaving}
        style={{
          border: justSaved || isDirty ? 'none' : (isDark ? '1px solid #059669' : '1px solid #86EFAC'),
          background: justSaved 
            ? '#10B981' 
            : (isDirty 
              ? '#10B981' 
              : (selectedCode ? (isDark ? 'rgba(16, 185, 129, 0.25)' : '#DCFCE7') : (isDark ? '#0F172A' : '#F1F5F9'))),
          color: justSaved 
            ? '#FFFFFF' 
            : (isDirty 
              ? '#FFFFFF' 
              : (selectedCode ? (isDark ? '#34D399' : '#15803D') : '#94A3B8')),
          borderRadius: '6px',
          minWidth: '32px',
          minHeight: '28px',
          padding: '4px 8px',
          cursor: selectedCode && !isSaving ? 'pointer' : 'not-allowed',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: justSaved || isDirty ? '0 2px 5px rgba(16, 185, 129, 0.35)' : (selectedCode ? '0 1px 2px rgba(0,0,0,0.05)' : 'none'),
          transition: 'all 0.15s ease',
          opacity: isSaving ? 0.7 : 1,
          transform: justSaved ? 'scale(1.08)' : 'none',
          touchAction: 'manipulation'
        }}
        title={
          justSaved 
            ? '¡Gestión registrada con éxito!' 
            : (selectedCode 
              ? `Confirmar llamada (${selectedCode}) con fecha y hora actual (✓)` 
              : 'Selecciona una gestión primero')
        }
      >
        {isSaving ? (
          <span style={{ fontSize: '0.7rem', fontWeight: 800 }}>...</span>
        ) : (
          <Icons.Check />
        )}
      </button>

      <button
        type="button"
        onClick={handleHistoryClick}
        style={{
          border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
          background: totalLogs > 0 
            ? (isDark ? 'rgba(59, 130, 246, 0.2)' : '#F0F5FA') 
            : (isDark ? '#1E293B' : '#FFFFFF'),
          color: totalLogs > 0 
            ? (isDark ? '#60A5FA' : '#004D99') 
            : (isDark ? '#64748B' : '#94A3B8'),
          borderRadius: '6px',
          padding: '4px 6px',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '3px',
          fontSize: '0.72rem',
          fontWeight: 700,
          flexShrink: 0,
          transition: 'all 0.2s ease'
        }}
        title="1 clic: Últimas 3 gestiones | 2 clics: Histórico completo"
      >
        <Icons.History />
        {totalLogs > 0 && <span>{totalLogs}</span>}
      </button>
    </div>
  );
};

// ─── Modal de Historial Minimalista con eliminación individual y limpieza NC ─
interface CallHistoryModalProps {
  lead: LeadData;
  mode: 'recent' | 'all';
  history: CallLogEntry[];
  onClose: () => void;
  onSetMode: (mode: 'recent' | 'all') => void;
  onAddNewLog: (code: string, obs: string) => Promise<void>;
  onDeleteLog: (logId: string) => Promise<void>;
  onClearNC: () => Promise<void>;
  isDark?: boolean;
}

const CallHistoryModal: React.FC<CallHistoryModalProps> = ({
  lead,
  mode,
  history,
  onClose,
  onSetMode,
  onAddNewLog,
  onDeleteLog,
  onClearNC,
  isDark = false
}) => {
  const [newCode, setNewCode] = useState<string>('SC');
  const [newObs, setNewObs] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const displayedLogs = mode === 'recent' ? history.slice(0, 3) : history;
  const hasNC = history.some(l => l.code === 'NC' || l.label === 'No contestó');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCode) return;
    setIsSubmitting(true);
    await onAddNewLog(newCode, newObs);
    setNewObs('');
    setIsSubmitting(false);
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(15, 23, 42, 0.5)',
        backdropFilter: 'blur(3px)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: isDark ? '#0B0F19' : 'white',
          borderRadius: '12px',
          width: '100%',
          maxWidth: '520px',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: isDark ? '0 25px 50px -12px rgba(0, 0, 0, 0.7)' : '0 20px 40px rgba(0,0,0,0.15)',
          border: isDark ? '1px solid #334155' : '1px solid #E2E8F0',
          overflow: 'hidden',
          transition: 'all 0.25s ease'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: isDark ? '#1E293B' : '#F8FAFC' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Icons.Phone />
              <h3 style={{ margin: 0, fontSize: '0.95rem', color: isDark ? '#F8FAFC' : '#0F172A', fontWeight: 700 }}>
                {lead.nombreMadre}
              </h3>
            </div>
            <div style={{ fontSize: '0.75rem', color: '#64748B', marginTop: '2px' }}>
              Tel: <strong>{lead.celular}</strong> • {lead.distrito} • Pestaña: <span style={{ color: '#004D99', fontWeight: 700 }}>{lead.sheetTab || 'Expo M (JA)'}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ border: 'none', background: '#F1F5F9', color: '#64748B', borderRadius: '50%', width: '26px', height: '26px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontWeight: 700, fontSize: '0.8rem' }}
          >
            ✕
          </button>
        </div>

        {/* Tab Switcher & Clean NC button */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 18px', background: isDark ? '#111827' : '#FFFFFF', borderBottom: isDark ? '1px solid #1E293B' : '1px solid #F1F5F9', gap: '6px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              onClick={() => onSetMode('recent')}
              style={{
                border: 'none',
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '0.75rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: mode === 'recent' ? (isDark ? 'rgba(59, 130, 246, 0.25)' : '#F0F5FA') : (isDark ? '#1E293B' : '#F8FAFC'),
                color: mode === 'recent' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B')
              }}
            >
              Últimas 3 Gestiones
            </button>
            <button
              type="button"
              onClick={() => onSetMode('all')}
              style={{
                border: 'none',
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '0.75rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: mode === 'all' ? (isDark ? 'rgba(59, 130, 246, 0.25)' : '#F0F5FA') : (isDark ? '#1E293B' : '#F8FAFC'),
                color: mode === 'all' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B')
              }}
            >
              Histórico Completo ({history.length})
            </button>
          </div>

          {hasNC && (
            <button
              type="button"
              onClick={onClearNC}
              style={{
                border: '1px solid #FECACA',
                background: '#FEF2F2',
                color: '#EF4444',
                padding: '3px 8px',
                borderRadius: '6px',
                fontSize: '0.72rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px'
              }}
              title="Eliminar todos los registros NC de este lead"
            >
              <Icons.Trash2 />
              <span>Eliminar NCs</span>
            </button>
          )}
        </div>

        {/* List of Calls */}
        <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {displayedLogs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '24px 10px', color: '#94A3B8', fontSize: '0.8rem' }}>
              Sin gestiones registradas aún.
            </div>
          ) : (
            displayedLogs.map((log, idx) => {
              const opt = CALL_STATUS_OPTIONS.find(o => o.code === log.code || o.label === log.code);
              return (
                <div
                  key={log.id || idx}
                  style={{
                    border: isDark ? '1px solid #334155' : '1px solid #E2E8F0',
                    borderRadius: '8px',
                    padding: '8px 12px',
                    background: idx === 0 
                      ? (isDark ? '#1E293B' : '#F8FAFC') 
                      : (isDark ? '#111827' : '#FFFFFF'),
                    borderLeft: `3.5px solid ${isDark ? (opt?.darkColor || '#60A5FA') : (opt?.color || '#4A8FD8')}`
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <span
                      style={{
                        background: opt?.bg || '#F0F5FA',
                        color: opt?.color || '#004D99',
                        fontWeight: 700,
                        fontSize: '0.72rem',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        border: `1px solid ${opt?.border || '#93C5FD'}`
                      }}
                    >
                      {opt?.code || log.code} • {opt?.label || log.label || 'Gestión'}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '0.72rem', color: '#64748B' }}>
                        {log.datetime}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteLog(log.id)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#EF4444',
                          cursor: 'pointer',
                          padding: '2px',
                          display: 'flex',
                          alignItems: 'center',
                          opacity: 0.75
                        }}
                        title="Eliminar este registro del histórico"
                      >
                        <Icons.Trash2 />
                      </button>
                    </div>
                  </div>

                  {log.observation ? (
                    <div style={{ fontSize: '0.8rem', color: isDark ? '#E2E8F0' : '#334155', lineHeight: '1.4', marginTop: '3px' }}>
                      {log.observation}
                    </div>
                  ) : (
                    <div style={{ fontSize: '0.72rem', color: '#94A3B8', fontStyle: 'italic' }}>
                      Sin observaciones
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Minimal Add New Call Bar */}
        <form onSubmit={handleAdd} style={{ padding: '10px 18px', borderTop: isDark ? '1px solid #334155' : '1px solid #E2E8F0', background: isDark ? '#1E293B' : '#F8FAFC', display: 'flex', gap: '6px', alignItems: 'center' }}>
          <select
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            style={{
              padding: '5px 8px',
              borderRadius: '6px',
              border: isDark ? '1px solid #475569' : '1px solid #CBD5E1',
              fontSize: '0.75rem',
              fontWeight: 700,
              background: isDark ? '#0B0F19' : 'white',
              color: isDark ? '#F8FAFC' : '#1E293B',
              outline: 'none'
            }}
          >
            {CALL_STATUS_OPTIONS.map(opt => (
              <option key={opt.code} value={opt.code}>{opt.code} ({opt.label})</option>
            ))}
          </select>
          <input
            type="text"
            value={newObs}
            onChange={(e) => setNewObs(e.target.value)}
            placeholder="Observación de la llamada..."
            style={{
              flex: 1,
              padding: '5px 8px',
              borderRadius: '6px',
              border: isDark ? '1px solid #475569' : '1px solid #CBD5E1',
              fontSize: '0.75rem',
              outline: 'none',
              background: isDark ? '#0B0F19' : 'white',
              color: isDark ? '#F8FAFC' : '#1E293B'
            }}
          />
          <button
            type="submit"
            disabled={isSubmitting}
            style={{
              background: '#10B981',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              padding: '5px 10px',
              fontSize: '0.75rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px'
            }}
            title="Guardar nueva gestión (✓)"
          >
            <Icons.Check />
            <span>Guardar</span>
          </button>
        </form>
      </div>
    </div>
  );
};

// ─── Helper para normalizar texto (Title Case y remover puntuación final) ────
export const normalizeTitleCase = (str: string): string => {
  if (!str) return '';
  const cleaned = str.trim().replace(/^[,.\s-]+|[,.\s-]+$/g, '');
  if (!cleaned) return '';
  return cleaned
    .toLowerCase()
    .split(/\s+/)
    .map(word => {
      if (['de', 'del', 'la', 'las', 'el', 'los', 'y', 'en'].includes(word)) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
};

// ─── Componente Popover de Filtro Tipo Google Sheets ─────────────────────────
interface ColumnFilterPopoverProps {
  columnKey: 'gestCall' | 'distrito' | 'estadoCrm' | 'timestamp';
  columnLabel: string;
  uniqueValues: string[];
  selectedValues: string[];
  onApply: (selected: string[]) => void;
  onClose: () => void;
  renderValueLabel?: (val: string) => React.ReactNode;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  isDark?: boolean;
}

const ColumnFilterPopover: React.FC<ColumnFilterPopoverProps> = ({
  columnLabel,
  uniqueValues,
  selectedValues,
  onApply,
  onClose,
  renderValueLabel,
  triggerRef,
  isDark = false
}) => {
  const [tempSelected, setTempSelected] = useState<Set<string>>(() => new Set(selectedValues));
  const [filterSearch, setFilterSearch] = useState<string>('');
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    if (triggerRef?.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popoverWidth = 260;
      let left = rect.left;
      // Evitar salir de la pantalla por la derecha
      if (left + popoverWidth > window.innerWidth - 10) {
        left = window.innerWidth - popoverWidth - 10;
      }
      if (left < 10) left = 10;

      setCoords({
        top: rect.bottom + 6,
        left
      });
    }
  }, [triggerRef]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        triggerRef?.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose, triggerRef]);

  const filteredValues = uniqueValues.filter(val => {
    const displayStr = val === '__BLANK__' ? '(Vacías)' : val;
    return displayStr.toLowerCase().includes(filterSearch.toLowerCase());
  });

  const handleToggleValue = (val: string) => {
    setTempSelected(prev => {
      const next = new Set(prev);
      if (next.has(val)) {
        next.delete(val);
      } else {
        next.add(val);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    setTempSelected(new Set(uniqueValues));
  };

  const handleClearAll = () => {
    setTempSelected(new Set());
  };

  const handleApply = () => {
    onApply(Array.from(tempSelected));
    onClose();
  };

  return (
    <div
      ref={popoverRef}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        zIndex: 99999,
        background: isDark ? '#1E293B' : '#FFFFFF',
        borderRadius: '10px',
        boxShadow: isDark 
          ? '0 16px 40px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255,255,255,0.08)' 
          : '0 12px 36px rgba(15, 23, 42, 0.22), 0 4px 12px rgba(15, 23, 42, 0.1)',
        border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
        width: '260px',
        padding: '14px',
        fontSize: '0.82rem',
        color: isDark ? '#F8FAFC' : '#1E293B',
        textAlign: 'left',
        fontWeight: 'normal',
        transition: 'background 0.25s ease'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
        <span style={{ fontWeight: 700, fontSize: '0.84rem', color: isDark ? '#F8FAFC' : '#0F172A' }}>
          Filtrar por {columnLabel}
        </span>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
            color: '#94A3B8',
            fontSize: '1rem',
            padding: '0 4px',
            lineHeight: 1
          }}
          title="Cerrar"
        >
          ✕
        </button>
      </div>

      {/* Input de búsqueda de valores */}
      <div style={{ marginBottom: '8px' }}>
        <input
          type="text"
          value={filterSearch}
          onChange={(e) => setFilterSearch(e.target.value)}
          placeholder="Buscar valores..."
          style={{
            width: '100%',
            padding: '6px 10px',
            borderRadius: '6px',
            border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
            background: isDark ? '#0B0F19' : '#FFFFFF',
            color: isDark ? '#F8FAFC' : '#1E293B',
            fontSize: '0.8rem',
            outline: 'none',
            boxSizing: 'border-box'
          }}
          autoFocus
        />
      </div>

      {/* Botones Seleccionar Todo / Borrar */}
      <div style={{ display: 'flex', gap: '10px', marginBottom: '8px', paddingBottom: '8px', borderBottom: isDark ? '1px solid #334155' : '1px solid #F1F5F9' }}>
        <button
          type="button"
          onClick={handleSelectAll}
          style={{
            border: 'none',
            background: 'none',
            color: isDark ? '#60A5FA' : '#004D99',
            fontSize: '0.74rem',
            fontWeight: 600,
            cursor: 'pointer',
            padding: 0
          }}
        >
          Seleccionar todo
        </button>
        <span style={{ color: isDark ? '#475569' : '#CBD5E1' }}>•</span>
        <button
          type="button"
          onClick={handleClearAll}
          style={{
            border: 'none',
            background: 'none',
            color: isDark ? '#60A5FA' : '#004D99',
            fontSize: '0.74rem',
            fontWeight: 600,
            cursor: 'pointer',
            padding: 0
          }}
        >
          Borrar
        </button>
      </div>

      {/* Lista de checkboxes con scroll */}
      <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '10px', paddingRight: '4px' }}>
        {filteredValues.length === 0 ? (
          <div style={{ color: '#94A3B8', fontSize: '0.75rem', padding: '12px 0', textAlign: 'center' }}>
            No se encontraron coincidencias
          </div>
        ) : (
          filteredValues.map(val => {
            const isChecked = tempSelected.has(val);
            return (
              <label
                key={val}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  cursor: 'pointer',
                  padding: '4px 6px',
                  borderRadius: '6px',
                  background: isChecked ? (isDark ? 'rgba(59, 130, 246, 0.15)' : '#F1F5F9') : 'transparent',
                  color: isDark ? '#E2E8F0' : 'inherit',
                  fontSize: '0.78rem'
                }}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => handleToggleValue(val)}
                  style={{ cursor: 'pointer', accentColor: '#004D99', margin: 0 }}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {renderValueLabel ? renderValueLabel(val) : (val === '__BLANK__' ? <em style={{ color: '#94A3B8' }}>(Vacías)</em> : val)}
                </span>
              </label>
            );
          })
        )}
      </div>

      {/* Botones de acción */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '8px', borderTop: isDark ? '1px solid #334155' : '1px solid #E2E8F0' }}>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
            background: isDark ? '#1E293B' : '#FFFFFF',
            color: isDark ? '#94A3B8' : '#475569',
            padding: '5px 12px',
            borderRadius: '6px',
            fontSize: '0.75rem',
            fontWeight: 600,
            cursor: 'pointer'
          }}
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={handleApply}
          style={{
            border: 'none',
            background: '#004D99',
            color: '#FFFFFF',
            padding: '5px 14px',
            borderRadius: '6px',
            fontSize: '0.75rem',
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          Aceptar
        </button>
      </div>
    </div>
  );
};

// ─── Main Admin Panel Component ───────────────────────────────────────────────
export const VitalityAdmin: React.FC<Props> = ({ leads, onClose, onUpdateLead, onDeleteLead }) => {
  const [viewMode, setViewMode] = useState<'spreadsheet' | 'crm' | 'campaigns' | 'contacts' | 'calendar'>('spreadsheet');
  const [isWaAccountModalOpen, setIsWaAccountModalOpen] = useState<boolean>(false);
  const [waLiveTopbar, setWaLiveTopbar] = useState<{
    extInstalled: boolean;
    waConnected: boolean;
    connectedNumber: string | null;
  }>({
    extInstalled: false,
    waConnected: false,
    connectedNumber: null
  });
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [columnFilters, setColumnFilters] = useState<Record<string, string[]>>({});
  const [activeFilterCol, setActiveFilterCol] = useState<string | null>(null);
  const filterBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [expandAllTexts, setExpandAllTexts] = useState<boolean>(false);
  const [isColMenuOpen, setIsColMenuOpen] = useState<boolean>(false);

  // ── Estado bidireccional Spread ↔ Campañas ─────────────────────────────────
  const [excludedCampaignEntries, setExcludedCampaignEntries] = useState<ExcludedCampaignFilterEntry[]>(() => {
    try {
      const raw = localStorage.getItem(LS_EXCLUDED_CAMPAIGNS);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [campaignPreviewFilter, setCampaignPreviewFilter] = useState<CampaignPreviewFilterConfig>(() => {
    try {
      const raw = localStorage.getItem(LS_CAMPAIGN_PREVIEW_FILTER);
      if (!raw) return DEFAULT_CAMPAIGN_PREVIEW_FILTER;
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_CAMPAIGN_PREVIEW_FILTER,
        ...(parsed && typeof parsed === 'object' ? parsed : {})
      };
    } catch {
      return DEFAULT_CAMPAIGN_PREVIEW_FILTER;
    }
  });

  const [isCmpFilterPopoverOpen, setIsCmpFilterPopoverOpen] = useState<boolean>(false);
  const [liveCampaigns, setLiveCampaigns] = useState<WhatsAppCampaign[]>([]);
  const [liveOutbox, setLiveOutbox] = useState<WhatsAppOutboxItem[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_EXCLUDED_CAMPAIGNS, JSON.stringify(excludedCampaignEntries));
    } catch (e) {
      console.warn('Error saving excluded campaigns to localStorage', e);
    }
  }, [excludedCampaignEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_CAMPAIGN_PREVIEW_FILTER, JSON.stringify(campaignPreviewFilter));
    } catch (e) {
      console.warn('Error saving campaign preview filter to localStorage', e);
    }
  }, [campaignPreviewFilter]);

  useEffect(() => {
    const unsubCampaigns = subscribeToCampaigns(setLiveCampaigns);
    const unsubOutbox = subscribeToOutbox(setLiveOutbox);
    return () => {
      unsubCampaigns();
      unsubOutbox();
    };
  }, []);

  // ── Drag & Scroll para barra de pestañas inferior ─────────────────────────
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const isDraggingTabsRef = useRef<boolean>(false);
  const startTabsXRef = useRef<number>(0);
  const startScrollLeftRef = useRef<number>(0);
  const hasDraggedRef = useRef<boolean>(false);

  const handleTabsMouseDown = (e: React.MouseEvent) => {
    if (!tabsScrollRef.current) return;
    isDraggingTabsRef.current = true;
    hasDraggedRef.current = false;
    startTabsXRef.current = e.pageX - tabsScrollRef.current.offsetLeft;
    startScrollLeftRef.current = tabsScrollRef.current.scrollLeft;
  };

  const handleTabsMouseMove = (e: React.MouseEvent) => {
    if (!isDraggingTabsRef.current || !tabsScrollRef.current) return;
    const x = e.pageX - tabsScrollRef.current.offsetLeft;
    const walk = (x - startTabsXRef.current) * 1.5;
    if (Math.abs(walk) > 4) {
      hasDraggedRef.current = true;
    }
    tabsScrollRef.current.scrollLeft = startScrollLeftRef.current - walk;
  };

  const handleTabsMouseUp = () => {
    isDraggingTabsRef.current = false;
  };

  // ── Auth & Google Contacts Sync States (Global Auth Context) ──────────────
  const {
    currentUser,
    userProfile,
    isAuthLoading,
    loginWithGoogle: authLogin,
    updateMyWhatsAppNumber,
    effectiveWhatsAppNumber,
    effectiveWhatsAppDisplay,
    logout: authLogout
  } = useAuth();

  // Escuchar telemetría EN VIVO de la extensión vitality-ws-dispatcher desde cualquier pestaña del CRM
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return;
      const { type, state, extensionInstalled } = e.data;
      if (
        type === 'VITALITY_TICKTOOL_PONG' ||
        type === 'Vitality_TICKTOOL_PONG' ||
        type === 'VITALITY_TICKTOOL_STATUS_UPDATED' ||
        type === 'Vitality_TICKTOOL_STATUS_UPDATED' ||
        type === 'VITALITY_WA_LIVE_STATUS'
      ) {
        const st = state || e.data.payload || {};
        setWaLiveTopbar((prev) => ({
          extInstalled: extensionInstalled !== undefined ? Boolean(extensionInstalled) : true,
          waConnected: Boolean(st?.waConnected ?? e.data.waConnected ?? prev.waConnected),
          connectedNumber:
            st?.accountVerification?.connectedNumber ||
            st?.connectedNumber ||
            e.data.connectedNumber ||
            prev.connectedNumber
        }));
      }
    };
    window.addEventListener('message', onMessage);
    const ping = () => {
      try {
        window.postMessage({ type: 'VITALITY_TICKTOOL_PING' }, '*');
      } catch (_) {}
    };
    ping();
    const timer = window.setInterval(ping, 10000);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(timer);
    };
  }, []);
  const [contactsMap, setContactsMap] = useState<Map<string, GoogleContact>>(() => {
    return createContactsMap(getCachedContacts());
  });
  const [isSyncingContacts, setIsSyncingContacts] = useState<boolean>(false);
  const [onlyUnsavedContacts, setOnlyUnsavedContacts] = useState<boolean>(false);

  const [crmUsersList, setCrmUsersList] = useState<CrmUserProfile[]>([]);

  const currentEmailLower = (currentUser?.email || '').toLowerCase();
  const isUltraAdminUser = Boolean(
    userProfile?.role === 'ultra_admin' ||
    currentEmailLower === 'mipropiadinastia@gmail.com'
  );
  const isSuperAdminUser = Boolean(
    userProfile?.role === 'superadmin' ||
    currentEmailLower.includes('r.olaizola') ||
    currentEmailLower.includes('ricfel')
  );
  const isPrivilegedAdmin = isUltraAdminUser || isSuperAdminUser;

  // Cargar lista completa de vendedores registrados en Firestore para admins (UltraAdmin y SuperAdmin / Ricfel)
  useEffect(() => {
    if (!currentUser || !isPrivilegedAdmin) return;
    let active = true;
    getAllCrmUsers()
      .then((users) => {
        if (active) setCrmUsersList(users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser, isPrivilegedAdmin]);

  // Lista unificada y deduplicada de todos los vendedores accesibles para SuperAdmin / UltraAdmin
  const availableReps = React.useMemo(() => {
    const baseReps = ['Jangel', 'Ric', 'Sami', 'Marce'];
    const seen = new Set<string>(['jangel', 'jose angel', 'josé angel borges', 'ric', 'ricfel', 'ricfel olaizola', 'sami', 'marce', 'all', 'todos', 'ultra admin (dinastía)', 'asesor vitality', 'asesor comercial', 'usuario']);
    const extras: string[] = [];

    const tryAdd = (raw?: string | null) => {
      const name = (raw || '').trim();
      if (!name) return;
      const lower = name.toLowerCase();
      if (seen.has(lower)) return;
      if (lower.includes('ricfel') || lower.includes('jangel') || lower.includes('jose angel') || lower.includes('josé angel')) return;
      seen.add(lower);
      extras.push(name);
    };

    crmUsersList.forEach((u) => {
      tryAdd(u.assignedRepName);
      tryAdd(u.displayName);
    });

    leads.forEach((l) => {
      tryAdd((l as any).assignedRep || (l as any).salesRep);
    });

    return [...baseReps, ...extras];
  }, [crmUsersList, leads]);

  // Sincronizar roles y asignación desde el perfil de Auth Global
  useEffect(() => {
    if (userProfile) {
      const emailLower = (userProfile.email || currentUser?.email || '').toLowerCase();
      const isRicSuper = userProfile.role === 'superadmin' || emailLower.includes('r.olaizola') || emailLower.includes('ricfel');
      if (userProfile.role === 'ultra_admin' || isRicSuper) {
        setSelectedRep('ALL');
      } else if (userProfile.assignedRepName === 'Jangel' || userProfile.assignedRepName === 'Jose Angel') {
        setSelectedRep('Jangel');
        setActiveTab('Prospecc');
      } else if (userProfile.assignedRepName) {
        setSelectedRep(userProfile.assignedRepName as AdminRep);
        setActiveTab('Prospecc');
      }
      const token = getStoredAccessToken();
      if (token) {
        handleSyncContacts(token, false);
      }
    }
  }, [userProfile]);

  // Función para sincronizar contactos de Google y actualizar nombres en CRM
  const handleSyncContacts = async (token?: string, userInitiated = true) => {
    const accessToken = token || getStoredAccessToken();
    if (!accessToken) {
      if (userInitiated) {
        handleGoogleLogin();
      }
      return;
    }
    setIsSyncingContacts(true);
    try {
      const contacts = await fetchGoogleContacts(accessToken);
      const mapped = createContactsMap(contacts);
      setContactsMap(mapped);

      // Sincronización inteligente de nombres:
      // Si un lead del CRM coincide por teléfono con la agenda de Google Contacts
      // y el nombre en Google Contacts es más reciente o diferente, actualizarlo en CRM y Firestore.
      let updatedCount = 0;
      for (const lead of leads) {
        const rawPhone = getLeadField(lead, 'celular');
        const phoneNorm = normalizePhone(rawPhone);
        if (!phoneNorm) continue;

        const matched = mapped.get(phoneNorm);
        if (matched && matched.name && matched.name !== 'Sin Nombre') {
          const currentName = (getLeadField(lead, 'nombreMadre') || '').trim();
          const googleName = matched.name.trim();

          // Si difiere o el CRM tenía un nombre genérico/incompleto, actualizar
          if (currentName !== googleName) {
            console.log(`[Google Contacts Sync] Actualizando ${lead.id}: '${currentName}' -> '${googleName}'`);
            const updatedLead: LeadData = {
              ...lead,
              nombreMadre: googleName
            };
            onUpdateLead(updatedLead);
            try {
              await saveCloudLead(updatedLead);
            } catch (err) {
              console.warn(`Error guardando nombre sincronizado para lead ${lead.id}:`, err);
            }
            updatedCount++;
          }
        }
      }
      if (updatedCount > 0) {
        console.log(`[Google Contacts Sync] Se actualizaron ${updatedCount} nombres desde Google Contacts.`);
      }
    } catch (e: any) {
      console.warn('Error al sincronizar contactos:', e);
      const isInsufficientScope = e?.message?.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') || e?.message?.includes('403');
      if (isInsufficientScope) {
        // Purgar token viejo sin scope y re-lanzar popup de consentimiento
        setStoredAccessToken(null);
        if (userInitiated) {
          console.log('[Google Contacts] Token sin scope de contactos detectado. Reautenticando...');
          handleGoogleLogin();
        }
      } else if (userInitiated) {
        setAuthErrorModal({
          code: 'google-people-api/error',
          message: e?.message || 'Error al obtener contactos desde la API de Google People.'
        });
      }
    } finally {
      setIsSyncingContacts(false);
    }
  };

  const [authErrorModal, setAuthErrorModal] = useState<{ code: string; message: string } | null>(null);

  // Login con Google
  const handleGoogleLogin = async (advisorName?: string) => {
    try {
      const { profile } = await authLogin(advisorName);
      if (profile?.role === 'superadmin') {
        setSelectedRep('ALL');
      } else if (profile?.assignedRepName) {
        setSelectedRep(profile.assignedRepName as AdminRep);
        if (profile.assignedRepName === 'Ric' || profile.assignedRepName === 'Ricfel') {
          setSelectedRep('Ric');
          setActiveTab('Mod Avcn (R)');
        } else {
          setActiveTab('Prospecc');
        }
      }
      const accessToken = getStoredAccessToken();
      if (accessToken) {
        await handleSyncContacts(accessToken, false);
        try {
          window.dispatchEvent(new Event('vitality_google_token_updated'));
        } catch {}
      }
    } catch (e: any) {
      console.error('Error al iniciar sesión con Google:', e);
      const code = e?.code || 'auth/unknown';
      const msg = e?.message || 'Error desconocido al conectar con Google.';
      setAuthErrorModal({ code, message: msg });
      throw e;
    }
  };

  // Logout
  const handleLogout = async () => {
    try {
      await authLogout();
    } catch (e) {
      console.error('Error al cerrar sesión:', e);
    }
  };

  // Exportar lista actual a CSV de Google Contacts
  const handleExportGoogleContacts = () => {
    const dataToExport = filteredLeads.map(l => ({
      nombreMadre: getLeadField(l, 'nombreMadre'),
      celular: getLeadField(l, 'celular'),
      distrito: getLeadField(l, 'distrito'),
      sheetTab: getLeadSheetTab(l)
    }));
    const filename = `contactos_vitality_${activeTab === '__ALL__' ? 'todas' : activeTab.replace(/\s+/g, '_')}.csv`;
    exportLeadsToGoogleContactsCsv(dataToExport, filename);
  };

  // ── Encargado / Perfil Switcher State (José Angel vs Ricfel) ────────────────
  // ── Vista Alternable: Clientes vs Reclutas (Single Toggle Button) ──────────
  const [leadCategoryView, setLeadCategoryView] = useState<'clientes' | 'reclutas'>(() => {
    try {
      const saved = localStorage.getItem(LS_LEAD_CATEGORY_VIEW);
      if (saved === 'reclutas' || saved === 'clientes') return saved;
      return 'clientes';
    } catch {
      return 'clientes';
    }
  });

  const handleToggleCategoryView = () => {
    const nextView = leadCategoryView === 'clientes' ? 'reclutas' : 'clientes';
    setLeadCategoryView(nextView);
    try {
      localStorage.setItem(LS_LEAD_CATEGORY_VIEW, nextView);
    } catch (e) {}
    if (nextView === 'reclutas') {
      setActiveTab('Esan');
    } else {
      setActiveTab('Prospecc');
    }
  };

  const isDark = leadCategoryView === 'reclutas';

  const [selectedRep, setSelectedRep] = useState<AdminRep>(() => {
    try {
      const saved = localStorage.getItem(LS_ACTIVE_ADMIN_REP);
      if (saved === 'Ric' || saved === 'Ricfel' || saved === 'Jose Angel' || saved === 'ALL') return saved as AdminRep;
      return 'ALL';
    } catch {
      return 'ALL';
    }
  });
  const [showRepModal, setShowRepModal] = useState<boolean>(false);
  const [isPortalOpen, setIsPortalOpen] = useState<boolean>(false);

  // Rol estricto para acceso al Portal: solo SuperAdmin (Ric) y UltraAdmin (mipropiadinastia@gmail.com)
  // jangelborges@gmail.com es cuenta de vendedor (sales_rep) y NO tiene acceso al Portal
  const isPortalAuthorized = Boolean(
    userProfile?.role === 'ultra_admin' ||
    userProfile?.role === 'superadmin' ||
    currentUser?.email?.toLowerCase().includes('r.olaizola') ||
    currentUser?.email?.toLowerCase().includes('ricfel') ||
    currentUser?.email === 'mipropiadinastia@gmail.com'
  );

  const handleSelectRep = (rep: AdminRep) => {
    setSelectedRep(rep);
    try {
      localStorage.setItem(LS_ACTIVE_ADMIN_REP, rep);
    } catch (e) {}
    if (rep === 'Ric' || rep === 'Ricfel') {
      setActiveTab('Mod Avcn (R)');
    } else {
      setActiveTab('Prospecc');
    }
    setShowRepModal(false);
  };

  // ── Sheet Tabs State sincronizado en tiempo real con Firestore ──────────────
  const [sheetTabs, setSheetTabs] = useState<string[]>(() => getSavedSheetTabs());
  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const active = localStorage.getItem(LS_ACTIVE_SHEET_TAB);
      return active || 'Prospecc';
    } catch {
      return 'Prospecc';
    }
  });

  // Escucha en tiempo real de pestañas desde la nube
  useEffect(() => {
    const unsubscribe = subscribeToCloudTabs((cloudTabs) => {
      setSheetTabs(cloudTabs);
    });
    return () => unsubscribe();
  }, []);

  // New tab inline creator state
  const [isAddingTab, setIsAddingTab] = useState<boolean>(false);
  const [newTabInput, setNewTabInput] = useState<string>('');
  const [sessionCreatedTabs, setSessionCreatedTabs] = useState<string[]>([]);

  // Tick Tool (Campañas WhatsApp) Checkbox Selection State
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        window.parent.postMessage(
          {
            type: 'VITALITY_CRM_SELECTION',
            leadIds: selectedLeadIds,
            selectedLeadIds,
            activeTab
          },
          '*'
        );
      }
    } catch (e) {}
  }, [selectedLeadIds, activeTab]);

  // Modal de Historial State
  const [activeHistoryModal, setActiveHistoryModal] = useState<{
    lead: LeadData;
    mode: 'recent' | 'all';
  } | null>(null);

  // Modal de Ficha de Cliente State
  const [activeClientFicha, setActiveClientFicha] = useState<LeadData | null>(null);

  // ── 1. Column Config & Visibility State with LocalStorage Persistence ───────
  const [columnConfig, setColumnConfig] = useState<ColumnConfig>(() => {
    try {
      const saved = localStorage.getItem(LS_COLUMNS_CONFIG);
      if (saved) {
        const parsed = JSON.parse(saved);
        const validOrder: ColumnKey[] = Array.isArray(parsed.order)
          ? parsed.order.filter((k: any) => DEFAULT_COLUMN_KEYS.includes(k))
          : [];
        DEFAULT_COLUMN_KEYS.forEach(k => {
          if (!validOrder.includes(k)) validOrder.push(k);
        });
        const validVisible: Record<ColumnKey, boolean> = {} as any;
        DEFAULT_COLUMN_KEYS.forEach(k => {
          validVisible[k] = parsed.visible && typeof parsed.visible[k] === 'boolean'
            ? parsed.visible[k]
            : true;
        });
        return { order: validOrder, visible: validVisible };
      }
    } catch (e) {}
    const defaultVisible: Record<ColumnKey, boolean> = {} as any;
    DEFAULT_COLUMN_KEYS.forEach(k => { defaultVisible[k] = true; });
    return { order: [...DEFAULT_COLUMN_KEYS], visible: defaultVisible };
  });

  const [saveColumnFeedback, setSaveColumnFeedback] = useState(false);
  const [draggedColIdx, setDraggedColIdx] = useState<number | null>(null);

  // Modales de Acciones Masivas y Contactos
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isAddLeadModalOpen, setIsAddLeadModalOpen] = useState(false);
  const [newLeadNombre, setNewLeadNombre] = useState('');
  const [newLeadApellido, setNewLeadApellido] = useState('');
  const [newLeadCelular, setNewLeadCelular] = useState('');
  const [newLeadDistrito, setNewLeadDistrito] = useState('');
  const [newLeadObs, setNewLeadObs] = useState('');
  const [newLeadTabMode, setNewLeadTabMode] = useState<'existing' | 'new'>('existing');
  const [newLeadTargetTab, setNewLeadTargetTab] = useState('Prospecc');
  const [newLeadCustomTab, setNewLeadCustomTab] = useState('');
  const [newLeadTipo, setNewLeadTipo] = useState<'cliente' | 'rec'>('cliente');
  const [recCustomTabs, setRecCustomTabs] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(LS_REC_CUSTOM_TABS);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isSavingNewLead, setIsSavingNewLead] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  // Kanban Drag & Drop State
  const [draggedLeadId, setDraggedLeadId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);

  // ── 2. Local Text Edits & Call Logs Cache with LocalStorage Persistence ──────
  const [localEdits, setLocalEdits] = useState<Record<string, Partial<LeadData>>>(() => {
    try {
      const saved = localStorage.getItem(LS_LOCAL_EDITS);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const isFichaEligible = useCallback((lead: LeadData) => {
    const estado = getLeadField(lead, 'estadoCrm');
    return (
      estado === 'ganado' ||
      getLeadSheetTab(lead) === 'Clientes' ||
      Boolean(lead.clienteFicha) ||
      Boolean(lead.numeroCliente)
    );
  }, [localEdits]);

  // Broadcast resolved leads & activeTab to parent QZ-Hub Tick Tool
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        const resolvedLeads = leads.map((l) => {
          const edit = localEdits[l.id] || {};
          const merged = { ...l, ...edit };
          const tab = merged.sheetTab && merged.sheetTab.trim() !== '' ? merged.sheetTab : 'Expo M (JA)';
          return {
            id: merged.id,
            momName: merged.nombreMadre || 'Sin nombre',
            phone: merged.celular || '',
            origin: tab,
            district: merged.distrito || 'Lima',
            childAge: merged.edadHijos || '',
            interestNotes: merged.observaciones || ''
          };
        });
        window.parent.postMessage(
          {
            type: 'VITALITY_CRM_LEADS_SYNC',
            leads: resolvedLeads,
            activeTab,
            sheetTabs
          },
          '*'
        );
      }
    } catch (e) {}
  }, [leads, localEdits, activeTab, sheetTabs]);

  // Save column config whenever changed
  useEffect(() => {
    try {
      localStorage.setItem(LS_COLUMNS_CONFIG, JSON.stringify(columnConfig));
    } catch (e) {
      console.warn('Error saving column config to localStorage', e);
    }
  }, [columnConfig]);

  // Save local edits whenever changed
  useEffect(() => {
    try {
      localStorage.setItem(LS_LOCAL_EDITS, JSON.stringify(localEdits));
    } catch (e) {
      console.warn('Error saving local edits to localStorage', e);
    }
  }, [localEdits]);

  // Save active tab
  const handleSelectTab = (tab: string) => {
    setActiveTab(tab);
    try {
      localStorage.setItem(LS_ACTIVE_SHEET_TAB, tab);
    } catch (e) {}
  };

  // Add new sheet tab to cloud
  const handleCreateNewTab = async () => {
    const trimmed = newTabInput.trim();
    if (!trimmed) {
      setIsAddingTab(false);
      return;
    }
    try {
      const updated = await addCloudTab(trimmed);
      setSheetTabs(updated);
      setSessionCreatedTabs((prev) => Array.from(new Set([...prev, trimmed])));

      // Si el usuario tiene assignedTabs o es vendedor, persistir la pestaña en su perfil para que no desaparezca aunque esté vacía
      if (currentUser?.uid && userProfile && userProfile.role === 'sales_rep') {
        const nextAssigned = Array.from(new Set([...(userProfile.assignedTabs || []), trimmed]));
        updateUserProfile(currentUser.uid, { assignedTabs: nextAssigned }).catch(() => {});
      }

      handleSelectTab(trimmed);
    } catch (err) {
      console.warn('Error creando pestaña:', err);
      alert('No se pudo crear la pestaña. Intenta nuevamente.');
    } finally {
      setNewTabInput('');
      setIsAddingTab(false);
    }
  };

  // Delete sheet tab from cloud
  const handleDeleteTab = async (tabToDelete: string) => {
    if (!window.confirm(`¿Seguro que deseas eliminar la pestaña "${tabToDelete}" de la nube?`)) return;
    const updated = await deleteCloudTab(tabToDelete);
    setSheetTabs(updated);
    if (activeTab === tabToDelete) {
      handleSelectTab('Expo M (JA)');
    }
  };

  const isColCollapsed = (key: ColumnKey) => !columnConfig.visible[key];
  const isColVisible = (key: ColumnKey) => !!columnConfig.visible[key];

  const toggleColumnVisibility = (key: ColumnKey) => {
    setColumnConfig(prev => ({
      ...prev,
      visible: {
        ...prev.visible,
        [key]: !prev.visible[key]
      }
    }));
  };

  const moveColumn = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= columnConfig.order.length) return;
    const newOrder = [...columnConfig.order];
    const [removed] = newOrder.splice(index, 1);
    newOrder.splice(targetIndex, 0, removed);
    setColumnConfig(prev => ({ ...prev, order: newOrder }));
  };

  const handleColDragStart = (idx: number) => {
    setDraggedColIdx(idx);
  };

  const handleColDrop = (targetIdx: number) => {
    if (draggedColIdx === null || draggedColIdx === targetIdx) return;
    const newOrder = [...columnConfig.order];
    const [item] = newOrder.splice(draggedColIdx, 1);
    newOrder.splice(targetIdx, 0, item);
    setColumnConfig(prev => ({ ...prev, order: newOrder }));
    setDraggedColIdx(null);
  };

  const handleSaveColumnConfig = () => {
    try {
      localStorage.setItem(LS_COLUMNS_CONFIG, JSON.stringify(columnConfig));
      setSaveColumnFeedback(true);
      setTimeout(() => setSaveColumnFeedback(false), 2000);
    } catch (e) {
      console.warn('Error saving column config', e);
    }
  };

  const orderedVisibleColumns = React.useMemo(() => {
    return columnConfig.order.filter(key => columnConfig.visible[key]);
  }, [columnConfig]);

  const getLeadField = (lead: LeadData, field: keyof LeadData): any => {
    const edit = localEdits[lead.id];
    if (edit && edit[field] !== undefined) {
      return edit[field];
    }
    return lead[field];
  };

  // Resolver a qué pestaña pertenece el lead
  const getLeadSheetTab = (lead: LeadData): string => {
    const tab = getLeadField(lead, 'sheetTab');
    if (tab && tab.trim() !== '') {
      // En modo Reclutas: normalizar las 3 pestañas base y preservar solo pestañas personalizadas creadas para Reclutas
      if (leadCategoryView === 'reclutas') {
        if (tab.includes('Esan')) return 'Esan';
        if (tab === 'Mod Aviacion' || tab === 'Mod Aviacion (JA)' || tab.includes('Aviacion')) return 'Mod Aviacion';
        if (tab === 'RP' || tab.includes('/ RP') || tab.startsWith('RP') || tab.includes('Royal')) return 'RP';
        if (recCustomTabs.includes(tab)) return tab;
        return 'RP';
      }
      // En modo Clientes: preservar el nombre exacto de la pestaña (ej: 'Mod Aviacion (JA)')
      return tab;
    }
    // Si es recluta pero no tiene tab especificada, inferir de nombreMadre
    if (lead.tipoLead === 'rec' || (lead.nombreMadre && lead.nombreMadre.includes('/ Rec /'))) {
      const name = lead.nombreMadre || '';
      if (name.includes('Esan')) return 'Esan';
      if (name.includes('Mod Aviacion') || name.includes('Aviacion')) return 'Mod Aviacion';
      if (name.includes('/ RP') || name.includes('/ Royal')) return 'RP';
      return 'RP';
    }
    return 'Prospecc';
  };

  const getLeadHistory = (lead: LeadData): CallLogEntry[] => {
    const edit = localEdits[lead.id];
    if (edit && edit.callHistory !== undefined) {
      return edit.callHistory;
    }
    if (lead.callHistory && lead.callHistory.length > 0) {
      return lead.callHistory;
    }
    if (lead.gestCall && lead.gestCall.trim() !== '') {
      return [
        {
          id: `log-init-${lead.id}`,
          code: lead.gestCall,
          datetime: lead.timestamp || formatShortDate(),
          observation: lead.obserCalls || ''
        }
      ];
    }
    return [];
  };

  // ── 3. Save Text Field Handler (Cloud Firestore + LocalStorage) ────────────
  const handleSaveField = useCallback(async (leadId: string, field: keyof LeadData, value: string) => {
    setLocalEdits(prev => ({
      ...prev,
      [leadId]: {
        ...(prev[leadId] || {}),
        [field]: value
      }
    }));

    const target = leads.find(l => l.id === leadId);
    if (!target) return;

    const updatedLead: LeadData = {
      ...target,
      [field]: value
    };
    onUpdateLead(updatedLead);

    try {
      // CRITICAL FIX: Always save the full lead document to Firestore first.
      // If we only patch one field on a document that doesn't exist yet in
      // Firestore (because it lives in the static data fallback), Firestore
      // creates a nearly-empty document.  The real-time listener then sees
      // that ID as "already in Firestore" and drops the static copy, making
      // the lead appear to vanish.  Saving the full lead with merge:true is
      // always safe: it's idempotent for existing docs and correct for new ones.
      await saveCloudLead(updatedLead);
    } catch (err) {
      console.warn(`Error guardando lead completo en la nube para el lead ${leadId}:`, err);
    }
  }, [leads, onUpdateLead]);

  // ── Traspasar un Lead a otra Pestaña ─────────────────────────────────────────
  const handleMoveLeadToTab = useCallback(async (leadId: string, newTab: string) => {
    await handleSaveField(leadId, 'sheetTab', newTab);
  }, [handleSaveField]);

  // ── 4. Registrar Gestión Call con Fecha y Hora y sincronizar Historial en Nube ─
  const handleRegisterCallLog = useCallback(async (leadId: string, code: string, observation?: string) => {
    const target = leads.find(l => l.id === leadId);
    if (!target) return;

    if (!code) {
      await handleSaveField(leadId, 'gestCall', '');
      return;
    }

    const shortDatetime = formatShortDate();
    const opt = CALL_STATUS_OPTIONS.find(o => o.code === code);
    const label = opt?.label || code;
    const currentObs = observation !== undefined ? observation : (getLeadField(target, 'obserCalls') || '');

    const newEntry: CallLogEntry = {
      id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      code,
      label,
      datetime: shortDatetime,
      observation: currentObs
    };

    const currentLeadState: LeadData = {
      ...target,
      ...(localEdits[leadId] || {})
    };

    try {
      const updatedLead = await addCloudCallLog(currentLeadState, newEntry);
      setLocalEdits(prev => ({
        ...prev,
        [leadId]: {
          ...(prev[leadId] || {}),
          gestCall: code,
          obserCalls: currentObs,
          callHistory: updatedLead.callHistory,
          estadoCrm: updatedLead.estadoCrm || target.estadoCrm || 'nuevo'
        }
      }));
      onUpdateLead(updatedLead);
    } catch (err) {
      console.warn(`Error actualizando historial de llamada en la nube:`, err);
    }
  }, [leads, localEdits, onUpdateLead]);

  // ── 5. Eliminar Entrada Individual del Historial en la Nube ─────────────────
  const handleDeleteLog = useCallback(async (leadId: string, logId: string) => {
    const target = leads.find(l => l.id === leadId);
    if (!target) return;

    const currentLeadState: LeadData = {
      ...target,
      ...(localEdits[leadId] || {})
    };

    try {
      const updatedLead = await deleteCloudCallLog(currentLeadState, logId);
      setLocalEdits(prev => ({
        ...prev,
        [leadId]: {
          ...(prev[leadId] || {}),
          gestCall: updatedLead.gestCall,
          obserCalls: updatedLead.obserCalls,
          callHistory: updatedLead.callHistory
        }
      }));
      onUpdateLead(updatedLead);
    } catch (err) {
      console.warn('Error eliminando log de llamada en la nube:', err);
    }
  }, [leads, localEdits, onUpdateLead]);

  // ── 6. Limpiar Registros NC de un Lead en la Nube ───────────────────────────
  const handleClearNC = useCallback(async (leadId: string) => {
    const target = leads.find(l => l.id === leadId);
    if (!target) return;

    const currentLeadState: LeadData = {
      ...target,
      ...(localEdits[leadId] || {})
    };

    try {
      const updatedLead = await clearCloudNCLogs(currentLeadState);
      setLocalEdits(prev => ({
        ...prev,
        [leadId]: {
          ...(prev[leadId] || {}),
          gestCall: updatedLead.gestCall,
          obserCalls: updatedLead.obserCalls,
          callHistory: updatedLead.callHistory
        }
      }));
      onUpdateLead(updatedLead);
    } catch (err) {
      console.warn('Error limpiando registros NC en la nube:', err);
    }
  }, [leads, localEdits, onUpdateLead]);

  const handleUpdateStatus = async (leadId: string, newStatus: LeadData['estadoCrm']) => {
    await handleSaveField(leadId, 'estadoCrm', newStatus as string);
  };

  const handleDelete = async (leadId: string) => {
    if (!window.confirm('¿Seguro que deseas eliminar este prospecto permanentemente de la nube?')) return;
    try {
      await deleteCloudLead(leadId);
    } catch (e) {
      console.warn('Error al borrar en la nube:', e);
    }
    setLocalEdits(prev => {
      const next = { ...prev };
      delete next[leadId];
      return next;
    });
    onDeleteLead(leadId);
  };

  // Stable lead ordering map so leads maintain their exact position during the session
  const leadOrderMapRef = useRef<Map<string, number>>(new Map());

  // Ensure every lead has an immutable slot index assigned the very first time it is seen
  leads.forEach((l) => {
    if (!leadOrderMapRef.current.has(l.id)) {
      leadOrderMapRef.current.set(l.id, leadOrderMapRef.current.size);
    }
  });

  // Leads filtrados por Categoría (Clientes vs Reclutas) y Encargado
  const categoryLeads = React.useMemo(() => {
    return leads.filter(lead => {
      const effectiveTipo = (localEdits[lead.id]?.tipoLead ?? lead.tipoLead) as string | undefined;
      const effectiveTab = (localEdits[lead.id]?.sheetTab ?? lead.sheetTab) || '';
      const isRec =
        effectiveTipo === 'rec' ||
        (effectiveTipo !== 'cliente' &&
          effectiveTipo !== 'cli' &&
          ((effectiveTab && effectiveTab.startsWith('Rec')) || (lead.nombreMadre && lead.nombreMadre.includes('/ Rec /'))));
      if (leadCategoryView === 'reclutas') return isRec;
      return !isRec;
    });
  }, [leads, localEdits, leadCategoryView]);

  // Pestañas disponibles de Reclutas: estrictamente las 3 base + pestañas personalizadas creadas explícitamente para Reclutas
  const allRecTabs = React.useMemo(() => {
    return Array.from(new Set([...DEFAULT_REC_TABS, ...recCustomTabs]));
  }, [recCustomTabs]);

  const isJangelIdentity = (name: string) => {
    const n = name.trim().toLowerCase();
    return n === 'jangel' || n === 'jose angel';
  };
  const isRicIdentity = (name: string) => {
    const n = name.trim().toLowerCase();
    return n === 'ric' || n === 'ricfel';
  };

  // Pestañas visibles según categoría y asignado activo:
  // En vista de vendedores (Sami, Marce y cualquier otro vendedor): solo las pestañas que tienen leads asignados a ellos
  const visibleTabs = React.useMemo(() => {
    if (!currentUser || !userProfile) {
      return [];
    }

    const isUltraAdmin = Boolean(
      userProfile.role === 'ultra_admin' ||
      currentUser.email === 'mipropiadinastia@gmail.com'
    );
    const isSuperAdmin = Boolean(
      userProfile.role === 'superadmin' ||
      (currentUser.email || '').toLowerCase().includes('r.olaizola') ||
      (currentUser.email || '').toLowerCase().includes('ricfel')
    );
    const isPrivileged = isSuperAdmin || isUltraAdmin;

    const getSellerAssignedTabs = (sellerTarget: string, altDisplay?: string, ownerUid?: string) => {
      const target = sellerTarget.trim().toLowerCase();
      const alt = (altDisplay || '').trim().toLowerCase();
      const assignedTabSet = new Set(
        categoryLeads
          .filter((l) => {
            const t = getLeadSheetTab(l);
            if (!t || t === 'simul') return false;
            const rep = ((l as any).assignedRep || (l as any).salesRep || '').trim().toLowerCase();
            const createdByMatch = Boolean(ownerUid && (l as any).createdByUid === ownerUid && (rep === '' || rep === target || rep === alt));
            return (
              createdByMatch ||
              (target !== '' && (rep === target || t.toLowerCase().includes(target))) ||
              (alt !== '' && rep === alt)
            );
          })
          .map((l) => getLeadSheetTab(l))
      );
      const baseTabOrder = leadCategoryView === 'reclutas'
        ? allRecTabs
        : sheetTabs;
      const ordered = baseTabOrder.filter((tab) => tab !== 'simul' && assignedTabSet.has(tab));
      const extras = Array.from(assignedTabSet).filter((t) => !ordered.includes(t));
      return [...ordered, ...extras];
    };

    if (!isPrivileged) {
      const disp = (userProfile.displayName || '').trim().toLowerCase();
      const repName = (userProfile.assignedRepName || '').trim().toLowerCase();
      const isJangelAccount = isJangelIdentity(repName) || isJangelIdentity(disp);

      // Cualquier cuenta de vendedor (Sami, Marce, u otro asesor comercial): ve sus pestañas con leads asignados + pestañas asignadas/creadas por él
      if (!isJangelAccount) {
        const sellerTabs = getSellerAssignedTabs(repName || disp, disp, currentUser.uid);
        const ownAssigned = (userProfile.assignedTabs || []).filter((t) => t && t !== 'simul' && sheetTabs.includes(t));
        const ownCreated = sessionCreatedTabs.filter((t) => t && t !== 'simul');
        return Array.from(new Set([...sellerTabs, ...ownAssigned, ...ownCreated]));
      }

      if (leadCategoryView === 'reclutas') {
        const recLeadTabs = Array.from(
          new Set(
            categoryLeads
              .filter((l) => {
                const rep = ((l as any).assignedRep || (l as any).salesRep || '').trim().toLowerCase();
                return rep === '' || isJangelIdentity(rep) || rep === 'all';
              })
              .map(l => getLeadSheetTab(l))
              .filter(t => t && t !== 'simul')
          )
        );
        return Array.from(new Set([...DEFAULT_REC_TABS, ...recCustomTabs, ...recLeadTabs]));
      }
      const myLeadTabs = Array.from(
        new Set(
          categoryLeads
            .filter((l) => {
              const rep = ((l as any).assignedRep || (l as any).salesRep || '').trim().toLowerCase();
              return rep !== '' && isJangelIdentity(rep);
            })
            .map((l) => getLeadSheetTab(l))
            .filter((t) => t && t !== 'simul')
        )
      );
      const jangelBaseTabs = sheetTabs.filter(
        (tab) =>
          tab !== 'simul' &&
          tab !== 'Mod Avcn (R)' &&
          tab !== 'Clientes' &&
          !tab.toLowerCase().includes('ric')
      );
      const ownCreated = sessionCreatedTabs.filter((t) => t && t !== 'simul');
      return Array.from(new Set([...jangelBaseTabs, ...myLeadTabs, ...ownCreated])).filter((tab) => tab !== 'simul');
    }

    if (selectedRep && selectedRep !== 'ALL' && !isRicIdentity(selectedRep) && !isJangelIdentity(selectedRep)) {
      return getSellerAssignedTabs(selectedRep);
    }

    if (leadCategoryView === 'reclutas') {
      return allRecTabs;
    }

    return sheetTabs.filter(tab => {
      // Exclusivo de Ultra Admin (mipropiadinastia@gmail.com)
      if (tab === 'simul') {
        return isUltraAdmin;
      }
      if (selectedRep === 'Ric' || selectedRep === 'Ricfel') {
        return tab === 'Mod Avcn (R)' || tab === 'Clientes' || tab === 'Mobi' || tab.toLowerCase().includes('ric');
      }
      if (selectedRep === 'Jose Angel' || selectedRep === 'Jangel') {
        return tab !== 'Mod Avcn (R)' && tab !== 'Clientes' && !tab.toLowerCase().includes('ric');
      }
      return true; // 'ALL' (UltraAdmin y vista Consolidada)
    });
  }, [sheetTabs, recCustomTabs, allRecTabs, selectedRep, leadCategoryView, currentUser, userProfile, categoryLeads, sessionCreatedTabs]);

  // Si en vista de vendedor (Sami/Marce u otro vendedor) la pestaña activa no tiene leads asignados, mover a la primera disponible o a '__ALL__'
  useEffect(() => {
    if (!currentUser || !userProfile) return;
    const isUltraAdmin = Boolean(
      userProfile.role === 'ultra_admin' ||
      currentUser.email === 'mipropiadinastia@gmail.com'
    );
    const isSuperAdmin = Boolean(
      userProfile.role === 'superadmin' ||
      (currentUser.email || '').toLowerCase().includes('r.olaizola') ||
      (currentUser.email || '').toLowerCase().includes('ricfel')
    );
    const isPrivileged = isSuperAdmin || isUltraAdmin;
    const repName = (userProfile.assignedRepName || '').trim().toLowerCase();
    const disp = (userProfile.displayName || '').trim().toLowerCase();
    const isJangelAccount = isJangelIdentity(repName) || isJangelIdentity(disp);
    const isSellerView = isPrivileged
      ? Boolean(selectedRep && selectedRep !== 'ALL' && !isRicIdentity(selectedRep) && !isJangelIdentity(selectedRep))
      : !isJangelAccount;

    if (isSellerView && activeTab !== '__ALL__' && !visibleTabs.includes(activeTab)) {
      setActiveTab(visibleTabs.length > 0 ? visibleTabs[0] : '__ALL__');
    }
  }, [visibleTabs, activeTab, selectedRep, currentUser, userProfile]);

  // Resetear campaignPreviewFilter.sheetTab a 'all' si deja de estar en visibleTabs al cambiar de usuario o selectedRep
  useEffect(() => {
    if (
      campaignPreviewFilter.sheetTab !== 'all' &&
      !visibleTabs.includes(campaignPreviewFilter.sheetTab)
    ) {
      setCampaignPreviewFilter((prev) =>
        prev.sheetTab === 'all' ? prev : { ...prev, sheetTab: 'all' }
      );
    }
  }, [visibleTabs, campaignPreviewFilter.sheetTab, selectedRep, currentUser, userProfile]);

  // Leads filtrados por Asignado seleccionado (aislamiento estricto por vendedor; superadmin/ultraadmin ven todo en ALL)
  const repLeads = React.useMemo(() => {
    if (!currentUser || !userProfile) {
      return [];
    }
    const isUltraAdmin = Boolean(
      userProfile.role === 'ultra_admin' ||
      currentUser.email === 'mipropiadinastia@gmail.com'
    );
    const isSuperAdmin = Boolean(
      userProfile.role === 'superadmin' ||
      (currentUser.email || '').toLowerCase().includes('r.olaizola') ||
      (currentUser.email || '').toLowerCase().includes('ricfel')
    );
    const isPrivileged = isSuperAdmin || isUltraAdmin;

    let baseList: LeadData[] = [];
    if (!isPrivileged) {
      const disp = (userProfile.displayName || '').trim().toLowerCase();
      const repName = (userProfile.assignedRepName || '').trim().toLowerCase();
      const isJangelAccount = isJangelIdentity(repName) || isJangelIdentity(disp);
      const sellerTarget = repName || disp;
      baseList = categoryLeads.filter(lead => {
        const tab = getLeadSheetTab(lead);
        if (tab === 'simul') return false; // Bloqueado fuera de UltraAdmin
        const rep = ((lead as any).assignedRep || (lead as any).salesRep || '').trim().toLowerCase();
        if (!isJangelAccount) {
          const createdByMatch = Boolean((lead as any).createdByUid === currentUser.uid && (rep === '' || rep === sellerTarget || rep === disp));
          return (
            createdByMatch ||
            (sellerTarget !== '' && (rep === sellerTarget || tab.toLowerCase().includes(sellerTarget))) ||
            (disp !== '' && rep === disp)
          );
        }
        // Para Jangel: excluir leads asignados explícitamente a otro vendedor
        if (rep !== '' && !isJangelIdentity(rep) && rep !== 'all') {
          return false;
        }
        return visibleTabs.includes(tab) || (rep !== '' && isJangelIdentity(rep));
      });
    } else {
      baseList = categoryLeads.filter(lead => {
        const tab = getLeadSheetTab(lead);
        if (tab === 'simul') {
          return isUltraAdmin; // Solo visible para UltraAdmin mipropiadinastia@gmail.com
        }
        const rep = ((lead as any).assignedRep || (lead as any).salesRep || '').trim().toLowerCase();
        if (selectedRep === 'Ric' || selectedRep === 'Ricfel') {
          if (rep !== '' && !isRicIdentity(rep) && rep !== 'all') return false;
          return visibleTabs.includes(tab) || isRicIdentity(rep);
        }
        if (selectedRep === 'Jose Angel' || selectedRep === 'Jangel') {
          if (rep !== '' && !isJangelIdentity(rep) && rep !== 'all') return false;
          return visibleTabs.includes(tab) || isJangelIdentity(rep);
        }
        if (selectedRep && selectedRep !== 'ALL') {
          const target = selectedRep.toLowerCase();
          return rep === target || tab.toLowerCase().includes(target);
        }
        return true; // 'ALL': Super Admin y Ultra Admin ven todos los leads de todos los vendedores
      });
    }

    // Ordenar de forma fija y determinista para que jamás salte o cambie de posición un lead
    return [...baseList].sort((a, b) => {
      const idxA = leadOrderMapRef.current.get(a.id) ?? 999999;
      const idxB = leadOrderMapRef.current.get(b.id) ?? 999999;
      return idxA - idxB;
    });
  }, [categoryLeads, selectedRep, visibleTabs, currentUser, userProfile]);

  const getLeadDateKey = (lead: LeadData): string => {
    const ts: any = lead.timestamp;
    if (!ts) return '';
    let dateObj: Date | null = null;
    if (typeof (ts as any).toDate === 'function') {
      dateObj = (ts as any).toDate();
    } else if (ts instanceof Date) {
      dateObj = ts;
    } else if (typeof ts === 'string' || typeof ts === 'number') {
      const parsed = new Date(ts);
      if (!isNaN(parsed.getTime())) dateObj = parsed;
    }
    if (!dateObj || isNaN(dateObj.getTime())) return '';
    const d = String(dateObj.getDate()).padStart(2, '0');
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const y = dateObj.getFullYear();
    return `${d}/${m}/${y}`;
  };

  const uniqueFechas = React.useMemo(() => {
    const vals = new Set<string>();
    let hasBlank = false;
    const baseLeads = activeTab === '__ALL__' ? repLeads : repLeads.filter(l => getLeadSheetTab(l) === activeTab);
    baseLeads.forEach(l => {
      const key = getLeadDateKey(l);
      if (key) vals.add(key);
      else hasBlank = true;
    });
    // Ordenar más reciente primero (DD/MM/YYYY)
    const sorted = Array.from(vals).sort((a, b) => {
      const [da, ma, ya] = a.split('/').map(Number);
      const [db, mb, yb] = b.split('/').map(Number);
      return new Date(yb, mb - 1, db).getTime() - new Date(ya, ma - 1, da).getTime();
    });
    return hasBlank ? [...sorted, '__BLANK__'] : sorted;
  }, [repLeads, activeTab]);

  // Valores únicos para filtros de columna (calculados sobre los leads de la pestaña activa o todos)
  const uniqueDistritos = React.useMemo(() => {
    const vals = new Set<string>();
    let hasBlank = false;
    const baseLeads = activeTab === '__ALL__' ? repLeads : repLeads.filter(l => getLeadSheetTab(l) === activeTab);
    baseLeads.forEach(l => {
      const raw = (getLeadField(l, 'distrito') || '').trim();
      const norm = normalizeTitleCase(raw);
      if (norm) vals.add(norm);
      else hasBlank = true;
    });
    const sorted = Array.from(vals).sort((a, b) => a.localeCompare(b));
    return hasBlank ? [...sorted, '__BLANK__'] : sorted;
  }, [repLeads, localEdits, activeTab]);

  const uniqueGestCalls = React.useMemo(() => {
    const vals = new Set<string>();
    let hasBlank = false;
    const baseLeads = activeTab === '__ALL__' ? repLeads : repLeads.filter(l => getLeadSheetTab(l) === activeTab);
    baseLeads.forEach(l => {
      const v = (getLeadField(l, 'gestCall') || '').trim();
      if (v) vals.add(v);
      else hasBlank = true;
    });
    const sorted = Array.from(vals).sort();
    return hasBlank ? [...sorted, '__BLANK__'] : sorted;
  }, [leads, localEdits, activeTab]);

  const uniqueEstadosCrm = React.useMemo(() => {
    const vals = new Set<string>();
    const baseLeads = activeTab === '__ALL__' ? leads : leads.filter(l => getLeadSheetTab(l) === activeTab);
    baseLeads.forEach(l => {
      const v = (getLeadField(l, 'estadoCrm') || 'nuevo').trim();
      vals.add(v);
    });
    return Array.from(vals).sort();
  }, [leads, localEdits, activeTab]);

  // Redirección de seguridad: si activeTab es 'simul' y no es UltraAdmin, volver a Prospecc
  useEffect(() => {
    const isUltraAdmin = Boolean(
      userProfile?.role === 'ultra_admin' ||
      currentUser?.email === 'mipropiadinastia@gmail.com'
    );
    if (activeTab === 'simul' && !isUltraAdmin) {
      setActiveTab('Prospecc');
    }
  }, [activeTab, userProfile, currentUser]);

  // ── Inteligencia y Filtrado Bidireccional Spread ↔ Campañas (siempre sobre repLeads / visibleTabs) ──
  const leadCampaignMetaMap = React.useMemo(() => {
    interface LeadCampaignMeta {
      latestCampaignId?: string;
      latestCampaignName?: string;
      latestCampaignStatus: CampaignStatus | 'none';
      latestCampaignAt: number;
      statuses: Set<CampaignStatus>;
      replyStatus: 'replied' | 'not_replied' | 'none';
    }

    const statsByCamp = new Map<string, { total: number; pending: number; dispatched: number; replied: number; cancelled: number }>();
    liveOutbox.forEach((item) => {
      if (!item.campaignId) return;
      const cur = statsByCamp.get(item.campaignId) || { total: 0, pending: 0, dispatched: 0, replied: 0, cancelled: 0 };
      cur.total += 1;
      if (item.status === 'pending') cur.pending += 1;
      else if (item.status === 'dispatched') cur.dispatched += 1;
      else if (item.status === 'replied') cur.replied += 1;
      else if (item.status === 'cancelled') cur.cancelled += 1;
      statsByCamp.set(item.campaignId, cur);
    });

    const effectiveStatusByCamp = new Map<string, CampaignStatus>();
    liveCampaigns.forEach((cmp) => {
      const st = statsByCamp.get(cmp.id);
      const sentCount = (st?.dispatched || 0) + (st?.replied || 0);
      const eff: CampaignStatus =
        cmp.status === 'completed' || (st && st.total > 0 && st.pending === 0 && sentCount > 0)
          ? 'completed'
          : cmp.status === 'cancelled' || (st && st.total > 0 && st.pending === 0 && st.cancelled === st.total)
          ? 'cancelled'
          : cmp.status;
      effectiveStatusByCamp.set(cmp.id, eff);
    });

    const outboxByLeadId = new Map<string, WhatsAppOutboxItem[]>();
    const outboxByPhone = new Map<string, WhatsAppOutboxItem[]>();
    liveOutbox.forEach((item) => {
      if (item.leadId) {
        const arr = outboxByLeadId.get(item.leadId) || [];
        arr.push(item);
        outboxByLeadId.set(item.leadId, arr);
      }
      const normP = normalizePeruPhone(item.normalizedPhone || item.phone).normalized;
      if (normP) {
        const arr = outboxByPhone.get(normP) || [];
        arr.push(item);
        outboxByPhone.set(normP, arr);
      }
    });

    const campsByLeadId = new Map<string, WhatsAppCampaign[]>();
    liveCampaigns.forEach((cmp) => {
      (cmp.selectedLeadIds || []).forEach((lid) => {
        if (!lid) return;
        const arr = campsByLeadId.get(lid) || [];
        arr.push(cmp);
        campsByLeadId.set(lid, arr);
      });
    });

    const metaMap = new Map<string, LeadCampaignMeta>();
    repLeads.forEach((lead) => {
      if (!lead || !lead.id) return;
      const normPhone = normalizePeruPhone(getLeadField(lead, 'celular')).normalized;
      const itemsFromId = outboxByLeadId.get(lead.id) || [];
      const itemsFromPhone = normPhone ? outboxByPhone.get(normPhone) || [] : [];
      const mergedItemsMap = new Map<string, WhatsAppOutboxItem>();
      itemsFromId.forEach((i) => mergedItemsMap.set(i.id, i));
      itemsFromPhone.forEach((i) => mergedItemsMap.set(i.id, i));
      const matchedItems = Array.from(mergedItemsMap.values());

      const matchedCampsMap = new Map<string, WhatsAppCampaign>();
      (campsByLeadId.get(lead.id) || []).forEach((c) => matchedCampsMap.set(c.id, c));
      matchedItems.forEach((item) => {
        const found = liveCampaigns.find((c) => c.id === item.campaignId);
        if (found) matchedCampsMap.set(found.id, found);
      });
      const matchedCamps = Array.from(matchedCampsMap.values());

      const statuses = new Set<CampaignStatus>();
      let latestCampaignId = (getLeadField(lead, 'lastCampaignId' as any) as string) || undefined;
      let latestCampaignName = (getLeadField(lead, 'lastCampaignName' as any) as string) || undefined;
      let latestCampaignStatus: CampaignStatus | 'none' =
        ((getLeadField(lead, 'lastCampaignStatus' as any) as CampaignStatus | '') || 'none');
      let latestCampaignAt = Number(getLeadField(lead, 'lastCampaignAt' as any) || 0);

      if (latestCampaignStatus !== 'none') {
        statuses.add(latestCampaignStatus);
      }

      matchedCamps.forEach((cmp) => {
        const eff = effectiveStatusByCamp.get(cmp.id) || cmp.status;
        statuses.add(eff);
        const ts = cmp.completedAt || cmp.createdAt || cmp.scheduledStartAt || 0;
        if (ts >= latestCampaignAt) {
          latestCampaignAt = ts;
          latestCampaignId = cmp.id;
          latestCampaignName = cmp.name;
          latestCampaignStatus = eff;
        }
      });

      let replyStatus: 'replied' | 'not_replied' | 'none' = 'none';
      const leadWaReply = (getLeadField(lead, 'whatsappReplyStatus' as any) as string) || '';
      if (leadWaReply === 'replied' || matchedItems.some((i) => i.status === 'replied')) {
        replyStatus = 'replied';
      } else if (
        leadWaReply === 'not_replied' ||
        matchedItems.some((i) => i.status === 'dispatched' || i.status === 'pending') ||
        matchedCamps.length > 0
      ) {
        replyStatus = 'not_replied';
      }

      metaMap.set(lead.id, {
        latestCampaignId,
        latestCampaignName,
        latestCampaignStatus,
        latestCampaignAt,
        statuses,
        replyStatus
      });
    });

    return metaMap;
  }, [repLeads, localEdits, liveCampaigns, liveOutbox]);

  const excludedCampaignMatchSets = React.useMemo(() => {
    const idSet = new Set<string>();
    const phoneSet = new Set<string>();
    excludedCampaignEntries.forEach((entry) => {
      (entry.leadIds || []).forEach((id) => {
        if (id) idSet.add(id);
      });
      (entry.phones || []).forEach((p) => {
        if (p) phoneSet.add(p);
      });
    });
    return { idSet, phoneSet };
  }, [excludedCampaignEntries]);

  const isLeadExcludedByCampaign = (lead: LeadData): boolean => {
    if (excludedCampaignEntries.length === 0) return false;
    if (excludedCampaignMatchSets.idSet.has(lead.id)) return true;
    if (excludedCampaignMatchSets.phoneSet.size > 0) {
      const normPhone = normalizePeruPhone(getLeadField(lead, 'celular')).normalized;
      if (normPhone && excludedCampaignMatchSets.phoneSet.has(normPhone)) return true;
    }
    return false;
  };

  const handleToggleExcludeCampaign = (entry: ExcludedCampaignFilterEntry) => {
    const alreadyExcluded = excludedCampaignEntries.some((c) => c.campaignId === entry.campaignId);
    if (alreadyExcluded) {
      setExcludedCampaignEntries((prev) => prev.filter((c) => c.campaignId !== entry.campaignId));
      return;
    }
    setExcludedCampaignEntries((prev) =>
      prev.some((c) => c.campaignId === entry.campaignId) ? prev : [...prev, entry]
    );
    // Desmarcar leads excluidos para evitar cruces ocultos
    const entryIds = new Set(entry.leadIds || []);
    const entryPhones = new Set(entry.phones || []);
    if (entryIds.size > 0 || entryPhones.size > 0) {
      setSelectedLeadIds((prev) =>
        prev.filter((id) => {
          if (entryIds.has(id)) return false;
          const found = repLeads.find((l) => l.id === id);
          if (!found) return true;
          const norm = normalizePeruPhone(getLeadField(found, 'celular')).normalized;
          return !(norm && entryPhones.has(norm));
        })
      );
    }
  };

  const handleRemoveExcludedCampaign = (campaignId: string) => {
    setExcludedCampaignEntries((prev) => prev.filter((c) => c.campaignId !== campaignId));
  };

  const handleClearExcludedCampaigns = () => {
    setExcludedCampaignEntries([]);
    setIsCmpFilterPopoverOpen(false);
  };

  const excludedHiddenInActiveTabCount = React.useMemo(() => {
    if (excludedCampaignEntries.length === 0) return 0;
    return repLeads.filter((lead) => {
      if (!lead || !lead.id) return false;
      const leadTab = getLeadSheetTab(lead);
      if (activeTab !== '__ALL__' && leadTab !== activeTab) return false;
      return isLeadExcludedByCampaign(lead);
    }).length;
  }, [repLeads, localEdits, activeTab, excludedCampaignEntries, excludedCampaignMatchSets]);

  const hasCmpFilterActive =
    excludedCampaignEntries.length > 0 || campaignPreviewFilter.applyToSpread;

  const getLeadTimestampMs = (lead: LeadData): number => {
    const meta = leadCampaignMetaMap.get(lead.id);
    if (campaignPreviewFilter.applyToSpread && meta?.latestCampaignAt) {
      return meta.latestCampaignAt;
    }
    const fieldVal: any = getLeadField(lead, 'timestamp') || lead.timestamp;
    if (!fieldVal) return 0;
    if (typeof fieldVal.toDate === 'function') {
      const d = fieldVal.toDate();
      return isNaN(d.getTime()) ? 0 : d.getTime();
    }
    if (fieldVal instanceof Date) return isNaN(fieldVal.getTime()) ? 0 : fieldVal.getTime();
    const parsed = new Date(fieldVal);
    return isNaN(parsed.getTime()) ? 0 : parsed.getTime();
  };

  // Filtrado de leads por pestaña activa + Campañas (CMP) + búsqueda + filtros de columna (SIEMPRE sobre repLeads)
  const filteredLeads = (() => {
    const matched = repLeads.filter(lead => {
      const leadTab = getLeadSheetTab(lead);
      const cmpMeta = leadCampaignMetaMap.get(lead.id);

      // La pestaña 'simul' es exclusiva de Ultra Admin (mipropiadinastia@gmail.com)
      const isUltraAdmin = Boolean(
        userProfile?.role === 'ultra_admin' ||
        currentUser?.email === 'mipropiadinastia@gmail.com'
      );
      if (leadTab === 'simul' && !isUltraAdmin) {
        return false;
      }

      // Filtrar por pestaña activa (o pestaña sincronizada desde Cola si aplica al Spread y está en visibleTabs)
      if (
        campaignPreviewFilter.applyToSpread &&
        campaignPreviewFilter.sheetTab !== 'all' &&
        visibleTabs.includes(campaignPreviewFilter.sheetTab)
      ) {
        if (leadTab !== campaignPreviewFilter.sheetTab) {
          return false;
        }
      } else if (activeTab !== '__ALL__' && leadTab !== activeTab) {
        return false;
      }

      // Filtro de exclusión de campañas desde Cola (sobre repLeads)
      if (isLeadExcludedByCampaign(lead)) {
        return false;
      }

      // Filtros sincronizados desde la previsualización de Cola (cuando applyToSpread es true)
      if (campaignPreviewFilter.applyToSpread) {
        if (campaignPreviewFilter.status !== 'all') {
          const matchesStatus =
            cmpMeta?.latestCampaignStatus === campaignPreviewFilter.status ||
            Boolean(cmpMeta?.statuses.has(campaignPreviewFilter.status));
          if (!matchesStatus) return false;
        }
        if (campaignPreviewFilter.replyStatus === 'replied') {
          if (cmpMeta?.replyStatus !== 'replied') return false;
        } else if (campaignPreviewFilter.replyStatus === 'not_replied') {
          if (cmpMeta?.replyStatus !== 'not_replied') return false;
        }
      }

      // Filtro rápido: Solo No Agendados en Google Contacts
      if (onlyUnsavedContacts) {
        const phoneNorm = normalizePhone(getLeadField(lead, 'celular'));
        const isSaved = phoneNorm ? contactsMap.has(phoneNorm) : false;
        if (isSaved) {
          return false;
        }
      }

      // Filtros por columna individuales
      if (columnFilters['distrito']) {
        const rawDist = (getLeadField(lead, 'distrito') || '').trim();
        const normDist = normalizeTitleCase(rawDist);
        const matchKey = normDist === '' ? '__BLANK__' : normDist;
        if (!columnFilters['distrito'].includes(matchKey)) {
          return false;
        }
      }

      if (columnFilters['gestCall']) {
        const gestVal = (getLeadField(lead, 'gestCall') || '').trim();
        const matchKey = gestVal === '' ? '__BLANK__' : gestVal;
        if (!columnFilters['gestCall'].includes(matchKey)) {
          return false;
        }
      }

      if (columnFilters['estadoCrm']) {
        const estVal = (getLeadField(lead, 'estadoCrm') || 'nuevo').trim();
        if (!columnFilters['estadoCrm'].includes(estVal)) {
          return false;
        }
      }

      if (columnFilters['timestamp']) {
        const dateKey = getLeadDateKey(lead);
        const matchKey = dateKey === '' ? '__BLANK__' : dateKey;
        if (!columnFilters['timestamp'].includes(matchKey)) {
          return false;
        }
      }

      const term = searchTerm.toLowerCase();
      if (!term) return true;

      const nombre = (getLeadField(lead, 'nombreMadre') || '').toLowerCase();
      const apellido = (getLeadField(lead, 'apellido') || '').toLowerCase();
      const celular = (getLeadField(lead, 'celular') || '');
      const distrito = (getLeadField(lead, 'distrito') || '').toLowerCase();
      const obs = (getLeadField(lead, 'observaciones') || '').toLowerCase();
      const gest = (getLeadField(lead, 'gestCall') || '').toLowerCase();
      const obsCall = (getLeadField(lead, 'obserCalls') || '').toLowerCase();
      const numCliente = (getLeadField(lead, 'numeroCliente') || '').toLowerCase();

      return (
        nombre.includes(term) ||
        apellido.includes(term) ||
        celular.includes(term) ||
        distrito.includes(term) ||
        obs.includes(term) ||
        gest.includes(term) ||
        obsCall.includes(term) ||
        numCliente.includes(term)
      );
    });

    if (campaignPreviewFilter.applyToSpread) {
      return [...matched].sort((a, b) => {
        const ta = getLeadTimestampMs(a);
        const tb = getLeadTimestampMs(b);
        return campaignPreviewFilter.dateSort === 'asc' ? ta - tb : tb - ta;
      });
    }

    return matched;
  })();

  // Conteo de leads por pestaña
  const getTabCount = (tabName: string): number => {
    return repLeads.filter(l => getLeadSheetTab(l) === tabName).length;
  };

  const exportCSV = () => {
    if (filteredLeads.length === 0) return;
    let csvContent = 'data:text/csv;charset=utf-8,\uFEFF';
    csvContent += 'ID,Pestana,Nombre Madre,Celular,Gestion Call,Observaciones Calls,Distrito,Observaciones del Lead,Estado CRM,Fecha,Edad Hijos,Nivel Preocupacion,Conocimiento Dano,Pregunta Condicional,Respuesta Condicional,Interes Solucion\n';

    filteredLeads.forEach(l => {
      const row = [
        `"${l.id}"`,
        `"${getLeadSheetTab(l)}"`,
        `"${(getLeadField(l, 'nombreMadre') || '').replace(/"/g, '""')}"`,
        `"${getLeadField(l, 'celular') || ''}"`,
        `"${(getLeadField(l, 'gestCall') || '').replace(/"/g, '""')}"`,
        `"${(getLeadField(l, 'obserCalls') || '').replace(/"/g, '""')}"`,
        `"${(getLeadField(l, 'distrito') || '').replace(/"/g, '""')}"`,
        `"${(getLeadField(l, 'observaciones') || '').replace(/"/g, '""')}"`,
        `"${getLeadField(l, 'estadoCrm') || 'nuevo'}"`,
        `"${l.timestamp || ''}"`,
        `"${l.edadHijos || ''}"`,
        `"${l.nivelPreocupacion || ''}"`,
        `"${(l.conocimientoDano || '').replace(/"/g, '""')}"`,
        `"${(l.preguntaCondicional || '').replace(/"/g, '""')}"`,
        `"${(l.respuestaCondicional || '').replace(/"/g, '""')}"`,
        `"${l.interesSolucion || ''}"`
      ].join(',');
      csvContent += row + '\n';
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    const tabSuffix = activeTab === '__ALL__' ? 'Todas_Pestanas' : activeTab.replace(/[^a-zA-Z0-9]/g, '_');
    link.setAttribute('download', `Leads_${tabSuffix}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const crmStages: { key: LeadData['estadoCrm']; label: string; count: number; color: string }[] = [
    { key: 'nuevo', label: 'Nuevos Leads', count: filteredLeads.filter(l => (getLeadField(l, 'estadoCrm') || 'nuevo') === 'nuevo').length, color: '#4A90E2' },
    { key: 'contactado', label: 'Contactados', count: filteredLeads.filter(l => getLeadField(l, 'estadoCrm') === 'contactado').length, color: '#F59E0B' },
    { key: 'demo_agendada', label: 'Demo Agendada', count: filteredLeads.filter(l => getLeadField(l, 'estadoCrm') === 'demo_agendada').length, color: '#8B5CF6' },
    { key: 'ganado', label: 'Ventas Cerradas', count: filteredLeads.filter(l => getLeadField(l, 'estadoCrm') === 'ganado').length, color: '#10B981' },
    { key: 'descartado', label: 'Descartados', count: filteredLeads.filter(l => getLeadField(l, 'estadoCrm') === 'descartado').length, color: '#EF4444' }
  ];

  const hiddenCount = DEFAULT_COLUMN_KEYS.length - orderedVisibleColumns.length;
  const collapsedCount = hiddenCount;
  const isAuthGateActive = !currentUser || !userProfile || Boolean(userProfile.needsUsername);

  return (
    <>
      <LoginGatekeeperModal
        isOpen={isAuthGateActive}
        isAuthLoading={isAuthLoading}
        onLoginWithGoogle={handleGoogleLogin}
        isDark={isDark}
      />

      <div
        className="admin-panel-container"
        style={{
          position: 'fixed',
          inset: 0,
          width: '100vw',
          height: '100dvh',
          minHeight: '-webkit-fill-available',
          background: isDark ? '#0B0F19' : '#F1F5F9',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box',
          transition: 'background-color 0.3s cubic-bezier(0.4, 0, 0.2, 1), color 0.3s ease, filter 0.3s ease',
          filter: isAuthGateActive ? 'blur(12px)' : 'none',
          pointerEvents: isAuthGateActive ? 'none' : 'auto',
          userSelect: isAuthGateActive ? 'none' : 'auto',
          opacity: isAuthGateActive ? 0.35 : 1
        }}
      >
      {/* ── Top Fixed Header & Toolbar ────────────────────────────────────── */}
      <div style={{ padding: 'max(8px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 0 max(12px, env(safe-area-inset-left))', flexShrink: 0 }}>
        {/* ── Header Row: Usuario + Vistas SuperAdmin (botones ovalados) ──── */}
        <div className="admin-top-bar">
          <div style={{ display: 'flex', alignItems: 'center', marginRight: '2px', flexShrink: 0 }} title={isDark ? 'Vitality Reclutas' : 'Vitality Prospecc'}>
            <img
              src={isDark ? '/vitality_symbol_dark.png' : '/vitality_symbol.png'}
              alt="Vitality"
              style={{ width: '30px', height: '30px', objectFit: 'contain' }}
            />
          </div>

          {/* Perfil Autenticado con Google o Botón de Ingreso */}
          {currentUser ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setIsWaAccountModalOpen(true)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '2px 8px 2px 3px',
                  borderRadius: '20px',
                  background: isDark ? '#1E293B' : '#FFFFFF',
                  border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                  flexShrink: 0,
                  cursor: 'pointer'
                }}
                title={`Conectado: ${currentUser.email} | WhatsApp vinculado: ${effectiveWhatsAppDisplay || 'Sin configurar'} (clic para editar)`}
              >
                {currentUser.photoURL ? (
                  <img
                    src={currentUser.photoURL}
                    alt={currentUser.displayName || ''}
                    style={{ width: '22px', height: '22px', borderRadius: '50%', objectFit: 'cover' }}
                  />
                ) : (
                  <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: '#004D99', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.65rem', fontWeight: 700 }}>
                    {(currentUser.displayName || currentUser.email || 'U')[0].toUpperCase()}
                  </div>
                )}
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: isDark ? '#F8FAFC' : '#1E293B', whiteSpace: 'nowrap' }}>
                  {currentUser.displayName ? currentUser.displayName.split(' ')[0] : 'Usuario'}
                </span>
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    background: !effectiveWhatsAppNumber
                      ? '#F59E0B'
                      : waLiveTopbar.extInstalled && waLiveTopbar.waConnected
                      ? '#10B981'
                      : '#94A3B8',
                    boxShadow: waLiveTopbar.extInstalled && waLiveTopbar.waConnected ? '0 0 6px #10B981' : 'none',
                    flexShrink: 0
                  }}
                />
                <span style={{ fontSize: '0.66rem', fontWeight: 700, color: effectiveWhatsAppDisplay ? '#059669' : '#D97706', paddingRight: '2px', whiteSpace: 'nowrap' }}>
                  {effectiveWhatsAppDisplay ? effectiveWhatsAppDisplay.replace('+51 ', '') : 'Vincular WS'}
                </span>
              </button>

              {/* Sincronizador de Agenda Google Contacts */}
              <button
                type="button"
                onClick={() => handleSyncContacts()}
                disabled={isSyncingContacts}
                style={{
                  border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                  background: isDark ? '#1E293B' : '#FFFFFF',
                  color: isDark ? '#60A5FA' : '#004D99',
                  borderRadius: '50%',
                  width: '28px',
                  height: '28px',
                  padding: 0,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                  transition: 'all 0.2s ease',
                  flexShrink: 0
                }}
                title="Sincronizar contactos"
                aria-label="Sincronizar contactos"
              >
                <span style={{ display: 'inline-flex', animation: isSyncingContacts ? 'spin 1s linear infinite' : 'none' }}>
                  <Icons.Refresh />
                </span>
              </button>

              {/* Salir */}
              <button
                type="button"
                onClick={handleLogout}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: isDark ? '#94A3B8' : '#64748B',
                  fontSize: '0.72rem',
                  cursor: 'pointer',
                  padding: '2px 4px',
                  flexShrink: 0,
                  whiteSpace: 'nowrap'
                }}
                title="Cerrar sesión"
              >
                Salir
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => handleGoogleLogin()}
              disabled={isAuthLoading}
              style={{
                background: isDark ? '#1E293B' : '#FFFFFF',
                color: isDark ? '#F8FAFC' : '#1E293B',
                border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
                borderRadius: '20px',
                padding: '3px 12px',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                transition: 'all 0.2s ease',
                flexShrink: 0
              }}
              title="Iniciar sesión para acceder al CRM de Vitality"
            >
              <Icons.Google />
              <span>{isAuthLoading ? 'Conectando...' : 'Iniciar Sesión'}</span>
            </button>
          )}

          {/* Selector de Vista de Asesor / Consolidado (UltraAdmin y SuperAdmin / Ricfel) — Botones ovalados al lado del usuario */}
          {Boolean(currentUser && isPrivilegedAdmin) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0, overflowX: 'auto', maxWidth: '100%' }}>
              {[
                { key: 'ALL', label: 'Todos', activeBg: isDark ? '#3B82F6' : '#004D99', activeBorder: '#60A5FA', isActive: selectedRep === 'ALL' },
                ...availableReps.map((repName) => {
                  const isJangel = isJangelIdentity(repName);
                  const isRic = isRicIdentity(repName);
                  const lower = repName.toLowerCase();
                  let activeBg = '#0F766E';
                  let activeBorder = '#2DD4BF';
                  if (isJangel) {
                    activeBg = isDark ? '#3B82F6' : '#004D99';
                    activeBorder = '#60A5FA';
                  } else if (isRic) {
                    activeBg = isDark ? '#F59E0B' : '#D97706';
                    activeBorder = '#FBBF24';
                  } else if (lower === 'sami') {
                    activeBg = '#6D28D9';
                    activeBorder = '#A78BFA';
                  } else if (lower === 'marce') {
                    activeBg = '#BE185D';
                    activeBorder = '#F472B6';
                  }
                  const isActive = isJangel
                    ? (selectedRep === 'Jangel' || selectedRep === 'Jose Angel')
                    : isRic
                    ? (selectedRep === 'Ric' || selectedRep === 'Ricfel')
                    : selectedRep.toLowerCase() === lower;
                  return {
                    key: repName,
                    label: repName,
                    activeBg,
                    activeBorder,
                    isActive
                  };
                })
              ].map((rep) => (
                <button
                  key={rep.key}
                  type="button"
                  onClick={() => {
                    setSelectedRep(rep.key as AdminRep);
                    try { localStorage.setItem(LS_ACTIVE_ADMIN_REP, rep.key); } catch {}
                  }}
                  style={{
                    background: rep.isActive ? rep.activeBg : (isDark ? '#1E293B' : '#FFFFFF'),
                    color: rep.isActive ? '#FFFFFF' : (isDark ? '#CBD5E1' : '#334155'),
                    border: rep.isActive
                      ? `1px solid ${rep.activeBorder}`
                      : (isDark ? '1px solid #334155' : '1px solid #CBD5E1'),
                    borderRadius: '20px',
                    padding: '4px 10px',
                    fontSize: '0.72rem',
                    fontWeight: rep.isActive ? 700 : 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                    transition: 'all 0.15s ease'
                  }}
                >
                  {rep.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Toolbar Grid 2x2: Izquierda (Vistas + Buscador) | Derecha (Bloque 3x2) ── */}
        <div className="admin-toolbar-grid">
          {/* Fila 1, Izquierda: Vistas + Expandir + Instalar PWA */}
          <div className="touch-scroll-x" style={{ display: 'flex', gap: '6px', alignItems: 'center', minWidth: 0 }}>
            <div style={{ display: 'flex', background: isDark ? '#1E293B' : '#E2E8F0', padding: '2px', borderRadius: '8px', gap: '2px', border: isDark ? '1px solid #334155' : 'none', transition: 'all 0.25s ease', flexShrink: 0 }}>
              {isPortalAuthorized && (
                <button
                  type="button"
                  onClick={() => setIsPortalOpen(true)}
                  style={{
                    border: isDark ? '1px solid rgba(124, 58, 237, 0.4)' : '1px solid #C4B5FD',
                    padding: '5px 8px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: '0.78rem',
                    background: isDark ? 'rgba(124, 58, 237, 0.22)' : '#EDE9FE',
                    color: isDark ? '#C4B5FD' : '#7C3AED',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    boxShadow: '0 1px 2px rgba(124, 58, 237, 0.15)',
                    transition: 'all 0.15s ease'
                  }}
                  title="Portal administrativo"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
                  </svg>
                  <span className="hidden sm:inline">Portal</span>
                </button>
              )}
              <button
                onClick={() => setViewMode('spreadsheet')}
                style={{
                  border: 'none',
                  padding: '5px 8px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.78rem',
                  background: viewMode === 'spreadsheet' ? (isDark ? '#0F172A' : '#FFFFFF') : 'transparent',
                  color: viewMode === 'spreadsheet' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B'),
                  boxShadow: viewMode === 'spreadsheet' ? (isDark ? '0 1px 3px rgba(0,0,0,0.4)' : '0 1px 3px rgba(0,0,0,0.1)') : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  transition: 'all 0.15s ease'
                }}
                title="Hoja de cálculo"
              >
                <Icons.Table />
                <span className="hidden sm:inline">Spread</span>
              </button>
              <button
                onClick={() => setViewMode('crm')}
                style={{
                  border: 'none',
                  padding: '5px 8px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.78rem',
                  background: viewMode === 'crm' ? (isDark ? '#0F172A' : '#FFFFFF') : 'transparent',
                  color: viewMode === 'crm' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B'),
                  boxShadow: viewMode === 'crm' ? (isDark ? '0 1px 3px rgba(0,0,0,0.4)' : '0 1px 3px rgba(0,0,0,0.1)') : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  transition: 'all 0.15s ease'
                }}
                title="Vista Kanban"
              >
                <Icons.Kanban />
                <span className="hidden sm:inline">Kanban</span>
              </button>
              <button
                onClick={() => setViewMode('campaigns')}
                style={{
                  border: 'none',
                  padding: '5px 8px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  background: viewMode === 'campaigns' ? '#10B981' : 'transparent',
                  color: viewMode === 'campaigns' ? '#FFFFFF' : '#059669',
                  boxShadow: viewMode === 'campaigns' ? '0 1px 3px rgba(16,185,129,0.28)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
                title="Campañas WhatsApp"
              >
                <Icons.MessageCircle />
                <span className="hidden sm:inline">Campañas</span>
                {selectedLeadIds.length > 0 && (
                  <span
                    style={{
                      background: viewMode === 'campaigns' ? '#FFFFFF' : '#10B981',
                      color: viewMode === 'campaigns' ? '#059669' : '#FFFFFF',
                      borderRadius: '10px',
                      padding: '0 6px',
                      fontSize: '0.68rem',
                      fontWeight: 800
                    }}
                  >
                    {selectedLeadIds.length}
                  </span>
                )}
              </button>
              <button
                onClick={() => setViewMode('contacts')}
                style={{
                  border: 'none',
                  padding: '5px 8px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  background: viewMode === 'contacts' ? '#2563EB' : 'transparent',
                  color: viewMode === 'contacts' ? '#FFFFFF' : (isDark ? '#60A5FA' : '#1D4ED8'),
                  boxShadow: viewMode === 'contacts' ? '0 1px 3px rgba(37,99,235,0.28)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  transition: 'all 0.15s ease'
                }}
                title="Guardar contactos en Google Contacts o iOS vCard (.vcf)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M19 8v6" />
                  <path d="M22 11h-6" />
                </svg>
                <span className="hidden sm:inline">Contactos</span>
              </button>
              <button
                onClick={() => setViewMode('calendar')}
                style={{
                  border: 'none',
                  padding: '5px 8px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.78rem',
                  background: viewMode === 'calendar' ? (isDark ? '#0F172A' : '#FFFFFF') : 'transparent',
                  color: viewMode === 'calendar' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B'),
                  boxShadow: viewMode === 'calendar' ? (isDark ? '0 1px 3px rgba(0,0,0,0.4)' : '0 1px 3px rgba(0,0,0,0.1)') : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  transition: 'all 0.15s ease'
                }}
                title="Vista calendario"
              >
                <Icons.Calendar />
                <span className="hidden sm:inline">Calendario</span>
              </button>
            </div>

            {/* Toggle Expand all texts button (SVG only) */}
            {viewMode === 'spreadsheet' && (
              <button
                onClick={() => setExpandAllTexts(!expandAllTexts)}
                style={{
                  background: expandAllTexts 
                    ? (isDark ? 'rgba(59, 130, 246, 0.2)' : '#F0F5FA') 
                    : (isDark ? '#1E293B' : '#FFFFFF'),
                  color: isDark ? '#60A5FA' : '#004D99',
                  border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                  borderRadius: '8px',
                  height: '32px',
                  padding: '0 8px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'all 0.2s ease',
                  flexShrink: 0
                }}
                title={expandAllTexts ? 'Contraer textos' : 'Expandir textos'}
              >
                {expandAllTexts ? <Icons.ChevronUp /> : <Icons.ChevronDown />}
              </button>
            )}

            {/* PWA Install Button */}
            <div style={{ flexShrink: 0 }}>
              <InstallAppButton variant="admin-icon" isDark={isDark} />
            </div>
          </div>

          {/* Fila 1, Derecha: Bloque superior 3x2 -> [+], [Columnas y orden], [Retroceso] */}
          <div className="admin-action-cluster-row">
            {/* 1. Add Lead Manually Button (+) */}
            <button
              type="button"
              className="admin-action-btn-3x2"
              onClick={() => {
                const defaultTab = activeTab !== '__ALL__'
                  ? activeTab
                  : (leadCategoryView === 'reclutas' ? DEFAULT_REC_TABS[0] : (sheetTabs[0] || 'Prospecc'));
                setNewLeadTargetTab(defaultTab);
                setNewLeadTabMode('existing');
                setNewLeadCustomTab('');
                setNewLeadTipo(leadCategoryView === 'reclutas' ? 'rec' : 'cliente');
                setIsAddLeadModalOpen(true);
              }}
              style={{
                background: isDark ? '#FFFFFF' : '#0F172A',
                color: isDark ? '#004D99' : '#FFFFFF',
                border: isDark ? '1.5px solid #3B82F6' : '1.5px solid #475569'
              }}
              title="Agregar lead"
              aria-label="Agregar lead"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>

            {/* 2. Menú de Columnas y Reordenamiento Dinámico */}
            {viewMode === 'spreadsheet' ? (
              <div style={{ position: 'relative', width: '100%' }}>
                <button
                  type="button"
                  className="admin-action-btn-3x2"
                  onClick={() => setIsColMenuOpen(!isColMenuOpen)}
                  style={{
                    background: isDark ? '#FFFFFF' : '#0F172A',
                    color: isDark ? '#004D99' : '#FFFFFF',
                    border: isDark ? '1.5px solid #3B82F6' : '1.5px solid #475569',
                    gap: '2px'
                  }}
                  title="Personalizar columnas"
                  aria-label="Personalizar columnas"
                >
                  <Icons.Columns />
                  <Icons.ChevronDown />
                </button>

                {/* Dropdown Menu de Gestión de Columnas */}
                {isColMenuOpen && (
                  <div
                    className="admin-col-menu-dropdown"
                    style={{
                      background: isDark ? '#1E293B' : 'white',
                      borderRadius: '12px',
                      boxShadow: isDark ? '0 15px 35px rgba(0,0,0,0.6)' : '0 10px 30px rgba(0,0,0,0.15)',
                      border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                      padding: '14px',
                      zIndex: 50,
                      width: '310px',
                      maxHeight: '440px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    {/* Cabecera */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '6px', borderBottom: isDark ? '1px solid #334155' : '1px solid #F1F5F9' }}>
                      <div>
                        <span style={{ fontWeight: 800, fontSize: '0.85rem', color: isDark ? '#F8FAFC' : '#1E293B' }}>Columnas y Orden</span>
                        <span style={{ display: 'block', fontSize: '0.68rem', color: isDark ? '#94A3B8' : '#64748B' }}>
                          {orderedVisibleColumns.length} de {DEFAULT_COLUMN_KEYS.length} visibles (arrastra o usa flechas)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsColMenuOpen(false)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#94A3B8', fontSize: '0.9rem', padding: '2px 6px' }}
                      >
                        ✕
                      </button>
                    </div>

                    {/* Lista de Columnas reordenable */}
                    <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '3px', flex: 1, maxHeight: '280px', paddingRight: '2px' }}>
                      {columnConfig.order.map((key, index) => {
                        const col = COLUMNS.find(c => c.key === key) || { key, label: key, shortLabel: key };
                        const isVisible = !!columnConfig.visible[key];
                        const isFirst = index === 0;
                        const isLast = index === columnConfig.order.length - 1;

                        return (
                          <div
                            key={key}
                            draggable={true}
                            onDragStart={() => handleColDragStart(index)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => handleColDrop(index)}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '5px 6px',
                              borderRadius: '6px',
                              fontSize: '0.78rem',
                              background: isVisible 
                                ? (isDark ? '#0F172A' : '#F8FAFC') 
                                : (isDark ? 'rgba(15, 23, 42, 0.4)' : '#F1F5F9'),
                              border: isDark ? '1px solid #334155' : '1px solid #E2E8F0',
                              opacity: isVisible ? 1 : 0.6,
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {/* Izquierda: Drag handle + Checkbox + Nombre */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1, minWidth: 0 }}>
                              <span
                                style={{ cursor: 'grab', color: '#94A3B8', display: 'flex', alignItems: 'center' }}
                                title="Arrastrar para cambiar orden"
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                                  <line x1="4" y1="7" x2="20" y2="7" />
                                  <line x1="4" y1="12" x2="20" y2="12" />
                                  <line x1="4" y1="17" x2="20" y2="17" />
                                </svg>
                              </span>
                              <input
                                type="checkbox"
                                checked={isVisible}
                                onChange={() => toggleColumnVisibility(key)}
                                style={{ cursor: 'pointer', accentColor: '#004D99' }}
                              />
                              <span style={{
                                color: isVisible ? (isDark ? '#F8FAFC' : '#1E293B') : (isDark ? '#64748B' : '#94A3B8'),
                                fontWeight: isVisible ? 600 : 400,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis'
                              }}>
                                {col.label}
                              </span>
                            </div>

                            {/* Derecha: Flechas Arriba / Abajo para ordenar ágilmente */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                              <button
                                type="button"
                                disabled={isFirst}
                                onClick={() => moveColumn(index, 'up')}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  cursor: isFirst ? 'default' : 'pointer',
                                  opacity: isFirst ? 0.2 : 0.7,
                                  color: isDark ? '#94A3B8' : '#64748B',
                                  padding: '2px',
                                  display: 'flex',
                                  alignItems: 'center'
                                }}
                                title="Subir columna"
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
                              </button>
                              <button
                                type="button"
                                disabled={isLast}
                                onClick={() => moveColumn(index, 'down')}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  cursor: isLast ? 'default' : 'pointer',
                                  opacity: isLast ? 0.2 : 0.7,
                                  color: isDark ? '#94A3B8' : '#64748B',
                                  padding: '2px',
                                  display: 'flex',
                                  alignItems: 'center'
                                }}
                                title="Bajar columna"
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Pie: Botón Guardar Persistente y Restablecer */}
                    <div style={{ display: 'flex', gap: '6px', paddingTop: '8px', borderTop: isDark ? '1px solid #334155' : '1px solid #F1F5F9' }}>
                      <button
                        type="button"
                        onClick={handleSaveColumnConfig}
                        style={{
                          flex: 1,
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: 'none',
                          background: saveColumnFeedback ? '#10B981' : '#004D99',
                          color: 'white',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '5px',
                          transition: 'all 0.2s ease'
                        }}
                      >
                        {saveColumnFeedback ? (
                          <>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                            <span>¡Guardado!</span>
                          </>
                        ) : (
                          <span>Guardar configuración</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const defVisible: Record<ColumnKey, boolean> = {} as any;
                          DEFAULT_COLUMN_KEYS.forEach(k => { defVisible[k] = true; });
                          setColumnConfig({ order: [...DEFAULT_COLUMN_KEYS], visible: defVisible });
                          try { localStorage.removeItem(LS_COLUMNS_CONFIG); } catch(e) {}
                        }}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                          background: 'transparent',
                          color: isDark ? '#94A3B8' : '#64748B',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                        title="Restablecer orden"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div />
            )}

            {/* 3. Back to Prospecc button (SVG only) */}
            <button
              type="button"
              className="admin-action-btn-3x2"
              onClick={onClose}
              style={{
                background: '#004D99',
                color: 'white',
                border: '1.5px solid #60A5FA',
                boxShadow: '0 2px 5px rgba(37,99,235,0.25)'
              }}
              title="Volver al formulario"
            >
              <Icons.ArrowLeft />
            </button>
          </div>

          {/* Fila 2 (solo en Spreadsheet/Kanban): Buscador a la izquierda + 3 botones inferiores del bloque 3x2 a la derecha */}
          {viewMode !== 'campaigns' && viewMode !== 'calendar' && (
            <>
              {/* Fila 2, Izquierda: Search Input + Active Filters */}
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', minWidth: 0 }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
                  <div style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8', display: 'flex', pointerEvents: 'none' }}>
                    <Icons.Search />
                  </div>
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={`Buscar en ${activeTab === '__ALL__' ? 'todas' : activeTab}...`}
                    style={{
                      width: '100%',
                      height: '34px',
                      boxSizing: 'border-box',
                      padding: '4px 10px 4px 32px',
                      borderRadius: '8px',
                      border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                      background: isDark ? '#1E293B' : '#FFFFFF',
                      color: isDark ? '#F8FAFC' : '#1E293B',
                      outline: 'none',
                      fontSize: '0.82rem'
                    }}
                  />
                </div>

                {/* ── Bloques Verdes CMP (Filtro / Exclusión de campañas) en cabecera del Spread ── */}
                {hasCmpFilterActive && (
                  <div
                    style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {campaignPreviewFilter.applyToSpread && (
                      <button
                        type="button"
                        onClick={() => setIsCmpFilterPopoverOpen((prev) => !prev)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          height: '34px',
                          padding: '0 10px',
                          borderRadius: '8px',
                          border: '1.5px solid #059669',
                          background: '#10B981',
                          color: '#FFFFFF',
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          letterSpacing: '0.03em',
                          cursor: 'pointer',
                          boxShadow: '0 2px 6px rgba(16, 185, 129, 0.3)',
                          lineHeight: 1.15
                        }}
                        title="Filtro CMP activo"
                        aria-label="Filtro CMP activado"
                      >
                        <Icons.Filter />
                        <span>CMP</span>
                      </button>
                    )}

                    {excludedCampaignEntries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setIsCmpFilterPopoverOpen((prev) => !prev)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          height: '34px',
                          padding: '0 10px',
                          borderRadius: '8px',
                          border: '1.5px solid #047857',
                          background: '#059669',
                          color: '#FFFFFF',
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          letterSpacing: '0.03em',
                          cursor: 'pointer',
                          boxShadow: '0 2px 6px rgba(5, 150, 105, 0.3)',
                          lineHeight: 1.15
                        }}
                        title="Exclusión CMP activa"
                        aria-label="Filtro de exclusión CMP activado"
                      >
                        <Icons.Filter />
                        <span>CMP -{excludedCampaignEntries.length}</span>
                      </button>
                    )}

                    {isCmpFilterPopoverOpen && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 'calc(100% + 6px)',
                          right: 0,
                          width: '290px',
                          maxWidth: '90vw',
                          background: isDark ? '#0F172A' : '#FFFFFF',
                          border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                          borderRadius: '10px',
                          boxShadow: '0 12px 28px rgba(15, 23, 42, 0.22)',
                          padding: '10px',
                          zIndex: 120,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: isDark ? '1px solid #1E293B' : '1px solid #F1F5F9', paddingBottom: '6px' }}>
                          <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#059669' }}>
                            Filtros CMP (Campañas)
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsCmpFilterPopoverOpen(false)}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: isDark ? '#94A3B8' : '#64748B',
                              cursor: 'pointer',
                              fontWeight: 700,
                              fontSize: '0.8rem'
                            }}
                            title="Cerrar panel"
                          >
                            ✕
                          </button>
                        </div>

                        {campaignPreviewFilter.applyToSpread && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px 8px', borderRadius: '7px', background: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ECFDF5', border: '1px solid #A7F3D0' }}>
                            <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#047857' }}>
                              Sincronizado desde Cola:
                            </div>
                            <div style={{ fontSize: '0.7rem', color: isDark ? '#D1FAE5' : '#065F46', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                              <span>Estado: <strong>{campaignPreviewFilter.status}</strong></span>
                              <span>Pestaña: <strong>{campaignPreviewFilter.sheetTab === 'all' ? 'Todas' : campaignPreviewFilter.sheetTab}</strong></span>
                              <span>Resp.: <strong>{campaignPreviewFilter.replyStatus}</strong></span>
                            </div>
                          </div>
                        )}

                        {excludedCampaignEntries.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', maxHeight: '150px', overflowY: 'auto' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span style={{ fontSize: '0.68rem', fontWeight: 800, color: isDark ? '#94A3B8' : '#64748B' }}>
                                Campañas excluidas ({excludedCampaignEntries.length}):
                              </span>
                              <span style={{ fontSize: '0.65rem', fontWeight: 700, color: '#059669' }}>
                                {excludedHiddenInActiveTabCount} ocultos
                              </span>
                            </div>
                            {excludedCampaignEntries.map((ec) => (
                              <div
                                key={ec.campaignId}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '6px',
                                  padding: '5px 8px',
                                  borderRadius: '7px',
                                  background: isDark ? '#1E293B' : '#F8FAFC',
                                  border: isDark ? '1px solid #334155' : '1px solid #E2E8F0'
                                }}
                              >
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ fontSize: '0.73rem', fontWeight: 700, color: isDark ? '#F8FAFC' : '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {ec.campaignName}
                                  </div>
                                  <div style={{ fontSize: '0.65rem', color: isDark ? '#94A3B8' : '#64748B' }}>
                                    {Math.max(ec.leadIds.length, ec.phones.length)} contactos excluidos
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveExcludedCampaign(ec.campaignId)}
                                  style={{
                                    border: '1px solid #FECACA',
                                    background: '#FEF2F2',
                                    color: '#DC2626',
                                    borderRadius: '5px',
                                    padding: '2px 6px',
                                    fontSize: '0.66rem',
                                    fontWeight: 700,
                                    cursor: 'pointer'
                                  }}
                                  title="Quitar exclusión"
                                >
                                  Quitar
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px', borderTop: isDark ? '1px solid #1E293B' : '1px solid #F1F5F9', paddingTop: '6px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setIsCmpFilterPopoverOpen(false);
                              setViewMode('campaigns');
                            }}
                            style={{
                              flex: 1,
                              padding: '5px 8px',
                              borderRadius: '6px',
                              border: '1px solid #A7F3D0',
                              background: '#ECFDF5',
                              color: '#047857',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            Ir a Cola
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handleClearExcludedCampaigns();
                              setCampaignPreviewFilter({ ...DEFAULT_CAMPAIGN_PREVIEW_FILTER });
                            }}
                            style={{
                              flex: 1,
                              padding: '5px 8px',
                              borderRadius: '6px',
                              border: '1px solid #CBD5E1',
                              background: '#FFFFFF',
                              color: '#475569',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            Limpiar todo
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Active Column Filters Indicator & Reset */}
                {Object.keys(columnFilters).length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                    <span style={{ fontSize: '0.75rem', color: isDark ? '#60A5FA' : '#004D99', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '2px' }}>
                      <Icons.Filter />
                      <span>{Object.keys(columnFilters).length}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setColumnFilters({})}
                      style={{
                        background: leadCategoryView === 'reclutas' ? '#065F46' : '#0F172A',
                        border: leadCategoryView === 'reclutas' ? '1.5px solid #34D399' : '1.5px solid #475569',
                        color: '#FFFFFF',
                        borderRadius: '8px',
                        height: '34px',
                        padding: '0 8px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        transition: 'all 0.2s ease'
                      }}
                      title="Limpiar filtros"
                      aria-label="Limpiar filtros"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
                      </svg>
                    </button>
                  </div>
                )}
              </div>

              {/* Fila 2, Derecha: Bloque inferior 3x2 -> [Contactos], [Acciones masivas], [Agregar contactos] */}
              <div className="admin-action-cluster-row">
                {/* 1. Toggle Filtro: Solo No Agendados (debajo de +) */}
                <button
                  type="button"
                  className="admin-action-btn-3x2"
                  onClick={() => setOnlyUnsavedContacts(!onlyUnsavedContacts)}
                  style={{
                    border: onlyUnsavedContacts 
                      ? '1.5px solid #FBBF24' 
                      : (isDark ? '1.5px solid #3B82F6' : '1.5px solid #94A3B8'),
                    background: onlyUnsavedContacts 
                      ? (isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7') 
                      : (isDark ? '#FFFFFF' : '#FFFFFF'),
                    color: onlyUnsavedContacts 
                      ? (isDark ? '#FBBF24' : '#B45309') 
                      : (isDark ? '#004D99' : '#F59E0B'),
                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                  }}
                  title={onlyUnsavedContacts ? 'Ver todos' : 'Solo no agendados'}
                  aria-label={onlyUnsavedContacts ? 'No Agendados' : 'Solo No Agendados'}
                >
                  <Icons.ContactUnsaved />
                </button>

                {/* 2. Botón de Acciones Masivas (debajo de Columnas y orden) */}
                <button
                  type="button"
                  className="admin-action-btn-3x2"
                  onClick={() => setIsBatchModalOpen(true)}
                  style={{
                    position: 'relative',
                    background: selectedLeadIds.length > 0
                      ? '#059669'
                      : (isDark ? '#FFFFFF' : '#0F172A'),
                    color: selectedLeadIds.length > 0
                      ? '#FFFFFF'
                      : (isDark ? '#004D99' : '#FFFFFF'),
                    border: selectedLeadIds.length > 0
                      ? '1.5px solid #6EE7B7'
                      : (isDark ? '1.5px solid #3B82F6' : '1.5px solid #475569'),
                    boxShadow: selectedLeadIds.length > 0 ? '0 1px 4px rgba(16,185,129,0.25)' : 'none'
                  }}
                  title="Acciones masivas"
                  aria-label="Acciones masivas"
                >
                  {/* 3 Isometric Cubes SVG Icon */}
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2L19.5 6.33V15L12 19.33L4.5 15V6.33L12 2Z" />
                    <path d="M12 2V10.66M12 10.66L4.5 6.33M12 10.66L19.5 6.33" />
                    <path d="M12 10.66V19.33" />
                    <path d="M4.5 6.33L12 10.66" />
                  </svg>
                  {selectedLeadIds.length > 0 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: '-6px',
                        right: '-6px',
                        background: '#FFFFFF',
                        color: '#059669',
                        border: '1.5px solid #059669',
                        borderRadius: '10px',
                        padding: '0 4px',
                        fontSize: '0.62rem',
                        lineHeight: '14px',
                        fontWeight: 800
                      }}
                    >
                      {selectedLeadIds.length}
                    </span>
                  )}
                </button>

                {/* 3. Botón Importar Contactos (debajo de Retroceso) */}
                <button
                  type="button"
                  className="admin-action-btn-3x2"
                  onClick={() => setIsImportModalOpen(true)}
                  style={{
                    background: isDark ? '#FFFFFF' : '#0F172A',
                    color: isDark ? '#004D99' : '#FFFFFF',
                    border: isDark ? '1.5px solid #3B82F6' : '1.5px solid #475569'
                  }}
                  title="Importar contactos"
                  aria-label="Importar contactos"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="8.5" cy="7" r="4" />
                    <line x1="20" y1="8" x2="20" y2="14" />
                    <line x1="23" y1="11" x2="17" y2="11" />
                  </svg>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Middle Scrollable Content Area ─────────────────────────────────── */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '0 max(8px, env(safe-area-inset-right)) 0 max(8px, env(safe-area-inset-left))', overflow: 'hidden' }}>
        {/* ── VIEW 1: SPREADSHEET TABLE ─────────────────────────────────────── */}
        {viewMode === 'spreadsheet' && (
          <div
            style={{
              background: isDark ? '#0B0F19' : 'white',
              borderRadius: '10px 10px 0 0',
              boxShadow: isDark ? '0 4px 20px rgba(0,0,0,0.4)' : '0 2px 12px rgba(0,0,0,0.04)',
              overflow: 'auto',
              flex: 1,
              minHeight: 0,
              border: isDark ? '1px solid #1E293B' : '1px solid #CBD5E1',
              borderBottom: 'none',
              display: 'flex',
              flexDirection: 'column',
              transition: 'background-color 0.25s ease, border-color 0.25s ease'
            }}
          >
            {/* ── Table Cell & Header Render Helpers ── */}
            {(() => {
              const renderHeaderCell = (colKey: ColumnKey) => {
                const col = COLUMNS.find(c => c.key === colKey) || { key: colKey, label: colKey, shortLabel: colKey };
                const isFilterable = colKey === 'gestCall' || colKey === 'distrito' || colKey === 'estadoCrm' || colKey === 'timestamp';
                const hasActiveFilter = !!columnFilters[colKey];
                const isFilterOpen = activeFilterCol === colKey;

                let uniqueVals: string[] = [];
                let initialSelected: string[] = [];
                let renderLabel: ((val: string) => React.ReactNode) | undefined = undefined;

                if (colKey === 'distrito') {
                  uniqueVals = uniqueDistritos;
                  initialSelected = columnFilters['distrito'] || uniqueDistritos;
                } else if (colKey === 'gestCall') {
                  uniqueVals = uniqueGestCalls;
                  initialSelected = columnFilters['gestCall'] || uniqueGestCalls;
                  renderLabel = (val: string) => {
                    if (val === '__BLANK__') return <em style={{ color: '#94A3B8' }}>(Sin registrar)</em>;
                    const opt = CALL_STATUS_OPTIONS.find(o => o.code === val);
                    return opt ? `${opt.code} - ${opt.label}` : val;
                  };
                } else if (colKey === 'timestamp') {
                  uniqueVals = uniqueFechas;
                  initialSelected = columnFilters['timestamp'] || uniqueFechas;
                  renderLabel = (val: string) => {
                    if (val === '__BLANK__') return <em style={{ color: '#94A3B8' }}>(Sin fecha)</em>;
                    return val;
                  };
                } else if (colKey === 'estadoCrm') {
                  uniqueVals = uniqueEstadosCrm;
                  initialSelected = columnFilters['estadoCrm'] || uniqueEstadosCrm;
                  renderLabel = (val: string) => {
                    const labels: Record<string, string> = {
                      nuevo: '📥 Nuevo',
                      contactado: '📞 Contactado',
                      demo_agendada: '📅 Demo Agendada',
                      ganado: '🏆 Ganado',
                      descartado: '🚫 Descartado'
                    };
                    return labels[val] || val;
                  };
                }

                return (
                  <th
                    key={col.key}
                    style={{
                      minWidth: col.minWidth || '120px',
                      background: hasActiveFilter 
                        ? (isDark ? 'rgba(59, 130, 246, 0.25)' : '#F0F5FA') 
                        : (isDark ? '#111827' : (col.headerBg || '#F8FAFC')),
                      color: isDark ? '#F1F5F9' : 'inherit',
                      borderBottom: isDark ? '1.5px solid #1E293B' : '1.5px solid #CBD5E1',
                      position: 'relative',
                      transition: 'background-color 0.25s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <span style={{ color: hasActiveFilter ? (isDark ? '#93C5FD' : '#003870') : (isDark ? '#E2E8F0' : 'inherit'), fontWeight: hasActiveFilter ? 800 : 700 }}>
                        {col.label}
                      </span>
                      
                      <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                        {isFilterable && (
                          <button
                            ref={(el) => { filterBtnRefs.current[col.key] = el; }}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveFilterCol(isFilterOpen ? null : colKey);
                            }}
                            style={{
                              border: hasActiveFilter ? (isDark ? '1px solid #2563EB' : '1px solid #93C5FD') : 'none',
                              background: hasActiveFilter ? (isDark ? 'rgba(59, 130, 246, 0.3)' : '#D1E2F5') : 'transparent',
                              cursor: 'pointer',
                              color: hasActiveFilter ? (isDark ? '#93C5FD' : '#003870') : (isDark ? '#64748B' : '#94A3B8'),
                              padding: '2px 4px',
                              borderRadius: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              transition: 'all 0.15s'
                            }}
                            title={`Filtrar por ${col.label}`}
                          >
                            <Icons.Filter />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Popover de Filtro */}
                    {isFilterable && isFilterOpen && (
                      <ColumnFilterPopover
                        columnKey={col.key as 'gestCall' | 'distrito' | 'estadoCrm' | 'timestamp'}
                        columnLabel={col.label}
                        uniqueValues={uniqueVals}
                        selectedValues={initialSelected}
                        triggerRef={{ current: filterBtnRefs.current[col.key] || null }}
                        onApply={(selected) => {
                          if (selected.length === uniqueVals.length) {
                            setColumnFilters(prev => {
                              const next = { ...prev };
                              delete next[col.key];
                              return next;
                            });
                          } else {
                            setColumnFilters(prev => ({
                              ...prev,
                              [col.key]: selected
                            }));
                          }
                        }}
                        onClose={() => setActiveFilterCol(null)}
                        renderValueLabel={renderLabel}
                        isDark={isDark}
                      />
                    )}
                  </th>
                );
              };

              const renderLeadCell = (lead: LeadData, colKey: ColumnKey) => {
                const leadTab = getLeadSheetTab(lead);
                const cleanPhone = (getLeadField(lead, 'celular') || '').replace(/\D/g, '');
                const waUrl = `https://wa.me/51${cleanPhone}?text=${encodeURIComponent(`Hola ${getLeadField(lead, 'nombreMadre')}, te saluda el equipo de VitalityOS. Te contactamos sobre lo conversado en la Expo Maternidad.`)}`;

                switch (colKey) {
                  case 'nombreMadre':
                    return (
                      <td key={colKey} style={{ verticalAlign: 'top' }}>
                        <EditableCell
                          leadId={lead.id}
                          field="nombreMadre"
                          value={getLeadField(lead, 'nombreMadre')}
                          onSave={handleSaveField}
                          maxChars={25}
                          forceExpandAll={expandAllTexts}
                          fullWidth={false}
                          placeholder="Nombre..."
                          style={{ fontWeight: 600, color: isDark ? '#F8FAFC' : '#1E293B' }}
                          isDark={isDark}
                        />
                        <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span style={{ fontSize: '0.65rem', color: isDark ? '#64748B' : '#94A3B8' }}>Pestaña:</span>
                          <select
                            value={leadTab}
                            onChange={(e) => handleMoveLeadToTab(lead.id, e.target.value)}
                            style={{
                              fontSize: '0.68rem',
                              padding: '1px 4px',
                              borderRadius: '4px',
                              border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                              background: isDark ? '#1E293B' : '#F8FAFC',
                              color: isDark ? '#60A5FA' : '#004D99',
                              fontWeight: 700,
                              cursor: 'pointer',
                              outline: 'none',
                              transition: 'all 0.15s ease'
                            }}
                            title="Traspasar este lead a otra pestaña"
                          >
                            {sheetTabs.map(t => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                        </div>
                      </td>
                    );

                  case 'celular': {
                    const rawPhone = getLeadField(lead, 'celular') || '';
                    const phoneNorm = normalizePhone(rawPhone);
                    const matchedContact = phoneNorm ? contactsMap.get(phoneNorm) : undefined;
                    const isSaved = !!matchedContact;

                    return (
                      <td key={colKey}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'help'
                            }}
                            title={isSaved ? `Agendado: ${matchedContact.name}` : 'No agendado en contactos'}
                          >
                            {isSaved ? <Icons.ContactSaved /> : <Icons.ContactUnsaved />}
                          </span>
                          <span style={{ fontFamily: 'monospace', fontWeight: 600, fontSize: '0.88rem', color: isDark ? '#E2E8F0' : 'inherit' }}>
                            {rawPhone}
                          </span>
                          {cleanPhone && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: '#10B981', display: 'inline-flex' }}
                              title="Chat WhatsApp"
                            >
                              <Icons.MessageCircle />
                            </a>
                          )}
                        </div>
                      </td>
                    );
                  }

                  case 'gestCall': {
                    const currentGestCall = getLeadField(lead, 'gestCall');
                    const leadHistory = getLeadHistory(lead);
                    return (
                      <td key={colKey} style={{ background: isDark ? 'rgba(59, 130, 246, 0.12)' : '#F0F5FA', verticalAlign: 'middle', transition: 'background-color 0.25s ease' }}>
                        <GestCallCell
                          lead={lead}
                          currentCode={currentGestCall}
                          history={leadHistory}
                          onConfirmCode={(code) => handleRegisterCallLog(lead.id, code)}
                          onOpenHistory={(targetLead, mode) => {
                            setActiveHistoryModal({ lead: targetLead, mode });
                          }}
                          isDark={isDark}
                        />
                      </td>
                    );
                  }

                  case 'obserCalls': {
                    const currentObserCalls = getLeadField(lead, 'obserCalls');
                    return (
                      <td key={colKey} style={{ background: isDark ? '#111827' : '#F8FAFC', verticalAlign: 'top', transition: 'background-color 0.25s ease' }}>
                        <EditableCell
                          leadId={lead.id}
                          field="obserCalls"
                          value={currentObserCalls}
                          onSave={async (lid, f, val) => {
                            await handleSaveField(lid, f, val);
                            const targetLead = leads.find(l => l.id === lid);
                            if (targetLead) {
                              const hist = getLeadHistory(targetLead);
                              if (hist.length > 0) {
                                hist[0].observation = val;
                                setLocalEdits(prev => ({
                                  ...prev,
                                  [lid]: {
                                    ...(prev[lid] || {}),
                                    callHistory: [...hist]
                                  }
                                }));
                                try {
                                  await updateCloudLeadField(lid, 'callHistory', hist);
                                } catch (e) {}
                              }
                            }
                          }}
                          style={{ color: isDark ? '#2DD4BF' : '#0F766E', fontSize: '0.82rem' }}
                          isDark={isDark}
                          maxChars={100}
                          forceExpandAll={expandAllTexts}
                          fullWidth={true}
                          placeholder="Observaciones de la llamada..."
                        />
                      </td>
                    );
                  }

                  case 'distrito':
                    return (
                      <td key={colKey}>
                        <EditableCell
                          leadId={lead.id}
                          field="distrito"
                          value={getLeadField(lead, 'distrito')}
                          onSave={handleSaveField}
                          maxChars={20}
                          forceExpandAll={expandAllTexts}
                          fullWidth={false}
                          placeholder="Distrito..."
                          style={{ color: isDark ? '#CBD5E1' : 'inherit' }}
                          isDark={isDark}
                        />
                      </td>
                    );

                  case 'observaciones':
                    return (
                      <td key={colKey} style={{ verticalAlign: 'top' }}>
                        <EditableCell
                          leadId={lead.id}
                          field="observaciones"
                          value={getLeadField(lead, 'observaciones')}
                          onSave={handleSaveField}
                          style={{ fontStyle: 'italic', color: isDark ? '#94A3B8' : '#475569' }}
                          maxChars={100}
                          forceExpandAll={expandAllTexts}
                          fullWidth={true}
                          placeholder="Observaciones del lead..."
                          isDark={isDark}
                        />
                      </td>
                    );

                  case 'estadoCrm':
                    return (
                      <td key={colKey}>
                        <select
                          value={getLeadField(lead, 'estadoCrm') || 'nuevo'}
                          onChange={(e) => handleUpdateStatus(lead.id, e.target.value as LeadData['estadoCrm'])}
                          style={{
                            fontSize: '0.75rem',
                            padding: '4px 6px',
                            borderRadius: '6px',
                            border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                            background: isDark ? '#1E293B' : '#F8FAFC',
                            fontWeight: 600,
                            color: isDark ? '#F1F5F9' : '#334155',
                            cursor: 'pointer',
                            outline: 'none',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <option value="nuevo">📥 Nuevo</option>
                          <option value="contactado">📞 Contactado</option>
                          <option value="demo_agendada">📅 Demo Agendada</option>
                          <option value="ganado">🏆 Ganado</option>
                          <option value="descartado">🚫 Descartado</option>
                        </select>
                      </td>
                    );

                  case 'assignedRep': {
                    const currentRep = (getLeadField(lead, 'assignedRep' as any) || (lead as any).salesRep || '').trim();
                    const repOptions = ['Jangel', 'Ricfel', 'Sami', 'Marce', 'Faviana', 'Matías'];
                    return (
                      <td key={colKey} style={{ whiteSpace: 'nowrap' }}>
                        <select
                          value={currentRep}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateCloudLeadField(lead.id, 'assignedRep' as any, val);
                            updateCloudLeadField(lead.id, 'salesRep' as any, val);
                            setLocalEdits(prev => ({
                              ...prev,
                              [lead.id]: { ...(prev[lead.id] || {}), assignedRep: val, salesRep: val } as any
                            }));
                            onUpdateLead({ ...lead, assignedRep: val, salesRep: val } as any);
                          }}
                          style={{
                            padding: '4px 6px',
                            borderRadius: '6px',
                            border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                            background: isDark ? '#1E293B' : '#F8FAFC',
                            color: isDark ? '#F1F5F9' : '#0F172A',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          <option value="">Sin asignar</option>
                          {repOptions.map(r => (
                            <option key={r} value={r}>{r}</option>
                          ))}
                        </select>
                      </td>
                    );
                  }

                  case 'timestamp': {
                    const ts: any = lead.timestamp;
                    const formattedTs = !ts
                      ? ''
                      : typeof ts === 'string'
                        ? ts
                        : typeof ts.toDate === 'function'
                          ? formatShortDate(ts.toDate())
                          : ts instanceof Date
                            ? formatShortDate(ts)
                            : typeof ts.seconds === 'number'
                              ? formatShortDate(new Date(ts.seconds * 1000))
                              : String(ts);
                    return (
                      <td key={colKey} style={{ whiteSpace: 'nowrap', fontSize: '0.78rem', color: isDark ? '#94A3B8' : '#64748B' }}>
                        {formattedTs}
                      </td>
                    );
                  }

                  case 'edadHijos':
                    return (
                      <td key={colKey} style={{ whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            padding: '2px 8px',
                            borderRadius: '12px',
                            background: lead.edadHijos?.includes('Menores') 
                              ? (isDark ? 'rgba(59, 130, 246, 0.2)' : '#F0F5FA') 
                              : (lead.edadHijos?.includes('Mayores') 
                                ? (isDark ? 'rgba(236, 72, 153, 0.2)' : '#FDF2F8') 
                                : (isDark ? 'rgba(16, 185, 129, 0.2)' : '#F0FDF4')),
                            color: lead.edadHijos?.includes('Menores') 
                              ? (isDark ? '#60A5FA' : '#004D99') 
                              : (lead.edadHijos?.includes('Mayores') 
                                ? (isDark ? '#F472B6' : '#DB2777') 
                                : (isDark ? '#34D399' : '#16A34A')),
                            border: isDark ? '1px solid rgba(255,255,255,0.08)' : 'none',
                            fontWeight: 600
                          }}
                        >
                          {lead.edadHijos}
                        </span>
                      </td>
                    );

                  case 'nivelPreocupacion':
                    return (
                      <td key={colKey} style={{ textAlign: 'center', fontWeight: 700, color: Number(lead.nivelPreocupacion) >= 8 ? '#EF4444' : '#F59E0B' }}>
                        {lead.nivelPreocupacion}
                      </td>
                    );

                  case 'conocimientoDano':
                    return (
                      <td key={colKey}>
                        <ExpandableText
                          text={lead.conocimientoDano}
                          maxChars={35}
                          forceExpandAll={expandAllTexts}
                          fullWidth={true}
                          style={{ color: isDark ? '#CBD5E1' : 'inherit' }}
                          isDark={isDark}
                        />
                      </td>
                    );

                  case 'preguntaCondicional':
                    return (
                      <td key={colKey}>
                        <ExpandableText
                          text={lead.preguntaCondicional}
                          maxChars={35}
                          forceExpandAll={expandAllTexts}
                          fullWidth={true}
                          style={{ color: isDark ? '#94A3B8' : '#64748B' }}
                          isDark={isDark}
                        />
                      </td>
                    );

                  case 'respuestaCondicional':
                    return (
                      <td key={colKey}>
                        <ExpandableText
                          text={lead.respuestaCondicional}
                          maxChars={25}
                          forceExpandAll={expandAllTexts}
                          fullWidth={true}
                          style={{ fontWeight: 500, color: isDark ? '#F8FAFC' : 'inherit' }}
                          isDark={isDark}
                        />
                      </td>
                    );

                  case 'interesSolucion':
                    return (
                      <td key={colKey}>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            color: lead.interesSolucion === 'Sí' || lead.interesSolucion === 'Si' ? '#16A34A' : '#DC2626'
                          }}
                        >
                          {lead.interesSolucion}
                        </span>
                      </td>
                    );

                  case 'acciones':
                    return (
                      <td key={colKey}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          {isFichaEligible(lead) && (
                            <button
                              type="button"
                              onClick={() => setActiveClientFicha(lead)}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#2563EB',
                                cursor: 'pointer',
                                padding: '4px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                              title="Ficha del cliente"
                            >
                              <Icons.FileText />
                            </button>
                          )}
                          {/* Botón de Acciones Masivas / Individual (3 cubos) */}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedLeadIds([lead.id]);
                              setIsBatchModalOpen(true);
                            }}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: isDark ? '#34D399' : '#059669',
                              cursor: 'pointer',
                              padding: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                            title="Acciones para este prospecto (Cambiar etapa CRM, Mover a pestaña, Nueva pestaña)"
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 2L2 7l10 5 10-5-10-5z" />
                              <path d="M2 17l10 5 10-5" />
                              <path d="M2 12l10 5 10-5" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDelete(lead.id)}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: '#EF4444',
                              cursor: 'pointer',
                              padding: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                            title="Eliminar Lead"
                          >
                            <Icons.Trash2 />
                          </button>
                        </div>
                      </td>
                    );

                  default:
                    return null;
                }
              };

              return (
                <table className="spreadsheet-table" style={{ width: '100%', minWidth: '100%', borderCollapse: 'collapse', background: isDark ? '#0B0F19' : '#FFFFFF', color: isDark ? '#F1F5F9' : 'inherit', transition: 'background-color 0.25s ease' }}>
                  <thead>
                    <tr>
                      {/* Checkbox Columna Seleccionar Todo */}
                      <th
                        style={{
                          width: '36px',
                          minWidth: '36px',
                          textAlign: 'center',
                          background: isDark ? '#111827' : '#F8FAFC',
                          borderBottom: isDark ? '1.5px solid #1E293B' : '1.5px solid #CBD5E1',
                          padding: '8px 4px'
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={filteredLeads.length > 0 && filteredLeads.every(l => selectedLeadIds.includes(l.id))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const next = new Set(selectedLeadIds);
                              filteredLeads.forEach(l => next.add(l.id));
                              setSelectedLeadIds(Array.from(next));
                            } else {
                              const filteredSet = new Set(filteredLeads.map(l => l.id));
                              setSelectedLeadIds(prev => prev.filter(id => !filteredSet.has(id)));
                            }
                          }}
                          style={{ cursor: 'pointer', accentColor: '#10B981' }}
                          title="Seleccionar / deseleccionar leads visibles"
                        />
                      </th>
                      {orderedVisibleColumns.map(colKey => renderHeaderCell(colKey))}
                    </tr>
                  </thead>

                  <tbody>
                    {filteredLeads.length === 0 ? (
                      <tr>
                        <td colSpan={orderedVisibleColumns.length + 1} style={{ textAlign: 'center', padding: '40px', color: '#64748B' }}>
                          <div style={{ fontSize: '0.95rem', fontWeight: 600 }}>No hay prospectos en la pestaña "{activeTab === '__ALL__' ? 'Todas' : activeTab}".</div>
                          <div style={{ fontSize: '0.8rem', color: '#94A3B8', marginTop: '4px' }}>
                            {searchTerm ? 'Prueba con otro término de búsqueda o limpia los filtros.' : 'Los nuevos prospectos que ingreses aparecerán aquí.'}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredLeads.map((lead, index) => {
                        const isRowSelected = selectedLeadIds.includes(lead.id);
                        const rowBg = isRowSelected
                          ? (isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5')
                          : (index % 2 === 0
                              ? (isDark ? '#0B0F19' : '#FFFFFF')
                              : (isDark ? '#111827' : '#F8FAFC'));

                        return (
                          <tr
                            key={lead.id}
                            style={{
                              background: rowBg,
                              borderBottom: isDark ? '1px solid #1E293B' : '1px solid #F1F5F9',
                              transition: 'background-color 0.15s ease'
                            }}
                          >
                            {/* Checkbox Fila */}
                            <td
                              style={{
                                width: '36px',
                                minWidth: '36px',
                                textAlign: 'center',
                                verticalAlign: 'middle',
                                padding: '6px 4px'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isRowSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedLeadIds(prev => Array.from(new Set([...prev, lead.id])));
                                  } else {
                                    setSelectedLeadIds(prev => prev.filter(id => id !== lead.id));
                                  }
                                }}
                                style={{ cursor: 'pointer', accentColor: '#10B981' }}
                                title="Seleccionar este prospecto"
                              />
                            </td>

                            {/* Celdas dinámicas según el orden y visibilidad configurados */}
                            {orderedVisibleColumns.map(colKey => renderLeadCell(lead, colKey))}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              );
            })()}
        </div>
      )}

      {/* ── VIEW 2: CRM KANBAN PIPELINE (Drag & Drop + Ergonomic Cards) ── */}
      {viewMode === 'crm' && (
        <div
          className="kanban-board-container"
          style={{
            display: 'flex',
            gap: '12px',
            flex: 1,
            overflowX: 'auto',
            overflowY: 'hidden',
            paddingBottom: '8px',
            WebkitOverflowScrolling: 'touch',
            scrollSnapType: 'x proximity'
          }}
        >
          {crmStages.map(stage => {
            const stageLeads = filteredLeads.filter(l => (getLeadField(l, 'estadoCrm') || 'nuevo') === stage.key);
            const isDropTarget = dragOverStage === stage.key;

            return (
              <div
                key={stage.key}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverStage !== stage.key) {
                    setDragOverStage(stage.key || null);
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOverStage(null);
                  }
                }}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDragOverStage(null);
                  const droppedLeadId = e.dataTransfer.getData('text/plain') || draggedLeadId;
                  if (droppedLeadId) {
                    await handleUpdateStatus(droppedLeadId, stage.key as LeadData['estadoCrm']);
                  }
                  setDraggedLeadId(null);
                }}
                style={{
                  minWidth: '270px',
                  width: 'calc(100vw - 48px)',
                  maxWidth: '320px',
                  flexShrink: 0,
                  scrollSnapAlign: 'start',
                  background: isDropTarget 
                    ? (isDark ? 'rgba(0, 77, 153, 0.22)' : '#EFF6FF') 
                    : (isDark ? '#0F172A' : '#FFFFFF'),
                  borderRadius: '12px',
                  border: isDropTarget 
                    ? `2px dashed ${stage.color}` 
                    : (isDark ? '1.5px solid #1E293B' : '1.5px solid #E2E8F0'),
                  borderTop: `4px solid ${stage.color}`,
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  maxHeight: '100%',
                  height: '100%',
                  boxSizing: 'border-box',
                  transition: 'all 0.25s ease'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', paddingBottom: '8px', borderBottom: '1px solid #F1F5F9' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.88rem', color: isDark ? '#F8FAFC' : '#1E293B' }}>{stage.label}</span>
                    {isDropTarget && (
                      <span style={{ fontSize: '0.68rem', color: stage.color, fontWeight: 700 }}>
                        (Soltar aquí)
                      </span>
                    )}
                  </div>
                  <span style={{ background: isDark ? '#1E293B' : '#F1F5F9', color: isDark ? '#CBD5E1' : '#475569', fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '10px' }}>
                    {stageLeads.length}
                  </span>
                </div>

                <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', flex: 1 }}>
                  {stageLeads.length === 0 ? (
                    <div style={{
                      textAlign: 'center',
                      padding: '30px 10px',
                      color: isDropTarget ? stage.color : '#94A3B8',
                      fontSize: '0.8rem',
                      border: isDropTarget ? `2px dashed ${stage.color}` : '1px dashed #E2E8F0',
                      borderRadius: '8px',
                      background: isDropTarget ? (isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF') : 'transparent',
                      transition: 'all 0.2s ease'
                    }}>
                      {isDropTarget ? `Soltar lead aquí (${stage.label})` : 'Sin prospectos'}
                    </div>
                  ) : (
                    stageLeads.map(lead => {
                      const cleanPhone = (getLeadField(lead, 'celular') || '').replace(/\D/g, '');
                      const waUrl = `https://wa.me/51${cleanPhone}?text=${encodeURIComponent(`Hola ${getLeadField(lead, 'nombreMadre')}, te saluda el equipo de VitalityOS. Te contactamos sobre lo conversado en la Expo Maternidad.`)}`;

                      const gestCallVal = getLeadField(lead, 'gestCall');
                      const gestOpt = CALL_STATUS_OPTIONS.find(o => o.code === gestCallVal || o.label === gestCallVal);
                      const leadTab = getLeadSheetTab(lead);
                      const isCardDragged = draggedLeadId === lead.id;

                      return (
                        <div
                          key={lead.id}
                          draggable={true}
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', lead.id);
                            e.dataTransfer.effectAllowed = 'move';
                            setDraggedLeadId(lead.id);
                          }}
                          onDragEnd={() => {
                            setDraggedLeadId(null);
                            setDragOverStage(null);
                          }}
                          style={{
                            background: isDark ? '#1E293B' : '#F8FAFC',
                            border: isDark ? '1px solid #334155' : '1px solid #E2E8F0',
                            borderRadius: '8px',
                            padding: '10px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                            cursor: 'grab',
                            opacity: isCardDragged ? 0.35 : 1,
                            transform: isCardDragged ? 'scale(0.96)' : 'none',
                            boxShadow: isCardDragged ? '0 10px 25px rgba(0,0,0,0.3)' : 'none',
                            transition: 'all 0.2s ease',
                            userSelect: 'none'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                              {/* 6-dot drag indicator */}
                              <span style={{ color: '#94A3B8', cursor: 'grab', marginTop: '2px', display: 'flex' }} title="Arrastrar para mover de etapa en el embudo">
                                <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
                                  <circle cx="2" cy="2" r="1.5" />
                                  <circle cx="8" cy="2" r="1.5" />
                                  <circle cx="2" cy="7" r="1.5" />
                                  <circle cx="8" cy="7" r="1.5" />
                                  <circle cx="2" cy="12" r="1.5" />
                                  <circle cx="8" cy="12" r="1.5" />
                                </svg>
                              </span>
                              <div>
                                <strong style={{ fontSize: '0.88rem', color: isDark ? '#F8FAFC' : '#0F172A', display: 'block' }}>{getLeadField(lead, 'nombreMadre')}</strong>
                                <span style={{ fontSize: '0.68rem', color: '#004D99', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                                  {leadTab}
                                </span>
                              </div>
                            </div>
                            <span style={{ fontSize: '0.72rem', color: '#EF4444', fontWeight: 700 }}>Dolor: {lead.nivelPreocupacion}/10</span>
                          </div>

                          <div style={{ fontSize: '0.78rem', color: '#64748B', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                              <span>{getLeadField(lead, 'distrito')} • {lead.edadHijos}</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                              <Icons.Phone />
                              <span>{getLeadField(lead, 'celular')}</span>
                            </div>
                          </div>

                          {getLeadField(lead, 'observaciones') && (
                            <div style={{ fontSize: '0.75rem', color: '#475569', background: '#FFFFFF', padding: '5px', borderRadius: '4px', border: '1px solid #F1F5F9' }}>
                              <ExpandableText text={getLeadField(lead, 'observaciones')} maxChars={35} style={{ fontStyle: 'italic' }} />
                            </div>
                          )}

                          {gestCallVal && (
                            <div style={{ fontSize: '0.75rem', color: '#004D99', background: '#F0F5FA', padding: '5px', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <Icons.Phone />
                              <span>Gestión: <strong>{gestOpt ? `${gestOpt.code} (${gestOpt.label})` : gestCallVal}</strong></span>
                            </div>
                          )}

                          {getLeadField(lead, 'obserCalls') && (
                            <div style={{ fontSize: '0.75rem', color: '#0F766E', background: '#F0FDFA', padding: '5px', borderRadius: '4px', display: 'flex', alignItems: 'flex-start', gap: '5px' }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: '2px' }}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                              <ExpandableText text={getLeadField(lead, 'obserCalls')} maxChars={35} />
                            </div>
                          )}

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', paddingTop: '6px', borderTop: '1px solid #E2E8F0' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              {cleanPhone && (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{
                                    background: '#10B981',
                                    color: 'white',
                                    borderRadius: '6px',
                                    padding: '4px 8px',
                                    fontSize: '0.72rem',
                                    fontWeight: 600,
                                    textDecoration: 'none',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px'
                                  }}
                                >
                                  <Icons.MessageCircle />
                                  <span>WhatsApp</span>
                                </a>
                              )}
                              {isFichaEligible(lead) && (
                                <button
                                  type="button"
                                  onClick={() => setActiveClientFicha(lead)}
                                  style={{
                                    background: '#2563EB',
                                    color: 'white',
                                    border: 'none',
                                    borderRadius: '6px',
                                    padding: '4px 8px',
                                    fontSize: '0.72rem',
                                    fontWeight: 600,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    cursor: 'pointer'
                                  }}
                                  title="Ficha del cliente"
                                >
                                  <Icons.FileText />
                                  <span>Ficha</span>
                                </button>
                              )}
                            </div>

                            {/* Dropdown de cambio manual o arrastre */}
                            <select
                              value={getLeadField(lead, 'estadoCrm') || 'nuevo'}
                              onChange={(e) => handleUpdateStatus(lead.id, e.target.value as LeadData['estadoCrm'])}
                              style={{
                                fontSize: '0.7rem',
                                padding: '2px 4px',
                                borderRadius: '4px',
                                border: '1px solid #CBD5E1',
                                background: 'white',
                                cursor: 'pointer'
                              }}
                              title="Cambiar etapa (o arrastra la tarjeta a otra columna)"
                            >
                              <option value="nuevo">Nuevo</option>
                              <option value="contactado">Contactado</option>
                              <option value="demo_agendada">Demo</option>
                              <option value="ganado">Ganado</option>
                              <option value="descartado">Descartar</option>
                            </select>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── VIEW 4: GOOGLE CALENDAR VIEW ───────────────────────────────── */}
      {viewMode === 'calendar' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: isDark ? '#0F172A' : '#FFFFFF', borderRadius: '10px 10px 0 0', overflow: 'hidden', border: isDark ? '1px solid #1E293B' : '1px solid #CBD5E1', borderBottom: 'none' }}>
          <VitalityCalendarView
            leads={isPrivilegedAdmin ? leads.filter(l => isUltraAdminUser || getLeadSheetTab(l) !== 'simul') : repLeads}
            isDark={isDark}
            currentUserEmail={currentUser?.email || undefined}
            userRole={userProfile?.role}
            currentUserName={userProfile?.displayName || userProfile?.assignedRepName || undefined}
            selectedRep={selectedRep}
            onSelectRep={(rep) => {
              setSelectedRep(rep);
              try { localStorage.setItem(LS_ACTIVE_ADMIN_REP, rep); } catch {}
            }}
            availableReps={availableReps}
            onConnectGoogle={handleGoogleLogin}
          />
        </div>
      )}

      {/* ── VIEW 3: CAMPAÑAS WHATSAPP (Full View) ─────────────────────────── */}
      {viewMode === 'campaigns' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: '#FFFFFF', borderRadius: '10px 10px 0 0', overflow: 'hidden', border: '1px solid #CBD5E1', borderBottom: 'none' }}>
          <SyncedTickToolModal
            leads={leads}
            filteredLeads={filteredLeads}
            sheetTabs={visibleTabs}
            allowedTabs={visibleTabs}
            preselectedLeadIds={selectedLeadIds}
            initialSourceTab={activeTab === '__ALL__' ? (visibleTabs[0] || DEFAULT_SHEET_TABS[0]) : activeTab}
            activeSourceTab={activeTab}
            isStandalone={true}
            isDark={isDark}
            currentUserProfile={userProfile}
            effectiveWhatsAppNumber={effectiveWhatsAppNumber}
            effectiveWhatsAppDisplay={effectiveWhatsAppDisplay}
            onOpenWhatsAppAccountModal={() => setIsWaAccountModalOpen(true)}
            onClose={() => setViewMode('spreadsheet')}
            onAddManualLead={onUpdateLead}
            excludedCampaignIds={excludedCampaignEntries.map((c) => c.campaignId)}
            onToggleExcludeCampaign={handleToggleExcludeCampaign}
            onClearExcludedCampaigns={handleClearExcludedCampaigns}
            campaignPreviewFilter={campaignPreviewFilter}
            onChangeCampaignPreviewFilter={setCampaignPreviewFilter}
          />
        </div>
      )}

      {/* ── VIEW 5: GUARDAR CONTACTOS (Google Contacts API + iOS vCard) ───── */}
      {viewMode === 'contacts' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: isDark ? '#0B1120' : '#FFFFFF', borderRadius: '10px 10px 0 0', overflow: 'hidden', border: isDark ? '1px solid #1E293B' : '1px solid #CBD5E1', borderBottom: 'none' }}>
          <VitalityContactsView
            isOpen={true}
            isStandalone={true}
            leads={filteredLeads}
            preselectedLeadIds={selectedLeadIds}
            activeTab={activeTab}
            isDark={isDark}
            currentUserEmail={currentUser?.email || null}
            getMergedLead={(lead) => ({ ...lead, ...(localEdits[lead.id] || {}) })}
            onClose={() => setViewMode('spreadsheet')}
          />
        </div>
      )}
      </div>

      {/* ── BARRA INFERIOR DE PESTAÑAS (Estilo Google Sheets / Excel) ──────── */}
      <div
        style={{
          background: isDark ? '#090D16' : '#E2E8F0',
          borderTop: isDark ? '1px solid #1E293B' : '1px solid #CBD5E1',
          padding: '6px max(12px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexShrink: 0,
          width: '100%',
          boxSizing: 'border-box',
          boxShadow: isDark ? '0 -2px 12px rgba(0,0,0,0.4)' : '0 -2px 10px rgba(0,0,0,0.05)',
          transition: 'background-color 0.25s ease, border-color 0.25s ease'
        }}
      >
        {/* Pestañas a la izquierda con Drag & Scroll nativo y táctil */}
        <div 
          ref={tabsScrollRef}
          onMouseDown={handleTabsMouseDown}
          onMouseMove={handleTabsMouseMove}
          onMouseUp={handleTabsMouseUp}
          onMouseLeave={handleTabsMouseUp}
          className="touch-scroll-x"
          style={{ 
            display: 'flex', 
            alignItems: 'flex-end', 
            gap: '3px', 
            overflowX: 'auto', 
            flex: 1, 
            paddingBottom: '0',
            WebkitOverflowScrolling: 'touch',
            cursor: 'grab',
            userSelect: 'none',
            touchAction: 'pan-x'
          }}
        >
          {visibleTabs.map((tab) => {
            const isActive = activeTab === tab;
            const count = getTabCount(tab);
            const isCustom = !DEFAULT_SHEET_TABS.includes(tab);
            return (
              <div
                key={tab}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  background: isActive 
                    ? (isDark ? '#1E293B' : '#FFFFFF') 
                    : (isDark ? '#111827' : '#E2E8F0'),
                  border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
                  borderBottom: isActive ? '3px solid #10B981' : 'none',
                  borderRadius: '6px 6px 0 0',
                  boxShadow: isActive ? (isDark ? '0 -2px 8px rgba(0,0,0,0.3)' : '0 -2px 6px rgba(0,0,0,0.05)') : 'none',
                  transition: 'all 0.2s ease'
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!hasDraggedRef.current) {
                      handleSelectTab(tab);
                    }
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: isActive ? (isDark ? '#F8FAFC' : '#0F172A') : (isDark ? '#94A3B8' : '#64748B'),
                    fontWeight: isActive ? 800 : 600,
                    fontSize: '0.8rem',
                    padding: '7px 10px 7px 12px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    whiteSpace: 'nowrap'
                  }}
                  title={`Ver prospectos de la pestaña ${tab}`}
                >
                  <Icons.Table />
                  <span>{tab}</span>
                  <span
                    style={{
                      background: isActive ? '#10B981' : '#CBD5E1',
                      color: isActive ? 'white' : '#475569',
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      padding: '1px 6px',
                      borderRadius: '10px'
                    }}
                  >
                    {count}
                  </span>
                </button>
                {isCustom && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteTab(tab);
                    }}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#94A3B8',
                      cursor: 'pointer',
                      padding: '4px 6px 4px 2px',
                      fontSize: '0.72rem',
                      display: 'flex',
                      alignItems: 'center',
                      opacity: 0.7
                    }}
                    title={`Eliminar pestaña "${tab}" de la nube`}
                  >
                    ✕
                  </button>
                )}
              </div>
            );
          })}

          {/* Botón "+ Agregar pestaña" (solo en Clientes) */}
          {leadCategoryView !== 'reclutas' && (
            isAddingTab ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#FFFFFF', padding: '4px 8px', borderRadius: '6px 6px 0 0', border: '1.5px solid #004D99', borderBottom: 'none' }}>
              <input
                type="text"
                value={newTabInput}
                onChange={(e) => setNewTabInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateNewTab();
                  if (e.key === 'Escape') setIsAddingTab(false);
                }}
                placeholder="Nombre pestaña..."
                autoFocus
                style={{ fontSize: '0.78rem', padding: '3px 6px', borderRadius: '4px', border: '1px solid #CBD5E1', outline: 'none', width: '130px' }}
              />
              <button
                type="button"
                onClick={handleCreateNewTab}
                style={{ border: 'none', background: '#10B981', color: 'white', borderRadius: '4px', padding: '3px 6px', cursor: 'pointer', fontSize: '0.72rem', fontWeight: 700 }}
              >
                ✓
              </button>
              <button
                type="button"
                onClick={() => setIsAddingTab(false)}
                style={{ border: 'none', background: '#94A3B8', color: 'white', borderRadius: '4px', padding: '3px 6px', cursor: 'pointer', fontSize: '0.72rem' }}
              >
                ✕
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsAddingTab(true)}
              style={{
                border: '1px dashed #94A3B8',
                borderBottom: 'none',
                borderRadius: '6px 6px 0 0',
                background: '#F1F5F9',
                color: '#004D99',
                fontWeight: 700,
                fontSize: '0.78rem',
                padding: '6px 12px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                whiteSpace: 'nowrap'
              }}
              title="Añadir una nueva pestaña / evento"
            >
              <Icons.Plus />
              <span>Nueva Pestaña</span>
            </button>
          ))}

          {/* Opción para ver todas las pestañas juntas */}
          <button
            type="button"
            onClick={() => handleSelectTab('__ALL__')}
            style={{
              border: '1px solid #CBD5E1',
              borderBottom: activeTab === '__ALL__' ? '3px solid #004D99' : 'none',
              borderRadius: '6px 6px 0 0',
              background: activeTab === '__ALL__' ? (isDark ? '#1E293B' : '#FFFFFF') : (isDark ? '#0B0F19' : '#E2E8F0'),
              color: activeTab === '__ALL__' ? (isDark ? '#F59E0B' : '#004D99') : (isDark ? '#94A3B8' : '#64748B'),
              fontWeight: activeTab === '__ALL__' ? 800 : 600,
              fontSize: '0.75rem',
              padding: '7px 10px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
              marginLeft: '8px'
            }}
            title="Ver todos los leads combinados de todas las pestañas"
          >
            <span>Ver Todo ({repLeads.length})</span>
          </button>
        </div>

        {/* Botón Alternador de Vista: Clientes vs Reclutas */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingBottom: '4px' }}>
          <button
            onClick={handleToggleCategoryView}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '20px',
              border: leadCategoryView === 'reclutas' 
                ? '1.5px solid #F59E0B' 
                : (isDark ? '1.5px solid #2563EB' : '1.5px solid #004D99'),
              background: leadCategoryView === 'reclutas' 
                ? (isDark ? 'rgba(245, 158, 11, 0.25)' : '#FEF3C7') 
                : (isDark ? 'rgba(59, 130, 246, 0.2)' : '#EFF6FF'),
              color: leadCategoryView === 'reclutas' 
                ? (isDark ? '#FBBF24' : '#92400E') 
                : (isDark ? '#60A5FA' : '#004D99'),
              fontWeight: 700,
              fontSize: '0.78rem',
              cursor: 'pointer',
              boxShadow: isDark ? '0 2px 8px rgba(0,0,0,0.3)' : '0 1px 3px rgba(0,0,0,0.08)',
              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
              whiteSpace: 'nowrap'
            }}
            title={leadCategoryView === 'reclutas' ? 'Alternar a vista de Clientes Comerciales' : 'Alternar a vista de Reclutas'}
          >
            <span style={{ fontSize: '0.9rem' }}>
              {leadCategoryView === 'reclutas' ? '🎯' : '👥'}
            </span>
            <span>
              {leadCategoryView === 'reclutas' ? 'Reclutas' : 'Clientes'}
            </span>
            <span style={{
              fontSize: '0.68rem',
              padding: '1px 6px',
              borderRadius: '10px',
              background: leadCategoryView === 'reclutas' ? '#F59E0B' : '#004D99',
              color: '#FFFFFF',
              fontWeight: 800,
              marginLeft: '2px'
            }}>
              {repLeads.length}
            </span>
          </button>
        </div>
      </div>

      {/* ── Modal Emergente de Historial de Llamadas ──────────────────────── */}
      {activeHistoryModal && (
        <CallHistoryModal
          lead={activeHistoryModal.lead}
          mode={activeHistoryModal.mode}
          isDark={isDark}
          history={getLeadHistory(activeHistoryModal.lead)}
          onClose={() => setActiveHistoryModal(null)}
          onSetMode={(m) => setActiveHistoryModal(prev => prev ? { ...prev, mode: m } : null)}
          onAddNewLog={async (code, obs) => {
            await handleRegisterCallLog(activeHistoryModal.lead.id, code, obs);
          }}
          onDeleteLog={async (logId) => {
            await handleDeleteLog(activeHistoryModal.lead.id, logId);
          }}
          onClearNC={async () => {
            await handleClearNC(activeHistoryModal.lead.id);
          }}
        />
      )}

      {/* ── Modal Emergente de Ficha de Cliente ────────────────────────────── */}
      {activeClientFicha && (
        <ClientFichaModal
          lead={activeClientFicha}
          isDark={isDark}
          onClose={() => setActiveClientFicha(null)}
          onSave={async (updatedFields) => {
            try {
              const leadId = activeClientFicha.id;
              for (const [key, val] of Object.entries(updatedFields)) {
                await updateCloudLeadField(leadId, key as keyof LeadData, val);
              }
              setActiveClientFicha((prev) => (prev ? { ...prev, ...updatedFields } : null));
            } catch (err) {
              console.error('Error updating ficha:', err);
            }
          }}
        />
      )}



      {/* Modal de Error de Autenticación */}
      {authErrorModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.7)',
            backdropFilter: 'blur(4px)',
            zIndex: 999999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
          onClick={() => setAuthErrorModal(null)}
        >
          <div
            style={{
              background: isDark ? '#1E293B' : '#FFFFFF',
              borderRadius: '16px',
              maxWidth: '460px',
              width: '100%',
              padding: '24px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
              border: isDark ? '1px solid #334155' : '1px solid #E2E8F0',
              textAlign: 'center'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: '2.4rem', marginBottom: '10px' }}>⚠️</div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: isDark ? '#F8FAFC' : '#0F172A', margin: '0 0 8px 0' }}>
              Error al Conectar con Google
            </h3>
            <div style={{
              background: isDark ? '#0F172A' : '#FEF2F2',
              border: isDark ? '1px solid #EF4444' : '1px solid #FCA5A5',
              borderRadius: '8px',
              padding: '12px',
              fontSize: '0.82rem',
              color: isDark ? '#FCA5A5' : '#991B1B',
              marginBottom: '16px',
              textAlign: 'left',
              wordBreak: 'break-word',
              fontFamily: 'monospace'
            }}>
              <strong>Código:</strong> {authErrorModal.code}<br/>
              <strong>Detalle:</strong> {authErrorModal.message}
            </div>
            {authErrorModal.code === 'auth/operation-not-allowed' && (
              <p style={{ fontSize: '0.82rem', color: isDark ? '#94A3B8' : '#64748B', marginBottom: '16px', lineHeight: '1.4' }}>
                El proveedor Google no está habilitado en Firebase Authentication de este proyecto. Debe habilitarse en la consola de Firebase.
              </p>
            )}
            <button
              type="button"
              onClick={() => setAuthErrorModal(null)}
              style={{
                background: '#004D99',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '8px 24px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>

    {/* Modal de Portal Administrativo (Roles & Traspasos) */}
    {/* Modal de Acciones Masivas (3 cubos isométricos) */}
    <BatchLeadActionsModal
      isOpen={isBatchModalOpen}
      onClose={() => setIsBatchModalOpen(false)}
      selectedLeadIds={selectedLeadIds}
      leads={leads}
      sheetTabs={sheetTabs.filter((t) => t !== 'simul' || userProfile?.role === 'ultra_admin' || currentUser?.email === 'mipropiadinastia@gmail.com')}
      availableTabs={sheetTabs.filter((t) => t !== 'simul' || userProfile?.role === 'ultra_admin' || currentUser?.email === 'mipropiadinastia@gmail.com')}
      recTabs={allRecTabs}
      isDark={isDark}
      onBatchUpdateStatus={async (newStatus) => {
        const updates = selectedLeadIds.map(id => ({ id, changes: { estadoCrm: newStatus } }));
        await batchUpdateCloudLeads(updates);
        setLocalEdits(prev => {
          const next = { ...prev };
          selectedLeadIds.forEach(id => {
            next[id] = { ...(next[id] || {}), estadoCrm: newStatus };
          });
          return next;
        });
      }}
      onBatchMoveToTab={async (targetTab) => {
        const updates = selectedLeadIds.map(id => ({ id, changes: { sheetTab: targetTab } }));
        await batchUpdateCloudLeads(updates);
        setLocalEdits(prev => {
          const next = { ...prev };
          selectedLeadIds.forEach(id => {
            next[id] = { ...(next[id] || {}), sheetTab: targetTab };
          });
          return next;
        });
      }}
      onBatchCreateTabAndMove={async (newTabName) => {
        if (leadCategoryView === 'reclutas') {
          const nextRecTabs = Array.from(new Set([...recCustomTabs, newTabName]));
          setRecCustomTabs(nextRecTabs);
          try { localStorage.setItem(LS_REC_CUSTOM_TABS, JSON.stringify(nextRecTabs)); } catch {}
        } else {
          await addCloudTab(newTabName);
          if (!sheetTabs.includes(newTabName)) {
            setSheetTabs(prev => [...prev, newTabName]);
          }
        }
        const updates = selectedLeadIds.map(id => ({ id, changes: { sheetTab: newTabName } }));
        await batchUpdateCloudLeads(updates);
        setLocalEdits(prev => {
          const next = { ...prev };
          selectedLeadIds.forEach(id => {
            next[id] = { ...(next[id] || {}), sheetTab: newTabName };
          });
          return next;
        });
        setActiveTab(newTabName);
      }}
      onBatchChangeView={async (targetView, targetTab) => {
        const newTipo = targetView === 'reclutas' ? 'rec' : 'cliente';
        const updates = selectedLeadIds.map(id => ({ id, changes: { tipoLead: newTipo, sheetTab: targetTab } }));
        await batchUpdateCloudLeads(updates);
        selectedLeadIds.forEach(id => {
          const target = leads.find(l => l.id === id);
          if (target) {
            onUpdateLead({ ...target, tipoLead: newTipo, sheetTab: targetTab });
          }
        });
        setLocalEdits(prev => {
          const next = { ...prev };
          selectedLeadIds.forEach(id => {
            next[id] = { ...(next[id] || {}), tipoLead: newTipo, sheetTab: targetTab };
          });
          return next;
        });
      }}
      onBatchDeleteLeads={async () => {
        await Promise.all(selectedLeadIds.map((id) => deleteCloudLead(id)));
        selectedLeadIds.forEach((id) => onDeleteLead(id));
        setSelectedLeadIds([]);
      }}
      onClearSelection={() => setSelectedLeadIds([])}
    />

    {/* Modal Agregar Lead Manualmente */}
    {isAddLeadModalOpen && (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 10000,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px'
        }}
        onClick={() => {
          setIsAddLeadModalOpen(false);
          setNewLeadApellido('');
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '420px',
            backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
            borderRadius: '16px',
            border: isDark ? '1px solid #334155' : '1px solid #CBD5E1',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35)',
            padding: '18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: isDark ? '#FFFFFF' : '#0F172A' }}>
              Agregar Lead
            </h3>
            <button
              type="button"
              onClick={() => {
                setIsAddLeadModalOpen(false);
                setNewLeadApellido('');
              }}
              style={{
                border: 'none',
                background: isDark ? '#334155' : '#E2E8F0',
                color: isDark ? '#CBD5E1' : '#475569',
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontWeight: 700
              }}
              title="Cerrar"
            >
              ✕
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <input
              type="text"
              placeholder="Nombre *"
              value={newLeadNombre}
              onChange={(e) => setNewLeadNombre(e.target.value)}
              style={{
                width: '100%',
                minWidth: 0,
                padding: '10px 12px',
                borderRadius: '10px',
                border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
                background: isDark ? '#1E293B' : '#F8FAFC',
                color: isDark ? '#F1F5F9' : '#0F172A',
                fontSize: '0.88rem',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
            <input
              type="text"
              placeholder="Apellido"
              value={newLeadApellido}
              onChange={(e) => setNewLeadApellido(e.target.value)}
              style={{
                width: '100%',
                minWidth: 0,
                padding: '10px 12px',
                borderRadius: '10px',
                border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
                background: isDark ? '#1E293B' : '#F8FAFC',
                color: isDark ? '#F1F5F9' : '#0F172A',
                fontSize: '0.88rem',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>
          <input
            type="tel"
            placeholder="Celular / WhatsApp *"
            value={newLeadCelular}
            onChange={(e) => setNewLeadCelular(e.target.value)}
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
              background: isDark ? '#1E293B' : '#F8FAFC',
              color: isDark ? '#F1F5F9' : '#0F172A',
              fontSize: '0.88rem',
              outline: 'none'
            }}
          />
          <input
            type="text"
            placeholder="Distrito"
            value={newLeadDistrito}
            onChange={(e) => setNewLeadDistrito(e.target.value)}
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
              background: isDark ? '#1E293B' : '#F8FAFC',
              color: isDark ? '#F1F5F9' : '#0F172A',
              fontSize: '0.88rem',
              outline: 'none'
            }}
          />
          <textarea
            placeholder="Observaciones"
            rows={2}
            value={newLeadObs}
            onChange={(e) => setNewLeadObs(e.target.value)}
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
              background: isDark ? '#1E293B' : '#F8FAFC',
              color: isDark ? '#F1F5F9' : '#0F172A',
              fontSize: '0.88rem',
              outline: 'none',
              resize: 'vertical'
            }}
          />

          {/* Tipo de Lead: Cliente Comercial vs Recluta */}
          <div style={{ display: 'flex', gap: '6px', background: isDark ? '#1E293B' : '#F1F5F9', padding: '4px', borderRadius: '10px', border: isDark ? '1px solid #334155' : '1px solid #CBD5E1' }}>
            <button
              type="button"
              onClick={() => {
                setNewLeadTipo('cliente');
                if (newLeadTabMode === 'existing') {
                  setNewLeadTargetTab(sheetTabs[0] || 'Prospecc');
                }
              }}
              style={{
                flex: 1,
                padding: '7px 8px',
                borderRadius: '7px',
                border: newLeadTipo === 'cliente' ? '1.5px solid #60A5FA' : '1.5px solid transparent',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: newLeadTipo === 'cliente' ? '#004D99' : 'transparent',
                color: newLeadTipo === 'cliente' ? '#FFFFFF' : (isDark ? '#94A3B8' : '#64748B'),
                transition: 'all 0.15s ease'
              }}
            >
              👥 Cliente
            </button>
            <button
              type="button"
              onClick={() => {
                setNewLeadTipo('rec');
                if (newLeadTabMode === 'existing') {
                  setNewLeadTargetTab(DEFAULT_REC_TABS[0]);
                }
              }}
              style={{
                flex: 1,
                padding: '7px 8px',
                borderRadius: '7px',
                border: newLeadTipo === 'rec' ? '1.5px solid #34D399' : '1.5px solid transparent',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: newLeadTipo === 'rec' ? '#065F46' : 'transparent',
                color: newLeadTipo === 'rec' ? '#FFFFFF' : (isDark ? '#94A3B8' : '#64748B'),
                transition: 'all 0.15s ease'
              }}
            >
              🎯 Recluta
            </button>
          </div>

          {/* Elegir o crear pestaña */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div style={{ display: 'flex', gap: '4px', background: isDark ? '#1E293B' : '#F1F5F9', padding: '3px', borderRadius: '8px' }}>
              <button
                type="button"
                onClick={() => setNewLeadTabMode('existing')}
                style={{
                  flex: 1,
                  padding: '6px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: newLeadTabMode === 'existing' ? (isDark ? '#0F172A' : '#FFFFFF') : 'transparent',
                  color: newLeadTabMode === 'existing' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B')
                }}
              >
                Elegir pestaña
              </button>
              <button
                type="button"
                onClick={() => setNewLeadTabMode('new')}
                style={{
                  flex: 1,
                  padding: '6px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: newLeadTabMode === 'new' ? (isDark ? '#0F172A' : '#FFFFFF') : 'transparent',
                  color: newLeadTabMode === 'new' ? (isDark ? '#60A5FA' : '#004D99') : (isDark ? '#94A3B8' : '#64748B')
                }}
              >
                Crear pestaña
              </button>
            </div>

            {newLeadTabMode === 'existing' ? (
              <select
                value={newLeadTargetTab}
                onChange={(e) => setNewLeadTargetTab(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
                  background: isDark ? '#1E293B' : '#F8FAFC',
                  color: isDark ? '#F1F5F9' : '#0F172A',
                  fontSize: '0.88rem',
                  outline: 'none',
                  fontWeight: 600
                }}
              >
                {(newLeadTipo === 'rec'
                  ? allRecTabs
                  : sheetTabs.filter((t) => t !== 'simul' || userProfile?.role === 'ultra_admin' || currentUser?.email === 'mipropiadinastia@gmail.com')
                ).map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="Nombre de la nueva pestaña *"
                value={newLeadCustomTab}
                onChange={(e) => setNewLeadCustomTab(e.target.value)}
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: isDark ? '1.5px solid #334155' : '1.5px solid #CBD5E1',
                  background: isDark ? '#1E293B' : '#F8FAFC',
                  color: isDark ? '#F1F5F9' : '#0F172A',
                  fontSize: '0.88rem',
                  outline: 'none'
                }}
              />
            )}
          </div>

          <button
            type="button"
            disabled={isSavingNewLead || !newLeadNombre.trim() || !newLeadCelular.trim() || (newLeadTabMode === 'new' && !newLeadCustomTab.trim())}
            onClick={async () => {
              setIsSavingNewLead(true);
              try {
                let targetTab = newLeadTargetTab;
                if (newLeadTabMode === 'new') {
                  targetTab = newLeadCustomTab.trim();
                  if (newLeadTipo === 'cliente') {
                    await addCloudTab(targetTab);
                    if (!sheetTabs.includes(targetTab)) {
                      setSheetTabs(prev => [...prev, targetTab]);
                    }
                  } else {
                    const nextRecTabs = Array.from(new Set([...recCustomTabs, targetTab]));
                    setRecCustomTabs(nextRecTabs);
                    try { localStorage.setItem(LS_REC_CUSTOM_TABS, JSON.stringify(nextRecTabs)); } catch {}
                  }
                }
                const newId = `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                const isUltraAdmin = Boolean(
                  userProfile?.role === 'ultra_admin' ||
                  currentUser?.email === 'mipropiadinastia@gmail.com'
                );
                const isPrivileged = userProfile?.role === 'superadmin' || isUltraAdmin;
                const repName = !isPrivileged
                  ? (userProfile?.assignedRepName || userProfile?.displayName || 'Jangel')
                  : (selectedRep && selectedRep !== 'ALL'
                      ? selectedRep
                      : (userProfile?.assignedRepName && userProfile.assignedRepName !== 'ALL'
                          ? userProfile.assignedRepName
                          : (userProfile?.displayName || 'Jangel')));
                const cleanFirst = newLeadNombre.trim();
                const cleanLast = newLeadApellido.trim();
                const newLeadObj: LeadData = {
                  id: newId,
                  nivelPreocupacion: '',
                  conocimientoDano: '',
                  edadHijos: '',
                  preguntaCondicional: '',
                  respuestaCondicional: '',
                  interesSolucion: '',
                  firstName: cleanFirst,
                  apellido: cleanLast,
                  nombreMadre: [cleanFirst, cleanLast].filter(Boolean).join(' '),
                  celular: newLeadCelular.trim(),
                  distrito: newLeadDistrito.trim(),
                  observaciones: newLeadObs.trim(),
                  estadoCrm: 'nuevo',
                  tipoLead: newLeadTipo,
                  sheetTab: targetTab,
                  assignedRep: repName,
                  salesRep: repName,
                  createdByUid: currentUser?.uid || '',
                  timestamp: new Date().toISOString()
                } as LeadData;
                await saveCloudLead(newLeadObj);
                onUpdateLead(newLeadObj);
                const targetCategory = newLeadTipo === 'rec' ? 'reclutas' : 'clientes';
                if (leadCategoryView !== targetCategory) {
                  setLeadCategoryView(targetCategory);
                  try { localStorage.setItem(LS_LEAD_CATEGORY_VIEW, targetCategory); } catch {}
                }
                setActiveTab(targetTab);
                setNewLeadNombre('');
                setNewLeadApellido('');
                setNewLeadCelular('');
                setNewLeadDistrito('');
                setNewLeadObs('');
                setNewLeadCustomTab('');
                setIsAddLeadModalOpen(false);
              } catch (err) {
                console.error(err);
                const msg = err instanceof Error ? err.message : String(err);
                alert(`Error al guardar el lead: ${msg}`);
              } finally {
                setIsSavingNewLead(false);
              }
            }}
            style={{
              padding: '11px',
              borderRadius: '10px',
              border: 'none',
              background: leadCategoryView === 'reclutas' ? '#065F46' : '#004D99',
              color: '#FFFFFF',
              fontWeight: 700,
              fontSize: '0.88rem',
              cursor: 'pointer'
            }}
          >
            {isSavingNewLead ? 'Guardando...' : 'Guardar Lead'}
          </button>
        </div>
      </div>
    )}

    {/* Modal de Importación de Contactos (Google, Móvil, vCard / iOS) */}
    <ImportContactsModal
      isOpen={isImportModalOpen}
      onClose={() => setIsImportModalOpen(false)}
      currentTab={activeTab === '__ALL__' ? 'Expo M (JA)' : activeTab}
      sheetTabs={sheetTabs.filter((t) => t !== 'simul' || userProfile?.role === 'ultra_admin' || currentUser?.email === 'mipropiadinastia@gmail.com')}
      availableTabs={sheetTabs.filter((t) => t !== 'simul' || userProfile?.role === 'ultra_admin' || currentUser?.email === 'mipropiadinastia@gmail.com')}
      isDark={isDark}
      onImportLeads={async (newLeads) => {
        const targetTab = activeTab === '__ALL__' ? 'Expo M (JA)' : activeTab;
        const isUltraAdmin = Boolean(
          userProfile?.role === 'ultra_admin' ||
          currentUser?.email === 'mipropiadinastia@gmail.com'
        );
        const isPrivileged = userProfile?.role === 'superadmin' || isUltraAdmin;
        const importRepName = !isPrivileged
          ? (userProfile?.assignedRepName || userProfile?.displayName || 'Jangel')
          : (selectedRep && selectedRep !== 'ALL'
              ? selectedRep
              : (userProfile?.assignedRepName && userProfile.assignedRepName !== 'ALL'
                  ? userProfile.assignedRepName
                  : (userProfile?.displayName || 'Jangel')));
        const leadsToSave: LeadData[] = newLeads.map(l => ({
          ...l,
          sheetTab: targetTab,
          tipoLead: 'cli',
          assignedRep: importRepName,
          salesRep: importRepName,
          createdByUid: currentUser?.uid || ''
        } as LeadData));
        await batchCreateCloudLeads(leadsToSave);
        leadsToSave.forEach(l => {
          onUpdateLead(l);
        });
      }}
    />

    {/* Botón Flotante Vitality para volver al Hub Central */}
    <FloatingHubHomeButton position="bottom-right" />

    {/* Modal de Vinculación de Número Principal WhatsApp Web por Sesión */}
    <WhatsAppAccountModal
      isOpen={isWaAccountModalOpen}
      onClose={() => setIsWaAccountModalOpen(false)}
      userProfile={userProfile}
      currentWhatsAppNumber={effectiveWhatsAppNumber}
      currentWhatsAppDisplay={effectiveWhatsAppDisplay}
      detectedExtensionNumber={waLiveTopbar.connectedNumber}
      waConnected={waLiveTopbar.waConnected}
      extensionInstalled={waLiveTopbar.extInstalled}
      isDark={isDark}
      onSaveNumber={updateMyWhatsAppNumber}
    />

    <PortalModal
      isOpen={isPortalOpen && isPortalAuthorized}
      onClose={() => setIsPortalOpen(false)}
      currentUser={currentUser}
      userProfile={userProfile}
      sheetTabs={sheetTabs}
      leads={leads}
      selectedRep={selectedRep}
      onSelectRep={handleSelectRep}
      onSelectTab={(tab) => setActiveTab(tab)}
      onBatchCreateLeads={async (newLeads) => {
        await batchCreateCloudLeads(newLeads);
        newLeads.forEach(nl => onUpdateLead(nl));
      }}
      onBatchUpdateLeads={async (updates) => {
        await batchUpdateCloudLeads(updates);
        setLocalEdits(prev => {
          const next = { ...prev };
          updates.forEach(u => {
            next[u.id] = { ...(next[u.id] || {}), ...u.changes };
          });
          return next;
        });
        updates.forEach(u => {
          const target = leads.find(l => l.id === u.id);
          if (target) {
            onUpdateLead({ ...target, ...u.changes });
          }
        });
      }}
      isDark={isDark}
    />
  </>
  );
};
