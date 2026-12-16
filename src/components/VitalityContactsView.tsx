'use client';

import React, { useMemo, useState, useEffect } from 'react';
import { LeadData } from '@/data/leadTypes';
import {
  AffixPosition,
  ContactFormatOptions,
  DuplicatePolicy,
  GoogleContactsApiError,
  SaveToGoogleProgress,
  SaveToGoogleResult,
  downloadGoogleContactsCSV,
  downloadIOSVCard,
  formatLeadForContacts,
  saveLeadsToGoogleContactsAPI
} from '@/services/contactsService';
import {
  VITALITY_GOOGLE_TOKEN_EVENT,
  getStoredAccessToken,
  refreshGoogleAccessToken
} from '@/services/authService';

interface VitalityContactsViewProps {
  isOpen?: boolean;
  onClose?: () => void;
  leads: LeadData[]; // Ya llega filtrado desde el Spread (pestaña + filtros + asesor + búsqueda)
  preselectedLeadIds?: string[];
  activeTab: string;
  isStandalone?: boolean;
  isDark?: boolean;
  currentUserEmail?: string | null;
  getMergedLead?: (lead: LeadData) => LeadData;
}

type DestinationView = 'google_api' | 'ios_vcard';

function getInitials(name: string): string {
  const clean = String(name || '')
    .replace(/[\[\]\(\)\-_]/g, ' ')
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'VC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export const VitalityContactsView: React.FC<VitalityContactsViewProps> = ({
  isOpen = true,
  onClose,
  leads,
  preselectedLeadIds = [],
  activeTab,
  isStandalone = true,
  isDark = false,
  currentUserEmail,
  getMergedLead
}) => {
  const [destinationView, setDestinationView] = useState<DestinationView>('google_api');
  const [tableSearch, setTableSearch] = useState<string>('');

  // Configuración de prefijo / sufijo y formato
  const [affixPosition, setAffixPosition] = useState<AffixPosition>('prefix');
  const [prefix, setPrefix] = useState<string>('');
  const [suffix, setSuffix] = useState<string>('');
  const [labelName, setLabelName] = useState<string>('');
  const [includeOrgInVCard, setIncludeOrgInVCard] = useState<boolean>(true);
  const [duplicatePolicy, setDuplicatePolicy] = useState<DuplicatePolicy>('skip');

  // Selección de leads y contacto enfocado en la vista previa derecha
  const [excludedLeadIds, setExcludedLeadIds] = useState<Set<string>>(new Set());
  const [previewLeadId, setPreviewLeadId] = useState<string | null>(null);

  // Estado de ejecución de People API
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isRenewingToken, setIsRenewingToken] = useState<boolean>(false);
  const [progress, setProgress] = useState<SaveToGoogleProgress | null>(null);
  const [saveResult, setSaveResult] = useState<SaveToGoogleResult | null>(null);
  const [apiError, setApiError] = useState<{ message: string; needsAuthRefresh: boolean } | null>(null);
  const [iosDownloadDone, setIosDownloadDone] = useState<boolean>(false);
  const [hasToken, setHasToken] = useState<boolean>(() => !!getStoredAccessToken());

  const tabLeads = useMemo(() => {
    return getMergedLead ? leads.map((l) => getMergedLead(l)) : leads;
  }, [leads, getMergedLead]);

  // Sincronizar pestaña activa, etiqueta y preselección del Spread cada vez que cambian
  useEffect(() => {
    if (!isOpen && !isStandalone) return;
    const defaultLabel = activeTab === '__ALL__' || !activeTab ? 'Vitality CRM' : activeTab;
    setLabelName(defaultLabel);

    if (preselectedLeadIds && preselectedLeadIds.length > 0) {
      const preSet = new Set(preselectedLeadIds);
      const matchingInView = tabLeads.filter((l) => preSet.has(l.id));
      if (matchingInView.length > 0) {
        setExcludedLeadIds(new Set(tabLeads.filter((l) => !preSet.has(l.id)).map((l) => l.id)));
      } else {
        setExcludedLeadIds(new Set());
      }
    } else {
      setExcludedLeadIds(new Set());
    }

    setPreviewLeadId(null);
    setTableSearch('');
    setSaveResult(null);
    setProgress(null);
    setApiError(null);
    setIosDownloadDone(false);
    setHasToken(!!getStoredAccessToken());
  }, [isOpen, isStandalone, activeTab, preselectedLeadIds, tabLeads.length]);

  useEffect(() => {
    const syncTokenState = () => setHasToken(!!getStoredAccessToken());
    window.addEventListener(VITALITY_GOOGLE_TOKEN_EVENT, syncTokenState);
    return () => window.removeEventListener(VITALITY_GOOGLE_TOKEN_EVENT, syncTokenState);
  }, []);

  const activeLeads = useMemo(
    () => tabLeads.filter((l) => !excludedLeadIds.has(l.id)),
    [tabLeads, excludedLeadIds]
  );

  const effectiveTabLabel = activeTab === '__ALL__' || !activeTab ? 'Vitality' : activeTab;

  const formatOptions: ContactFormatOptions = useMemo(
    () => ({
      affixPosition,
      prefix,
      suffix,
      titleCase: true,
      formatPeruPhone: true,
      includeNotes: true,
      labelName: labelName.trim() || (activeTab === '__ALL__' || !activeTab ? 'Vitality CRM' : activeTab),
      includeOrgInVCard
    }),
    [affixPosition, prefix, suffix, labelName, activeTab, includeOrgInVCard]
  );

  const formattedPreviewList = useMemo(
    () => tabLeads.map((lead) => ({ lead, formatted: formatLeadForContacts(lead, formatOptions) })),
    [tabLeads, formatOptions]
  );

  const visibleTableItems = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return formattedPreviewList;
    const digits = q.replace(/\D/g, '');
    return formattedPreviewList.filter(({ lead, formatted }) => {
      const matchName =
        formatted.displayName.toLowerCase().includes(q) ||
        String(lead.nombreMadre || '').toLowerCase().includes(q);
      const matchPhone =
        (digits.length >= 3 && String(lead.celular || '').replace(/\D/g, '').includes(digits)) ||
        formatted.phoneFormatted.toLowerCase().includes(q);
      const matchDist = String(lead.distrito || '').toLowerCase().includes(q);
      const matchObs =
        String(lead.observaciones || '').toLowerCase().includes(q) ||
        String(lead.obserCalls || '').toLowerCase().includes(q) ||
        String(lead.gestCall || '').toLowerCase().includes(q);
      const matchEstado = String(lead.estadoCrm || '').toLowerCase().includes(q);
      const matchRep = String(lead.salesRep || '').toLowerCase().includes(q);
      return matchName || matchPhone || matchDist || matchObs || matchEstado || matchRep;
    });
  }, [formattedPreviewList, tableSearch]);

  const selectedFormattedList = useMemo(
    () => formattedPreviewList.filter(({ lead }) => !excludedLeadIds.has(lead.id)),
    [formattedPreviewList, excludedLeadIds]
  );

  const previewSourceList =
    selectedFormattedList.length > 0 ? selectedFormattedList : formattedPreviewList;

  const currentPreviewIndex = useMemo(() => {
    if (previewSourceList.length === 0) return -1;
    if (previewLeadId) {
      const idx = previewSourceList.findIndex((item) => item.lead.id === previewLeadId);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [previewSourceList, previewLeadId]);

  const currentPreviewItem =
    currentPreviewIndex >= 0 ? previewSourceList[currentPreviewIndex] : null;

  const handlePositionChange = (nextPos: AffixPosition) => {
    if (nextPos === 'suffix' && !suffix.trim() && prefix.trim()) {
      setSuffix(prefix.trim());
    } else if (nextPos === 'prefix' && !prefix.trim() && suffix.trim()) {
      setPrefix(suffix.trim());
    }
    setAffixPosition(nextPos);
  };

  const toggleLeadSelection = (id: string) => {
    setExcludedLeadIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (excludedLeadIds.size === 0) {
      setExcludedLeadIds(new Set(tabLeads.map((l) => l.id)));
    } else {
      setExcludedLeadIds(new Set());
    }
  };

  const stepPreview = (delta: number) => {
    if (previewSourceList.length === 0) return;
    const nextIdx =
      (currentPreviewIndex + delta + previewSourceList.length) % previewSourceList.length;
    setPreviewLeadId(previewSourceList[nextIdx].lead.id);
  };

  const executeSaveToGoogleAPI = async (overrideToken?: string) => {
    if (activeLeads.length === 0) return;

    const token = overrideToken || getStoredAccessToken();
    if (!token) {
      // Si el usuario ya tiene sesión Google iniciada, intentar renovar silenciosamente con login_hint
      if (currentUserEmail) {
        await handleRenewGooglePermissionAndRetry(false);
        return;
      }
      setApiError({
        message:
          'No hay un token de Google activo en esta sesión. Haz clic en "Renovar permiso de Google" para habilitar el guardado directo.',
        needsAuthRefresh: true
      });
      return;
    }

    setIsSaving(true);
    setApiError(null);
    setSaveResult(null);
    setProgress({
      processed: 0,
      total: activeLeads.length,
      created: 0,
      skipped: 0,
      labeledExisting: 0,
      failed: 0,
      currentName: 'Preparando etiqueta y verificando duplicados...'
    });

    try {
      const result = await saveLeadsToGoogleContactsAPI(
        activeLeads,
        token,
        formatOptions,
        duplicatePolicy,
        (prog) => setProgress(prog)
      );
      setSaveResult(result);
    } catch (err: any) {
      const needsRefresh =
        err instanceof GoogleContactsApiError &&
        (err.code === 'UNAUTHORIZED' || err.code === 'INSUFFICIENT_SCOPE');
      setApiError({
        message: err?.message || 'Error guardando contactos en Google People API.',
        needsAuthRefresh: needsRefresh
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRenewGooglePermissionAndRetry = async (forceConsent = true) => {
    setIsRenewingToken(true);
    setApiError(null);
    try {
      const newToken = await refreshGoogleAccessToken(forceConsent);
      if (!newToken) {
        setApiError({
          message: 'Google no devolvió un token de acceso válido. Intenta nuevamente.',
          needsAuthRefresh: true
        });
        return;
      }
      setHasToken(true);
      await executeSaveToGoogleAPI(newToken);
    } catch (err: any) {
      setApiError({
        message: err?.message || 'No se pudo renovar el permiso de Google.',
        needsAuthRefresh: true
      });
    } finally {
      setIsRenewingToken(false);
    }
  };

  const handleDownloadIOS = () => {
    if (activeLeads.length === 0) return;
    downloadIOSVCard(activeLeads, formatOptions);
    setIosDownloadDone(true);
  };

  const handleDownloadBackupCSV = () => {
    if (activeLeads.length === 0) return;
    downloadGoogleContactsCSV(activeLeads, formatOptions);
  };

  if (!isOpen && !isStandalone) return null;

  const progressPct =
    progress && progress.total > 0
      ? Math.round((progress.processed / progress.total) * 100)
      : 0;

  const duplicatePolicyLabel =
    duplicatePolicy === 'skip'
      ? 'Omitir duplicado'
      : duplicatePolicy === 'label_only'
      ? `Solo etiquetar "${formatOptions.labelName}"`
      : 'Crear de todos modos';

  const bgMain = isDark ? '#0B1120' : '#F8FAFC';
  const bgCard = isDark ? '#111827' : '#FFFFFF';
  const bgSubtle = isDark ? '#1E293B' : '#F8FAFC';
  const borderCol = isDark ? '#1E293B' : '#E2E8F0';
  const textMain = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#475569';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        height: '100%',
        background: bgMain,
        overflow: 'hidden',
        color: textMain
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          padding: '10px 18px',
          background: 'linear-gradient(135deg, #002244 0%, #003B73 55%, #0F172A 100%)',
          color: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '9px',
              background: 'linear-gradient(135deg, #0284C7 0%, #2563EB 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(37, 99, 235, 0.35)'
            }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M19 8v6" />
              <path d="M22 11h-6" />
            </svg>
          </div>
          <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: '#FFFFFF' }}>
            Guardar Contactos
          </h2>
          <span
            style={{
              background: 'rgba(16, 185, 129, 0.22)',
              border: '1px solid rgba(52, 211, 153, 0.45)',
              color: '#A7F3D0',
              fontSize: '0.72rem',
              fontWeight: 800,
              padding: '2px 9px',
              borderRadius: '999px'
            }}
          >
            ✓ {activeLeads.length} seleccionados
          </span>
        </div>

        {/* Selector de Destino */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => setDestinationView('google_api')}
            style={{
              border: destinationView === 'google_api' ? '1px solid #60A5FA' : '1px solid rgba(255,255,255,0.18)',
              background: destinationView === 'google_api' ? '#2563EB' : 'rgba(255,255,255,0.08)',
              color: '#FFFFFF',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <span>Google Contacts (API directa)</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => setDestinationView('ios_vcard')}
            style={{
              border: destinationView === 'ios_vcard' ? '1px solid #94A3B8' : '1px solid rgba(255,255,255,0.18)',
              background: destinationView === 'ios_vcard' ? '#334155' : 'rgba(255,255,255,0.08)',
              color: '#FFFFFF',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <span>iOS / iPhone / iCloud (vCard .vcf)</span>
          </button>

          {!isStandalone && onClose && (
            <button
              type="button"
              disabled={isSaving}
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
              aria-label="Cerrar"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 350px',
          gap: '14px',
          padding: '12px 14px',
          overflow: 'hidden'
        }}
      >
        {/* LEFT COLUMN */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            minHeight: 0,
            overflow: 'hidden'
          }}
        >
          {/* 1. Controles de Etiqueta y Formato del Nombre */}
          <div
            style={{
              background: bgCard,
              border: `1px solid ${borderCol}`,
              borderRadius: '12px',
              padding: '11px 14px',
              display: 'grid',
              gridTemplateColumns: 'minmax(150px, 210px) auto minmax(170px, 1fr)',
              gap: '10px',
              alignItems: 'end',
              flexShrink: 0
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: textMuted, marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Etiqueta / Grupo en Contactos
              </label>
              <input
                type="text"
                value={labelName}
                onChange={(e) => setLabelName(e.target.value)}
                disabled={isSaving}
                placeholder={`Ej: ${effectiveTabLabel}`}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: textMain,
                  background: isDark ? '#1E293B' : '#FFFFFF'
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: textMuted, marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Formato del nombre
              </label>
              <div
                style={{
                  display: 'inline-flex',
                  background: isDark ? '#1E293B' : '#F1F5F9',
                  padding: '3px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCol}`,
                  gap: '2px'
                }}
              >
                {(
                  [
                    { key: 'prefix', label: 'Prefijo' },
                    { key: 'suffix', label: 'Sufijo' },
                    { key: 'both', label: 'Ambos' },
                    { key: 'none', label: 'Sin texto' }
                  ] as Array<{ key: AffixPosition; label: string }>
                ).map((opt) => {
                  const active = affixPosition === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={isSaving}
                      onClick={() => handlePositionChange(opt.key)}
                      style={{
                        border: 'none',
                        padding: '5px 9px',
                        borderRadius: '6px',
                        fontSize: '0.73rem',
                        fontWeight: 700,
                        cursor: isSaving ? 'not-allowed' : 'pointer',
                        background: active ? '#2563EB' : 'transparent',
                        color: active ? '#FFFFFF' : textMuted
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {affixPosition !== 'none' ? (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: affixPosition === 'both' ? '1fr 1fr' : '1fr',
                  gap: '8px'
                }}
              >
                {(affixPosition === 'prefix' || affixPosition === 'both') && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: isDark ? '#60A5FA' : '#1D4ED8', marginBottom: '4px', textTransform: 'uppercase' }}>
                      Prefijo
                    </label>
                    <input
                      type="text"
                      value={prefix}
                      onChange={(e) => setPrefix(e.target.value)}
                      disabled={isSaving}
                      placeholder={`Ej: [${effectiveTabLabel}] o RP -`}
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1.5px solid #93C5FD',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        color: textMain,
                        background: isDark ? '#1E293B' : '#F8FAFF'
                      }}
                    />
                  </div>
                )}
                {(affixPosition === 'suffix' || affixPosition === 'both') && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: isDark ? '#C084FC' : '#7C3AED', marginBottom: '4px', textTransform: 'uppercase' }}>
                      Sufijo
                    </label>
                    <input
                      type="text"
                      value={suffix}
                      onChange={(e) => setSuffix(e.target.value)}
                      disabled={isSaving}
                      placeholder={`Ej: - ${effectiveTabLabel} o (Vitality)`}
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1.5px solid #C4B5FD',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        color: textMain,
                        background: isDark ? '#1E293B' : '#FAF5FF'
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div />
            )}
          </div>

          {/* 2. Spread Table Preview (sincronizada con la pestaña y filtros de VitalityAdmin) */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              background: bgCard,
              border: `1px solid ${borderCol}`,
              borderRadius: '12px',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden'
            }}
          >
            <div
              style={{
                padding: '8px 12px',
                borderBottom: `1px solid ${borderCol}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap',
                background: bgSubtle,
                flexShrink: 0
              }}
            >
              <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
                <input
                  type="text"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Buscar por nombre, celular, distrito, asesor, observación o estado..."
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                    fontSize: '0.78rem',
                    color: textMain,
                    background: isDark ? '#0F172A' : '#FFFFFF'
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '0.74rem', color: textMuted, fontWeight: 600 }}>
                  {visibleTableItems.length} fila(s)
                </span>
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  disabled={isSaving || tabLeads.length === 0}
                  style={{
                    background: isDark ? '#1E293B' : '#FFFFFF',
                    border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                    borderRadius: '7px',
                    padding: '5px 10px',
                    color: isDark ? '#60A5FA' : '#2563EB',
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {excludedLeadIds.size === 0 ? 'Deseleccionar todos' : `Seleccionar todos (${tabLeads.length})`}
                </button>
              </div>
            </div>

            <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
              {visibleTableItems.length === 0 ? (
                <div style={{ padding: '28px', textAlign: 'center', color: textMuted, fontSize: '0.82rem' }}>
                  No hay leads para mostrar con la pestaña y filtros activos.
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                  <thead>
                    <tr style={{ position: 'sticky', top: 0, zIndex: 2, background: isDark ? '#1E293B' : '#F1F5F9', borderBottom: `1px solid ${borderCol}` }}>
                      <th style={{ padding: '8px 8px', textAlign: 'center', width: '34px' }}>
                        <input
                          type="checkbox"
                          checked={tabLeads.length > 0 && excludedLeadIds.size === 0}
                          onChange={toggleSelectAll}
                          disabled={isSaving}
                        />
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '175px', whiteSpace: 'nowrap' }}>
                        Nombre
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '135px', whiteSpace: 'nowrap' }}>
                        Celular / WhatsApp
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, color: isDark ? '#93C5FD' : '#1E40AF', minWidth: '130px', whiteSpace: 'nowrap' }}>
                        Gestión Call
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, color: isDark ? '#93C5FD' : '#1E40AF', minWidth: '170px', whiteSpace: 'nowrap' }}>
                        Obs Calls
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '110px', whiteSpace: 'nowrap' }}>
                        Distrito
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '170px', whiteSpace: 'nowrap' }}>
                        Obs Lead
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '100px', whiteSpace: 'nowrap' }}>
                        Estado CRM
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '90px', whiteSpace: 'nowrap' }}>
                        Asesor
                      </th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 800, minWidth: '110px', whiteSpace: 'nowrap' }}>
                        Fecha
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTableItems.map(({ lead, formatted }) => {
                      const isChecked = !excludedLeadIds.has(lead.id);
                      const isPreviewed = currentPreviewItem?.lead.id === lead.id;
                      return (
                        <tr
                          key={lead.id}
                          onClick={() => setPreviewLeadId(lead.id)}
                          style={{
                            borderBottom: `1px solid ${borderCol}`,
                            background: isPreviewed
                              ? (isDark ? 'rgba(37, 99, 235, 0.18)' : '#EFF6FF')
                              : isChecked
                              ? bgCard
                              : bgSubtle,
                            opacity: isChecked ? 1 : 0.55,
                            cursor: 'pointer'
                          }}
                        >
                          <td
                            style={{ padding: '7px 8px', textAlign: 'center' }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleLeadSelection(lead.id)}
                              disabled={isSaving}
                            />
                          </td>
                          <td style={{ padding: '7px 10px', fontWeight: 700, maxWidth: '210px' }}>
                            <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {formatted.displayName}
                            </div>
                          </td>
                          <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontWeight: 700, color: isDark ? '#34D399' : '#0F766E', whiteSpace: 'nowrap' }}>
                            {formatted.phoneFormatted || 'Sin celular'}
                          </td>
                          <td style={{ padding: '7px 10px', color: textMuted, maxWidth: '150px' }}>
                            <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {lead.gestCall || '—'}
                            </div>
                          </td>
                          <td style={{ padding: '7px 10px', color: textMuted, maxWidth: '190px' }}>
                            <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {lead.obserCalls || '—'}
                            </div>
                          </td>
                          <td style={{ padding: '7px 10px', color: textMuted, whiteSpace: 'nowrap' }}>
                            {lead.distrito || '—'}
                          </td>
                          <td style={{ padding: '7px 10px', color: textMuted, maxWidth: '190px' }}>
                            <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {lead.observaciones || '—'}
                            </div>
                          </td>
                          <td style={{ padding: '7px 10px', whiteSpace: 'nowrap' }}>
                            {lead.estadoCrm ? (
                              <span
                                style={{
                                  fontSize: '0.68rem',
                                  fontWeight: 700,
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                  background: isDark ? 'rgba(139, 92, 246, 0.22)' : '#F3E8FF',
                                  color: isDark ? '#DDD6FE' : '#6B21A8'
                                }}
                              >
                                {lead.estadoCrm}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td style={{ padding: '7px 10px', color: textMuted, whiteSpace: 'nowrap', fontSize: '0.72rem' }}>
                            {lead.salesRep || '—'}
                          </td>
                          <td style={{ padding: '7px 10px', color: textMuted, whiteSpace: 'nowrap', fontSize: '0.7rem' }}>
                            {lead.timestamp ? String(lead.timestamp) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* 3. Footer de Acción */}
          <div
            style={{
              background: bgCard,
              border: `1px solid ${borderCol}`,
              borderRadius: '12px',
              padding: '11px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              flexShrink: 0
            }}
          >
            {destinationView === 'google_api' ? (
              <>
                {isSaving && progress && (
                  <div style={{ background: isDark ? '#1E3A8A33' : '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '10px 12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', fontWeight: 700, color: isDark ? '#93C5FD' : '#1E40AF', marginBottom: '5px' }}>
                      <span>Procesando {progress.processed} / {progress.total}: {progress.currentName}</span>
                      <span>{progressPct}%</span>
                    </div>
                    <div style={{ width: '100%', height: '7px', borderRadius: '999px', background: '#DBEAFE', overflow: 'hidden' }}>
                      <div style={{ width: `${progressPct}%`, height: '100%', background: 'linear-gradient(90deg, #2563EB, #0284C7)', transition: 'width 0.2s ease' }} />
                    </div>
                  </div>
                )}

                {apiError && (
                  <div
                    style={{
                      background: '#FEF2F2',
                      border: '1px solid #FECACA',
                      borderRadius: '8px',
                      padding: '9px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <span style={{ fontSize: '0.76rem', color: '#991B1B', fontWeight: 700 }}>
                      {apiError.message}
                    </span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      {apiError.needsAuthRefresh && (
                        <button
                          type="button"
                          disabled={isRenewingToken || isSaving}
                          onClick={() => handleRenewGooglePermissionAndRetry(true)}
                          style={{
                            background: '#2563EB',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '7px',
                            padding: '5px 10px',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          {isRenewingToken ? 'Renovando...' : 'Renovar permiso de Google'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleDownloadBackupCSV}
                        style={{
                          background: '#FFFFFF',
                          color: '#334155',
                          border: '1px solid #CBD5E1',
                          borderRadius: '7px',
                          padding: '5px 10px',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        Respaldo CSV
                      </button>
                    </div>
                  </div>
                )}

                {saveResult && (
                  <div
                    style={{
                      background: '#ECFDF5',
                      border: '1px solid #6EE7B7',
                      borderRadius: '8px',
                      padding: '9px 12px',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      color: '#065F46'
                    }}
                  >
                    ✅ Guardado completado en etiqueta "{saveResult.groupName}": {saveResult.created} creados, {saveResult.skipped} omitidos
                    {saveResult.labeledExisting > 0 ? `, ${saveResult.labeledExisting} etiquetados` : ''}
                    {saveResult.failed > 0 ? `, ${saveResult.failed} con error` : ''}.
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '5px 10px',
                        borderRadius: '8px',
                        background: hasToken ? '#ECFDF5' : '#FFFBEB',
                        border: `1px solid ${hasToken ? '#A7F3D0' : '#FDE68A'}`,
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        color: hasToken ? '#065F46' : '#92400E'
                      }}
                    >
                      <span
                        style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          background: hasToken ? '#10B981' : '#F59E0B',
                          display: 'inline-block'
                        }}
                      />
                      {hasToken
                        ? `Sesión Google activa${currentUserEmail ? ` (${currentUserEmail})` : ''}`
                        : currentUserEmail
                        ? `Cuenta ${currentUserEmail} (se renovará al guardar)`
                        : 'Conecta tu cuenta Google para guardar'}
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, color: textMuted }}>
                        Ya existe en Google:
                      </span>
                      <select
                        value={duplicatePolicy}
                        onChange={(e) => setDuplicatePolicy(e.target.value as DuplicatePolicy)}
                        disabled={isSaving}
                        style={{
                          padding: '5px 8px',
                          borderRadius: '7px',
                          border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          color: textMain,
                          background: isDark ? '#1E293B' : '#FFFFFF'
                        }}
                      >
                        <option value="skip">Omitir duplicado (Recomendado)</option>
                        <option value="label_only">No duplicar, solo agregar etiqueta "{formatOptions.labelName}"</option>
                        <option value="create_anyway">Crear contacto de todos modos</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      disabled={activeLeads.length === 0}
                      onClick={handleDownloadBackupCSV}
                      style={{
                        background: isDark ? '#1E293B' : '#FFFFFF',
                        color: textMuted,
                        border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                        borderRadius: '8px',
                        padding: '8px 11px',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        cursor: activeLeads.length === 0 ? 'not-allowed' : 'pointer'
                      }}
                    >
                      CSV
                    </button>
                    {!hasToken && (
                      <button
                        type="button"
                        disabled={isRenewingToken || isSaving}
                        onClick={() => handleRenewGooglePermissionAndRetry(true)}
                        style={{
                          background: '#EFF6FF',
                          color: '#1D4ED8',
                          border: '1px solid #BFDBFE',
                          borderRadius: '8px',
                          padding: '8px 12px',
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {isRenewingToken ? 'Conectando...' : 'Renovar permiso'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isSaving || activeLeads.length === 0}
                      onClick={() => executeSaveToGoogleAPI()}
                      style={{
                        background:
                          isSaving || activeLeads.length === 0
                            ? '#94A3B8'
                            : 'linear-gradient(135deg, #004D99 0%, #2563EB 100%)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9px',
                        padding: '8px 16px',
                        fontSize: '0.82rem',
                        fontWeight: 800,
                        cursor: isSaving || activeLeads.length === 0 ? 'not-allowed' : 'pointer',
                        boxShadow: '0 3px 10px rgba(37, 99, 235, 0.28)'
                      }}
                    >
                      {isSaving
                        ? 'Guardando en Google Contacts...'
                        : `Guardar ${activeLeads.length} en Google Contacts`}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '0.78rem', fontWeight: 700, color: textMain, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={includeOrgInVCard}
                      onChange={(e) => setIncludeOrgInVCard(e.target.checked)}
                    />
                    Guardar etiqueta "{formatOptions.labelName}" en el campo Empresa (iPhone / iCloud)
                  </label>
                  {iosDownloadDone && (
                    <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#059669' }}>
                      ✅ Archivo vCard (.vcf) con {activeLeads.length} contactos descargado. Ábrelo desde Archivos o AirDrop en tu iPhone/Mac.
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={activeLeads.length === 0}
                  onClick={handleDownloadIOS}
                  style={{
                    background:
                      activeLeads.length === 0
                        ? '#94A3B8'
                        : 'linear-gradient(135deg, #0F172A 0%, #334155 100%)',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '9px',
                    padding: '9px 16px',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    cursor: activeLeads.length === 0 ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px'
                  }}
                >
                  <span>Descargar vCard (.vcf) ({activeLeads.length})</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: VISTA PREVIA EN VIVO */}
        <div
          style={{
            background: bgCard,
            border: `1px solid ${borderCol}`,
            borderRadius: '14px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minHeight: 0
          }}
        >
          <div
            style={{
              padding: '10px 14px',
              borderBottom: `1px solid ${borderCol}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: bgSubtle,
              flexShrink: 0
            }}
          >
            <span style={{ fontSize: '0.8rem', fontWeight: 800 }}>Vista previa</span>
            {previewSourceList.length > 0 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => stepPreview(-1)}
                  style={{
                    border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                    background: bgCard,
                    borderRadius: '6px',
                    width: '24px',
                    height: '24px',
                    cursor: 'pointer',
                    fontWeight: 800,
                    color: textMain,
                    fontSize: '0.75rem'
                  }}
                  title="Contacto anterior"
                >
                  ‹
                </button>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: textMuted, minWidth: '44px', textAlign: 'center' }}>
                  {currentPreviewIndex + 1} / {previewSourceList.length}
                </span>
                <button
                  type="button"
                  onClick={() => stepPreview(1)}
                  style={{
                    border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                    background: bgCard,
                    borderRadius: '6px',
                    width: '24px',
                    height: '24px',
                    cursor: 'pointer',
                    fontWeight: 800,
                    color: textMain,
                    fontSize: '0.75rem'
                  }}
                  title="Siguiente contacto"
                >
                  ›
                </button>
              </div>
            )}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {!currentPreviewItem ? (
              <div style={{ padding: '40px 16px', textAlign: 'center', color: textMuted, fontSize: '0.8rem' }}>
                Selecciona una pestaña o un contacto de la tabla para ver cómo se guardará.
              </div>
            ) : (
              <>
                <div
                  style={{
                    borderRadius: '20px',
                    border: '2px solid #1E293B',
                    background: '#F8FAFC',
                    overflow: 'hidden',
                    boxShadow: '0 10px 28px rgba(15, 23, 42, 0.14)',
                    color: '#0F172A'
                  }}
                >
                  <div
                    style={{
                      background: '#002244',
                      color: '#E2E8F0',
                      padding: '6px 14px',
                      fontSize: '0.66rem',
                      fontWeight: 700,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}
                  >
                    <span>{destinationView === 'google_api' ? 'Google Contacts' : 'Contactos iOS'}</span>
                    <span style={{ color: '#93C5FD' }}>
                      {excludedLeadIds.has(currentPreviewItem.lead.id) ? 'No seleccionado' : 'Se guardará'}
                    </span>
                  </div>

                  <div
                    style={{
                      background: 'linear-gradient(180deg, #EFF6FF 0%, #FFFFFF 100%)',
                      padding: '16px 14px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      textAlign: 'center',
                      borderBottom: '1px solid #E2E8F0'
                    }}
                  >
                    <div
                      style={{
                        width: '58px',
                        height: '58px',
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, #004D99 0%, #2563EB 100%)',
                        color: '#FFFFFF',
                        fontSize: '1.2rem',
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 6px 16px rgba(0, 77, 153, 0.28)',
                        marginBottom: '8px'
                      }}
                    >
                      {getInitials(currentPreviewItem.formatted.displayName)}
                    </div>

                    <div style={{ fontSize: '0.96rem', fontWeight: 800, color: '#0F172A', lineHeight: 1.25, wordBreak: 'break-word' }}>
                      {currentPreviewItem.formatted.displayName}
                    </div>

                    <div style={{ marginTop: '7px', display: 'flex', gap: '5px', flexWrap: 'wrap', justifyContent: 'center' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          background: '#DBEAFE',
                          color: '#1D4ED8',
                          border: '1px solid #BFDBFE',
                          padding: '2px 9px',
                          borderRadius: '999px',
                          fontSize: '0.7rem',
                          fontWeight: 800
                        }}
                      >
                        🏷️ {formatOptions.labelName}
                      </span>
                      {currentPreviewItem.lead.estadoCrm && (
                        <span
                          style={{
                            background: '#F3E8FF',
                            color: '#6B21A8',
                            border: '1px solid #E9D5FF',
                            padding: '2px 8px',
                            borderRadius: '999px',
                            fontSize: '0.68rem',
                            fontWeight: 700
                          }}
                        >
                          {currentPreviewItem.lead.estadoCrm}
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '8px 10px' }}>
                      <div style={{ fontSize: '0.64rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                        Celular (Móvil)
                      </div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F766E', fontFamily: 'monospace', marginTop: '2px' }}>
                        {currentPreviewItem.formatted.phoneFormatted || 'Sin celular'}
                      </div>
                    </div>

                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '8px 10px' }}>
                      <div style={{ fontSize: '0.64rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                        {destinationView === 'ios_vcard' && includeOrgInVCard ? 'Empresa / Etiqueta' : 'Etiqueta / Grupo'}
                      </div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1E293B', marginTop: '2px' }}>
                        {formatOptions.labelName}
                      </div>
                    </div>

                    {currentPreviewItem.lead.distrito && (
                      <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '8px 10px' }}>
                        <div style={{ fontSize: '0.64rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                          Distrito
                        </div>
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1E293B', marginTop: '2px' }}>
                          {currentPreviewItem.lead.distrito}
                        </div>
                      </div>
                    )}

                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '8px 10px' }}>
                      <div style={{ fontSize: '0.64rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                        Notas guardadas
                      </div>
                      <div
                        style={{
                          fontSize: '0.74rem',
                          color: '#334155',
                          marginTop: '3px',
                          whiteSpace: 'pre-wrap',
                          lineHeight: 1.4,
                          maxHeight: '110px',
                          overflowY: 'auto'
                        }}
                      >
                        {currentPreviewItem.formatted.notes || 'Sin notas adicionales'}
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    background: bgSubtle,
                    border: `1px solid ${borderCol}`,
                    borderRadius: '10px',
                    padding: '10px 12px',
                    fontSize: '0.73rem',
                    color: textMuted,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Contactos a guardar:</span>
                    <strong style={{ color: textMain }}>{activeLeads.length}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Etiqueta:</span>
                    <strong style={{ color: isDark ? '#60A5FA' : '#1D4ED8' }}>{formatOptions.labelName}</strong>
                  </div>
                  {destinationView === 'google_api' && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Duplicados:</span>
                      <strong style={{ color: textMain }}>{duplicatePolicyLabel}</strong>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
