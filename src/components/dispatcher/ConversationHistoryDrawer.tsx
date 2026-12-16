'use client';

import React, { useEffect, useState } from 'react';
import {
  ConversationEntry,
  addContactConversationEntry,
  deleteContactConversationEntry,
  subscribeToContactConversations
} from '@/services/whatsappCampaigns';

interface ConversationHistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  phoneNormalized: string;
  phoneDisplay: string;
  leadName: string;
  leadId?: string;
  senderUid?: string;
  senderEmail?: string;
  senderName?: string;
  senderPhone?: string;
  isDark?: boolean;
}

const KPI_TAGS = [
  '',
  'Interesado',
  'Demo Agendada',
  'Pidió Info',
  'Llamar Luego',
  'No Responde',
  'Descartado'
];

export const ConversationHistoryDrawer: React.FC<ConversationHistoryDrawerProps> = ({
  isOpen,
  onClose,
  phoneNormalized,
  phoneDisplay,
  leadName,
  leadId,
  senderUid,
  senderEmail,
  senderName,
  senderPhone,
  isDark = false
}) => {
  const [entries, setEntries] = useState<ConversationEntry[]>([]);
  const [direction, setDirection] = useState<'inbound' | 'outbound' | 'note'>('inbound');
  const [text, setText] = useState<string>('');
  const [kpiTag, setKpiTag] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen || !phoneNormalized) return;
    const unsub = subscribeToContactConversations(phoneNormalized, setEntries);
    return () => unsub();
  }, [isOpen, phoneNormalized]);

  if (!isOpen) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setIsSaving(true);
    try {
      await addContactConversationEntry({
        phoneNormalized,
        leadId,
        leadName,
        direction,
        timestamp: Date.now(),
        channel: 'manual',
        text: text.trim(),
        senderUid,
        senderEmail,
        senderName,
        senderPhone,
        kpiTag: kpiTag || undefined
      });
      setText('');
      setKpiTag('');
    } finally {
      setIsSaving(false);
    }
  };

  const bg = isDark ? '#0F172A' : '#FFFFFF';
  const bgSubtle = isDark ? '#1E293B' : '#F8FAFC';
  const border = isDark ? '#334155' : '#E2E8F0';
  const textMain = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10020,
        background: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        justifyContent: 'flex-end'
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          height: '100%',
          background: bg,
          color: textMain,
          borderLeft: `1px solid ${border}`,
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '-12px 0 36px rgba(0,0,0,0.25)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 16px',
            background: 'linear-gradient(135deg, #002244 0%, #0F172A 100%)',
            color: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px'
          }}
        >
          <div>
            <div style={{ fontSize: '0.92rem', fontWeight: 800 }}>💬 {leadName || 'Contacto'}</div>
            <div style={{ fontSize: '0.72rem', color: '#93C5FD', fontFamily: 'monospace' }}>
              {phoneDisplay || `+${phoneNormalized}`} • {entries.length} registro(s)
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <a
              href={`https://wa.me/${phoneNormalized}`}
              target="_blank"
              rel="noreferrer"
              style={{
                background: '#10B981',
                color: '#FFFFFF',
                textDecoration: 'none',
                borderRadius: '7px',
                padding: '5px 10px',
                fontSize: '0.72rem',
                fontWeight: 800
              }}
            >
              Abrir WA
            </a>
            <button
              type="button"
              onClick={onClose}
              style={{
                border: 'none',
                background: 'rgba(255,255,255,0.14)',
                color: '#FFFFFF',
                width: '28px',
                height: '28px',
                borderRadius: '7px',
                cursor: 'pointer',
                fontWeight: 700
              }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Timeline */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px', background: bgSubtle }}>
          {entries.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '36px 16px', color: textMuted, fontSize: '0.8rem' }}>
              Aún no hay mensajes registrados en el historial canónico de este contacto. Los envíos de campaña y notas manuales aparecerán aquí de forma permanente.
            </div>
          ) : (
            entries.map((item) => {
              const isOut = item.direction === 'outbound';
              const isNote = item.direction === 'note';
              return (
                <div
                  key={item.id}
                  style={{
                    alignSelf: isNote ? 'stretch' : isOut ? 'flex-end' : 'flex-start',
                    maxWidth: isNote ? '100%' : '88%',
                    background: isNote
                      ? (isDark ? '#422006' : '#FEF3C7')
                      : isOut
                      ? (isDark ? '#064E3B' : '#DCFCE7')
                      : bg,
                    border: `1px solid ${isNote ? '#F59E0B' : isOut ? '#86EFAC' : border}`,
                    borderRadius: '11px',
                    padding: '9px 11px',
                    fontSize: '0.78rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <span style={{ fontSize: '0.67rem', fontWeight: 800, color: isNote ? '#B45309' : isOut ? '#059669' : '#2563EB' }}>
                      {isNote ? '📝 Nota interna' : isOut ? `↗ Enviado${item.senderName ? ` (${item.senderName})` : ''}` : '↙ Respuesta'}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '0.65rem', color: textMuted }}>
                        {new Date(item.timestamp).toLocaleString('es-PE', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteContactConversationEntry(item.id)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: textMuted,
                          cursor: 'pointer',
                          fontSize: '0.7rem',
                          padding: 0
                        }}
                        title="Eliminar registro"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>{item.text}</div>
                  {(item.campaignName || item.kpiTag) && (
                    <div style={{ marginTop: '6px', display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {item.campaignName && (
                        <span style={{ fontSize: '0.65rem', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: 'rgba(0,0,0,0.08)' }}>
                          {item.campaignName}
                        </span>
                      )}
                      {item.kpiTag && (
                        <span style={{ fontSize: '0.65rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', background: '#DBEAFE', color: '#1D4ED8' }}>
                          {item.kpiTag}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Quick Capture Form */}
        <form
          onSubmit={handleAdd}
          style={{
            padding: '12px 14px',
            borderTop: `1px solid ${border}`,
            background: bg,
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: '4px' }}>
              {(
                [
                  { k: 'inbound', l: '↙ Respuesta' },
                  { k: 'outbound', l: '↗ Enviado' },
                  { k: 'note', l: '📝 Nota' }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.k}
                  type="button"
                  onClick={() => setDirection(opt.k)}
                  style={{
                    border: direction === opt.k ? '1px solid #2563EB' : `1px solid ${border}`,
                    background: direction === opt.k ? '#2563EB' : 'transparent',
                    color: direction === opt.k ? '#FFFFFF' : textMuted,
                    borderRadius: '6px',
                    padding: '4px 8px',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {opt.l}
                </button>
              ))}
            </div>
            <select
              value={kpiTag}
              onChange={(e) => setKpiTag(e.target.value)}
              style={{
                padding: '4px 7px',
                borderRadius: '6px',
                border: `1px solid ${border}`,
                background: bg,
                color: textMain,
                fontSize: '0.7rem',
                fontWeight: 600
              }}
            >
              <option value="">Etiqueta KPI (opcional)</option>
              {KPI_TAGS.filter(Boolean).map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <textarea
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Registrar respuesta del cliente, seguimiento o nota..."
              style={{
                flex: 1,
                padding: '7px 10px',
                borderRadius: '8px',
                border: `1px solid ${border}`,
                background: bgSubtle,
                color: textMain,
                fontSize: '0.78rem',
                resize: 'none'
              }}
            />
            <button
              type="submit"
              disabled={isSaving || !text.trim()}
              style={{
                padding: '0 14px',
                borderRadius: '8px',
                border: 'none',
                background: !text.trim() || isSaving ? '#94A3B8' : '#10B981',
                color: '#FFFFFF',
                fontWeight: 800,
                fontSize: '0.78rem',
                cursor: !text.trim() || isSaving ? 'not-allowed' : 'pointer'
              }}
            >
              Guardar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
