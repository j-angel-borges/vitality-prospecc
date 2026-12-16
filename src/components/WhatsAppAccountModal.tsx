'use client';

import React, { useEffect, useState } from 'react';
import {
  CrmUserProfile,
  normalizeSessionWhatsAppPhone
} from '@/services/authService';

interface WhatsAppAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: CrmUserProfile | null;
  currentWhatsAppNumber: string;
  currentWhatsAppDisplay: string;
  detectedExtensionNumber?: string | null;
  waConnected?: boolean;
  extensionInstalled?: boolean;
  isDark?: boolean;
  onSaveNumber: (rawPhone: string) => Promise<{ whatsappNumber: string; whatsappDisplay: string }>;
}

export const WhatsAppAccountModal: React.FC<WhatsAppAccountModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  currentWhatsAppNumber,
  currentWhatsAppDisplay,
  detectedExtensionNumber,
  waConnected = false,
  extensionInstalled = false,
  isDark = false,
  onSaveNumber
}) => {
  const [phoneInput, setPhoneInput] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPhoneInput(currentWhatsAppDisplay || currentWhatsAppNumber || '');
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [isOpen, currentWhatsAppDisplay, currentWhatsAppNumber]);

  if (!isOpen) return null;

  const parsedPreview = normalizeSessionWhatsAppPhone(phoneInput);
  const detectedParsed = detectedExtensionNumber
    ? normalizeSessionWhatsAppPhone(detectedExtensionNumber)
    : null;

  const isMobileDevice =
    typeof navigator !== 'undefined' &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedPreview.valid) {
      setErrorMsg('Ingresa un número válido (ej. 942 575 425 o +51 942 575 425).');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const saved = await onSaveNumber(phoneInput);
      setSuccessMsg(`Número principal vinculado: ${saved.whatsappDisplay}`);
      setTimeout(() => {
        onClose();
      }, 650);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar el número de WhatsApp.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUseDetected = async () => {
    if (!detectedParsed?.valid) return;
    setPhoneInput(detectedParsed.display);
    setIsSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const saved = await onSaveNumber(detectedParsed.normalized);
      setSuccessMsg(`Vinculado automáticamente con WhatsApp Web: ${saved.whatsappDisplay}`);
      setTimeout(() => {
        onClose();
      }, 650);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo vincular el número detectado.');
    } finally {
      setIsSaving(false);
    }
  };

  const bgCard = isDark ? '#0F172A' : '#FFFFFF';
  const borderCard = isDark ? '#334155' : '#E2E8F0';
  const textPrimary = isDark ? '#F8FAFC' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#64748B';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10010,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '470px',
          background: bgCard,
          border: `1px solid ${borderCard}`,
          borderRadius: '16px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
          overflow: 'hidden',
          color: textPrimary,
          fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 18px',
            background: 'linear-gradient(135deg, #064E3B 0%, #047857 55%, #0F172A 100%)',
            color: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px'
          }}
        >
          <div>
            <div style={{ fontSize: '0.92rem', fontWeight: 800 }}>
              Mi WhatsApp Web de Envío
            </div>
            <div style={{ fontSize: '0.72rem', color: '#A7F3D0', marginTop: '2px' }}>
              {userProfile?.email || 'Sesión activa'} •{' '}
              {userProfile?.role === 'ultra_admin'
                ? 'UltraAdmin'
                : userProfile?.role === 'superadmin'
                ? 'SuperAdmin'
                : 'Asesor Comercial'}
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            style={{
              border: 'none',
              background: 'rgba(255,255,255,0.14)',
              color: '#FFFFFF',
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              cursor: 'pointer',
              fontWeight: 700
            }}
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <p style={{ margin: 0, fontSize: '0.78rem', color: textMuted, lineHeight: 1.45 }}>
            Vincula el <strong style={{ color: textPrimary }}>número principal de WhatsApp Web</strong> que tienes abierto en este navegador (Windows o MacBook). La extensión verificará automáticamente que solo se envíen tus campañas desde esta cuenta.
          </p>

          {/* Estado detectado por la extensión */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '10px',
              background: isDark ? '#1E293B' : '#F8FAFC',
              border: `1px solid ${borderCard}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: textMuted }}>
                Estado del navegador:
              </span>
              {isMobileDevice ? (
                <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#D97706' }}>
                  📱 Dispositivo móvil (solo consulta)
                </span>
              ) : extensionInstalled ? (
                waConnected ? (
                  <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#10B981' }}>
                    ● WhatsApp Web EN VIVO
                  </span>
                ) : (
                  <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#F59E0B' }}>
                    ● Extensión activa — abrir web.whatsapp.com
                  </span>
                )
              ) : (
                <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#EF4444' }}>
                  ● Extensión no detectada en Chrome
                </span>
              )}
            </div>

            {detectedParsed?.valid && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  paddingTop: '4px',
                  borderTop: `1px dashed ${borderCard}`
                }}
              >
                <div style={{ fontSize: '0.74rem' }}>
                  <span style={{ color: textMuted }}>Detectado en WhatsApp Web: </span>
                  <strong style={{ fontFamily: 'monospace', color: '#10B981' }}>
                    {detectedParsed.display}
                  </strong>
                </div>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleUseDetected}
                  style={{
                    border: '1px solid #10B981',
                    background: 'rgba(16, 185, 129, 0.12)',
                    color: '#059669',
                    borderRadius: '7px',
                    padding: '4px 9px',
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Usar este número
                </button>
              </div>
            )}
          </div>

          {/* Input de número principal */}
          <div>
            <label
              style={{
                display: 'block',
                fontSize: '0.72rem',
                fontWeight: 800,
                color: textMuted,
                marginBottom: '5px',
                textTransform: 'uppercase',
                letterSpacing: '0.03em'
              }}
            >
              Número principal de WhatsApp Web
            </label>
            <input
              type="tel"
              value={phoneInput}
              onChange={(e) => {
                setPhoneInput(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="Ej: 942 575 425 o +51 942 575 425"
              disabled={isSaving}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '10px 12px',
                borderRadius: '9px',
                border: `1.5px solid ${parsedPreview.valid ? '#10B981' : borderCard}`,
                background: isDark ? '#1E293B' : '#FFFFFF',
                color: textPrimary,
                fontSize: '0.92rem',
                fontWeight: 700,
                fontFamily: 'monospace'
              }}
            />
            {phoneInput.trim() && (
              <div style={{ marginTop: '5px', fontSize: '0.72rem', fontWeight: 700, color: parsedPreview.valid ? '#10B981' : '#EF4444' }}>
                {parsedPreview.valid
                  ? `✓ Se guardará como: ${parsedPreview.display} (ID: ${parsedPreview.normalized})`
                  : 'Ingresa 9 dígitos de Perú (9XX XXX XXX) o número con código de país.'}
              </div>
            )}
          </div>

          {errorMsg && (
            <div style={{ padding: '8px 10px', borderRadius: '8px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: '0.75rem', fontWeight: 700 }}>
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div style={{ padding: '8px 10px', borderRadius: '8px', background: '#ECFDF5', border: '1px solid #6EE7B7', color: '#065F46', fontSize: '0.75rem', fontWeight: 700 }}>
              ✅ {successMsg}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: `1px solid ${borderCard}`,
                background: 'transparent',
                color: textMuted,
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving || !parsedPreview.valid}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                border: 'none',
                background: !parsedPreview.valid || isSaving ? '#94A3B8' : 'linear-gradient(135deg, #10B981 0%, #059669 100%)',
                color: '#FFFFFF',
                fontSize: '0.8rem',
                fontWeight: 800,
                cursor: !parsedPreview.valid || isSaving ? 'not-allowed' : 'pointer'
              }}
            >
              {isSaving ? 'Guardando...' : 'Guardar mi número'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
