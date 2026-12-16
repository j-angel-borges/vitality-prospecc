'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  UserPlus,
  Users,
  X,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Building2,
  Loader2,
  Send,
  LayoutGrid,
  Home,
  QrCode,
} from 'lucide-react';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import {
  useAuth as useFirebaseAuth,
  useFirestore,
  useUser,
  initiateAnonymousSignIn,
} from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { addCloudTab } from '@/services/cloudCrm';
import { DualQrPanel } from '@/components/slides/DualQrPanel';
import {
  VITALITY_SALES_REPS,
  LS_ACTIVE_MOBI_REP,
  QrMode,
  resolveVitalityRep,
} from '@/lib/vitalityQrEngine';

type ModalStep = 'form' | 'qr' | 'success';

export function MobiProspeccOverlay() {
  const firebaseAuth = useFirebaseAuth();
  const db = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  // Active assigned rep state (persisted in localStorage)
  const [selectedRep, setSelectedRep] = useState<string>('Jangel');
  const [isRepSelectorOpen, setIsRepSelectorOpen] = useState<boolean>(false);

  // Prospect capture modal state
  const [isProspectOpen, setIsProspectOpen] = useState<boolean>(false);
  const [modalStep, setModalStep] = useState<ModalStep>('form');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [qrModeSelected, setQrModeSelected] = useState<QrMode>('whatsapp');

  // Form fields
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [district, setDistrict] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Ensure anonymous Firebase session for Firestore writes (same pattern as LeadWizard)
  useEffect(() => {
    if (firebaseAuth && !firebaseAuth.currentUser) {
      initiateAnonymousSignIn(firebaseAuth);
    }
  }, [firebaseAuth]);

  // Load saved rep or open rep selector popup on first entry
  useEffect(() => {
    try {
      const saved = localStorage.getItem(LS_ACTIVE_MOBI_REP);
      if (saved && saved.trim()) {
        const resolved = resolveVitalityRep(saved);
        setSelectedRep(resolved.label);
      } else {
        setIsRepSelectorOpen(true);
      }
    } catch {
      setIsRepSelectorOpen(true);
    }
  }, []);

  const handleSelectRep = useCallback((repLabel: string) => {
    const resolved = resolveVitalityRep(repLabel);
    setSelectedRep(resolved.label);
    try {
      localStorage.setItem(LS_ACTIVE_MOBI_REP, resolved.label);
    } catch {
      // ignore storage errors
    }
    setIsRepSelectorOpen(false);
  }, []);

  const resetForm = useCallback(() => {
    setFirstName('');
    setLastName('');
    setPhoneNumber('');
    setDistrict('');
    setNotes('');
    setFormError(null);
    setQrModeSelected('whatsapp');
    setModalStep('form');
  }, []);

  const openProspectModal = useCallback(() => {
    setFormError(null);
    if (modalStep === 'success') {
      resetForm();
    }
    setIsProspectOpen(true);
  }, [modalStep, resetForm]);

  const closeProspectModal = useCallback(() => {
    setIsProspectOpen(false);
  }, []);

  // Listen to postMessage events from /mobi/landing.html iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'MOBI_OPEN_PROSPECT_MODAL') {
        openProspectModal();
      } else if (event.data.type === 'MOBI_OPEN_REP_SELECTOR') {
        setIsRepSelectorOpen(true);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [openProspectModal]);

  const activeRepObj = resolveVitalityRep(selectedRep);
  const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');
  const hasCompleteLeadData =
    firstName.trim().length >= 2 &&
    lastName.trim().length >= 2 &&
    phoneNumber.replace(/\D/g, '').length >= 8;

  const handleContinueToQr = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const digits = phoneNumber.replace(/\D/g, '');

    if (cleanFirst.length < 2) {
      setFormError('Ingresa el nombre del prospecto (mínimo 2 letras).');
      return;
    }
    if (cleanLast.length < 2) {
      setFormError('Ingresa el apellido del prospecto (mínimo 2 letras).');
      return;
    }
    if (digits.length < 8) {
      setFormError('Ingresa un número de celular / WhatsApp válido (mínimo 8 dígitos).');
      return;
    }

    setFormError(null);
    setModalStep('qr');
  };

  const handleSaveProspect = async () => {
    if (!db) {
      toast({
        variant: 'destructive',
        title: 'Error de conexión',
        description: 'No se pudo conectar con Firestore. Reintenta en un momento.',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const cleanFirst = firstName.trim();
      const cleanLast = lastName.trim();
      const resolvedFullName = [cleanFirst, cleanLast].filter(Boolean).join(' ');
      const cleanPhone = phoneNumber.trim();
      const cleanDistrict = district.trim();
      const cleanNotes = notes.trim();

      const payload = {
        firstName: cleanFirst,
        apellido: cleanLast,
        lastName: cleanLast,
        fullName: resolvedFullName,
        nombreMadre: resolvedFullName,
        celular: cleanPhone,
        phoneNumber: cleanPhone,
        distrito: cleanDistrict,
        district: cleanDistrict,
        salesRep: activeRepObj.label,
        assignedRep: activeRepObj.label,
        salesRepUid: user?.uid || '',
        createdByUid: user?.uid || '',
        observaciones: cleanNotes,
        notes: cleanNotes,
        sheetTab: 'Mobi',
        estadoCrm: 'nuevo',
        tipoLead: 'cliente',
        source: 'mobi_landing',
        rubro: 'inmobiliario',
        qrModeUsed: qrModeSelected,
        timestamp: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await addDoc(collection(db, 'leads'), payload);
      // Ensure "Mobi" tab exists in cloud CRM tabs config
      addCloudTab('Mobi').catch(() => {});

      setModalStep('success');
      toast({
        title: 'Prospecto Mobi guardado',
        description: `${resolvedFullName} fue registrado en la pestaña Mobi para ${activeRepObj.label}.`,
      });
    } catch (error) {
      console.error('Error guardando prospecto Mobi:', error);
      toast({
        variant: 'destructive',
        title: 'Error al guardar',
        description: 'No se pudo guardar el prospecto en Firestore. Reintenta.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      {/* Barra flotante superior derecha sobre la Landing de Mobi */}
      <div
        className="fixed z-40 flex items-center gap-1.5 sm:gap-2"
        style={{
          top: 'max(0.75rem, env(safe-area-inset-top))',
          right: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <Link
          href="/"
          title="Volver al Hub Vitality"
          className="h-9 w-9 sm:h-10 sm:w-10 rounded-full bg-slate-900/80 hover:bg-slate-900 text-white backdrop-blur-md border border-white/15 shadow-md flex items-center justify-center transition-all active:scale-95"
        >
          <Home className="w-4 h-4" />
        </Link>

        <Link
          href="/crm"
          title="Ir al CRM"
          className="h-9 w-9 sm:h-10 sm:w-10 rounded-full bg-slate-900/80 hover:bg-slate-900 text-orange-300 backdrop-blur-md border border-orange-400/30 shadow-md flex items-center justify-center transition-all active:scale-95"
        >
          <LayoutGrid className="w-4 h-4" />
        </Link>

        <button
          type="button"
          onClick={() => setIsRepSelectorOpen(true)}
          title="Cambiar asignado activo en Mobi"
          className="h-9 sm:h-10 px-3 rounded-full bg-white/95 hover:bg-white text-slate-800 backdrop-blur-md border border-slate-200 shadow-md flex items-center gap-1.5 text-xs sm:text-sm font-bold transition-all active:scale-95"
        >
          <Users className="w-3.5 h-3.5 text-orange-500 shrink-0" />
          <span className="max-w-[92px] truncate">{activeRepObj.label}</span>
        </button>

        <button
          type="button"
          onClick={openProspectModal}
          className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-full bg-orange-500 hover:bg-orange-600 text-white shadow-lg shadow-orange-500/30 flex items-center gap-1.5 text-xs sm:text-sm font-bold transition-all hover:-translate-y-0.5 active:scale-95"
        >
          <UserPlus className="w-4 h-4 shrink-0" />
          <span>Agregar</span>
        </button>
      </div>

      {/* POP-UP 1: Selector de Asignado en la Landing de Mobi */}
      {isRepSelectorOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => setIsRepSelectorOpen(false)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-6 py-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-orange-500/15 border border-orange-400/30 flex items-center justify-center">
                  <img
                    src="/mobi/favicon.svg"
                    alt="Mobi"
                    className="w-6 h-6 object-contain"
                  />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                    Mobi · Selección de Asignado
                  </h2>
                  <p className="text-xs text-slate-300">
                    Elige quién atiende para personalizar el QR y tus leads inmobiliarios
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsRepSelectorOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-200 transition-colors"
                aria-label="Cerrar selector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {VITALITY_SALES_REPS.map((rep) => {
                  const isActive = rep.id === activeRepObj.id;
                  const hasPhone = rep.phone.replace(/\D/g, '').length >= 8;
                  return (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => handleSelectRep(rep.label)}
                      className={`group flex flex-col items-center justify-center gap-1.5 p-3.5 rounded-2xl border-2 text-center transition-all active:scale-95 ${
                        isActive
                          ? 'border-orange-500 bg-orange-50/80 shadow-md'
                          : 'border-slate-200 bg-slate-50/70 hover:border-orange-300 hover:bg-white'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center font-extrabold text-sm ${
                          isActive
                            ? 'bg-orange-500 text-white'
                            : 'bg-slate-900 text-white group-hover:bg-orange-500'
                        } transition-colors`}
                      >
                        {rep.label.charAt(0).toUpperCase()}
                      </div>
                      <span className="font-bold text-sm text-slate-900">
                        {rep.label}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          hasPhone
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {hasPhone ? 'WhatsApp + QR' : 'Tel. pendiente'}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsRepSelectorOpen(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 px-3 py-2"
                >
                  Solo explorar la landing
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRepSelectorOpen(false);
                    openProspectModal();
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs sm:text-sm font-bold shadow-md transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                  Agregar ahora
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* POP-UP 2: Registro de Prospecto Rubro Inmobiliario + Dual QR Mobi */}
      {isProspectOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-200"
          onClick={closeProspectModal}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full max-h-[92dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {modalStep === 'qr' ? (
                  <button
                    type="button"
                    onClick={() => setModalStep('form')}
                    className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white transition-colors shrink-0"
                    title="Volver para llenar el lead"
                    aria-label="Volver para llenar el lead"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-orange-500/20 border border-orange-400/30 flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5 text-orange-400" />
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-extrabold leading-tight truncate">
                    {modalStep === 'form' && 'Nuevo Prospecto Inmobiliario'}
                    {modalStep === 'qr' && 'Conectar por WhatsApp / Contacto'}
                    {modalStep === 'success' && '¡Prospecto Registrado en Mobi!'}
                  </h2>
                  <p className="text-[11px] text-slate-300 truncate">
                    Asignado activo: <strong className="text-orange-300">{activeRepObj.label}</strong>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {modalStep === 'form' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setModalStep('qr');
                    }}
                    title="Pasar directo al QR sin llenar el formulario"
                    className="h-8 px-2.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 transition-colors"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>QR</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeProspectModal}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-200 transition-colors"
                  aria-label="Cerrar modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-5 overflow-y-auto flex-1">
              {modalStep === 'form' && (
                <form onSubmit={handleContinueToQr} className="space-y-4">
                  {/* Selector rápido de asignado */}
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Asignado Mobi
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {VITALITY_SALES_REPS.map((rep) => {
                        const active = rep.id === activeRepObj.id;
                        return (
                          <button
                            key={rep.id}
                            type="button"
                            onClick={() => handleSelectRep(rep.label)}
                            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                              active
                                ? 'bg-orange-500 border-orange-500 text-white shadow-sm'
                                : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-orange-300 hover:text-orange-600'
                            }`}
                          >
                            {rep.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Nombre y Apellido */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="mobi-firstName"
                        className="block text-xs font-bold text-slate-700 mb-1"
                      >
                        Nombre *
                      </label>
                      <input
                        id="mobi-firstName"
                        type="text"
                        required
                        placeholder="Ej. Carlos"
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="mobi-lastName"
                        className="block text-xs font-bold text-slate-700 mb-1"
                      >
                        Apellido *
                      </label>
                      <input
                        id="mobi-lastName"
                        type="text"
                        required
                        placeholder="Ej. Mendoza"
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                      />
                    </div>
                  </div>

                  {/* Celular / WhatsApp */}
                  <div>
                    <label
                      htmlFor="mobi-phone"
                      className="block text-xs font-bold text-slate-700 mb-1"
                    >
                      Celular / WhatsApp *
                    </label>
                    <input
                      id="mobi-phone"
                      type="tel"
                      required
                      placeholder="Ej. 987 654 321"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                    />
                  </div>

                  {/* Distrito / Zona */}
                  <div>
                    <label
                      htmlFor="mobi-district"
                      className="block text-xs font-bold text-slate-700 mb-1"
                    >
                      Distrito / Zona
                    </label>
                    <input
                      id="mobi-district"
                      type="text"
                      placeholder="Ej. Miraflores, Surco..."
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                    />
                  </div>

                  {/* Notas */}
                  <div>
                    <label
                      htmlFor="mobi-notes"
                      className="block text-xs font-bold text-slate-700 mb-1"
                    >
                      Notas adicionales
                    </label>
                    <textarea
                      id="mobi-notes"
                      rows={2}
                      placeholder="Proyectos que maneja, interés en Mobi Design..."
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full p-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                    />
                  </div>

                  {formError && (
                    <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
                      {formError}
                    </div>
                  )}

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setModalStep('qr');
                      }}
                      title="Ir directo al QR sin registrar lead"
                      className="h-12 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm shadow-md flex items-center justify-center gap-1.5 shrink-0 transition-all active:scale-[0.98]"
                    >
                      <QrCode className="w-4 h-4 text-emerald-400" />
                      <span>QR</span>
                    </button>
                    <button
                      type="submit"
                      className="flex-1 h-12 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm sm:text-base shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2 transition-all active:scale-[0.99]"
                    >
                      <span>Continuar al QR de Mobi</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              )}

              {modalStep === 'qr' && (
                <div className="space-y-4">
                  {hasCompleteLeadData ? (
                    <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-slate-900 truncate">
                          {fullName}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {phoneNumber.trim()}
                          {district.trim() ? ` · ${district.trim()}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setModalStep('form')}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Editar
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2">
                        <span className="text-xs font-semibold text-slate-600">
                          QR directo (sin guardar lead)
                        </span>
                        <button
                          type="button"
                          onClick={() => setModalStep('form')}
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-orange-50 hover:bg-orange-100 text-orange-700 transition-colors"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          Llenar lead
                        </button>
                      </div>
                      <div className="flex flex-wrap justify-center gap-1.5">
                        {VITALITY_SALES_REPS.map((rep) => {
                          const active = rep.id === activeRepObj.id;
                          return (
                            <button
                              key={rep.id}
                              type="button"
                              onClick={() => handleSelectRep(rep.label)}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                                active
                                  ? 'bg-orange-500 border-orange-500 text-white shadow-sm'
                                  : 'bg-white border-slate-200 text-slate-600 hover:border-orange-300 hover:text-orange-600'
                              }`}
                            >
                              {rep.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Dual QR Mobi */}
                  <DualQrPanel
                    brand="mobi"
                    salesRep={activeRepObj.label}
                    firstName={firstName}
                    fullName={fullName}
                    defaultMode="whatsapp"
                    onModeChange={setQrModeSelected}
                  />

                  {hasCompleteLeadData ? (
                    <button
                      type="button"
                      onClick={handleSaveProspect}
                      disabled={isSubmitting}
                      className="w-full h-12 rounded-2xl bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white font-bold text-sm sm:text-base shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2 transition-all active:scale-[0.99]"
                    >
                      {isSubmitting ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          <span>GUARDAR EN MOBI</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setModalStep('form')}
                      className="w-full h-11 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Volver para llenar y guardar el lead</span>
                    </button>
                  )}
                </div>
              )}

              {modalStep === 'success' && (
                <div className="space-y-4 text-center">
                  <div className="flex flex-col items-center gap-1.5 pt-1">
                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center">
                      <CheckCircle2 className="w-7 h-7" />
                    </div>
                    <h3 className="text-lg font-extrabold text-slate-900">
                      ¡Prospecto guardado en Mobi!
                    </h3>
                    <p className="text-xs text-slate-600">
                      <strong>{fullName}</strong> quedó registrado en la pestaña{' '}
                      <span className="font-bold text-orange-600">Mobi</span> del CRM
                      para <strong>{activeRepObj.label}</strong>.
                    </p>
                  </div>

                  {/* Mantener Dual QR visible por si el prospecto aún está escaneando */}
                  <div className="pt-1">
                    <DualQrPanel
                      brand="mobi"
                      salesRep={activeRepObj.label}
                      firstName={firstName}
                      fullName={fullName}
                      defaultMode={qrModeSelected}
                      onModeChange={setQrModeSelected}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={resetForm}
                      className="h-11 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs sm:text-sm transition-colors"
                    >
                      + Agregar otro
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetForm();
                        closeProspectModal();
                      }}
                      className="h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs sm:text-sm transition-colors"
                    >
                      Volver a Mobi
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
