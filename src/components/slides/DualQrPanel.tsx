"use client"

import { useState } from "react"
import Image from "next/image"
import { QRCodeSVG } from "qrcode.react"
import { Check, Copy, ExternalLink, Download, AlertCircle } from "lucide-react"
import {
  QrMode,
  QrBrand,
  buildVitalityWhatsAppUrl,
  downloadVitalityVCard,
} from "@/lib/vitalityQrEngine"

interface DualQrPanelProps {
  salesRep: string
  firstName?: string
  fullName?: string
  brand?: QrBrand
  defaultMode?: QrMode
  hideDetails?: boolean
  onModeChange?: (mode: QrMode) => void
}

export function DualQrPanel({
  salesRep,
  firstName,
  fullName,
  brand = "vitality",
  defaultMode = "whatsapp",
  hideDetails = false,
  onModeChange,
}: DualQrPanelProps) {
  const [mode, setMode] = useState<QrMode>(defaultMode)
  const [copied, setCopied] = useState(false)
  const [staticImgError, setStaticImgError] = useState(false)

  const isMobi = brand === "mobi"

  const {
    url: waUrl,
    message: waMessage,
    firstName: detectedFirstName,
    rep,
    hasValidPhone,
  } = buildVitalityWhatsAppUrl(salesRep, firstName, fullName, brand)

  const handleSelectMode = (nextMode: QrMode) => {
    setMode(nextMode)
    onModeChange?.(nextMode)
  }

  const handleCopyLink = async () => {
    if (!waUrl) return
    try {
      await navigator.clipboard.writeText(waUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard fallback ignored silently
    }
  }

  return (
    <div className="flex flex-col items-center w-full space-y-3">
      {/* Segmented Control táctil */}
      <div
        role="tablist"
        aria-label="Modo de código QR"
        className="grid grid-cols-2 gap-1.5 w-full p-1 rounded-xl bg-slate-100 border border-slate-200/80"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "whatsapp"}
          onClick={() => handleSelectMode("whatsapp")}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-2.5 rounded-lg text-xs sm:text-sm font-bold transition-all ${
            mode === "whatsapp"
              ? "bg-emerald-600 text-white shadow-md"
              : "text-slate-600 hover:text-emerald-700 hover:bg-white/70"
          }`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4 shrink-0"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
          <span>Mensaje WhatsApp</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === "vcard"}
          onClick={() => handleSelectMode("vcard")}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-2.5 rounded-lg text-xs sm:text-sm font-bold transition-all ${
            mode === "vcard"
              ? isMobi
                ? "bg-orange-600 text-white shadow-md"
                : "bg-primary text-primary-foreground shadow-md"
              : isMobi
                ? "text-slate-600 hover:text-orange-600 hover:bg-white/70"
                : "text-slate-600 hover:text-primary hover:bg-white/70"
          }`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4 shrink-0"
            aria-hidden="true"
          >
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <circle cx="9" cy="10" r="2.2" />
            <path d="M5.5 16.5a3.5 3.5 0 0 1 7 0" />
            <line x1="15" y1="9" x2="19" y2="9" />
            <line x1="15" y1="13" x2="19" y2="13" />
          </svg>
          <span>Guardar Contacto</span>
        </button>
      </div>

      {/* Contenido según modo */}
      {mode === "whatsapp" ? (
        hasValidPhone ? (
          <div className="flex flex-col items-center w-full space-y-2.5">
            <div className="p-2.5 bg-white rounded-2xl border-2 border-emerald-500/80 shadow-lg flex items-center justify-center">
              <QRCodeSVG
                value={waUrl}
                size={184}
                level="M"
                marginSize={2}
                bgColor="#FFFFFF"
                fgColor="#0F172A"
              />
            </div>

            <p className="text-center font-bold text-emerald-700 text-xs sm:text-sm">
              Escanea para enviarme un WhatsApp
            </p>

            {!hideDetails && (
              <>
                {/* Chip de asignado y primer nombre */}
                <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                    Asignado: {rep.label}
                  </span>
                  {detectedFirstName && (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                      Prospecto: {detectedFirstName}
                    </span>
                  )}
                </div>

                {/* Vista previa compacta del mensaje */}
                <p className="w-full text-[11px] leading-snug text-slate-600 bg-emerald-50/60 border border-emerald-100 rounded-xl px-3 py-2 text-center">
                  &ldquo;{waMessage}&rdquo;
                </p>
              </>
            )}

            {/* Utilidades */}
            <div className="flex items-center justify-center gap-2 w-full">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copiar enlace
                  </>
                )}
              </button>
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Abrir WhatsApp
              </a>
            </div>
          </div>
        ) : (
          <div className="w-full rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-center space-y-3">
            <div className="flex items-center justify-center gap-1.5 text-amber-800 font-bold text-xs sm:text-sm">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Teléfono de WhatsApp pendiente para {rep.label}</span>
            </div>
            <p className="text-[11px] text-amber-700/90">
              Aún no se ha configurado el número directo de WhatsApp para este asignado.
            </p>
            <button
              type="button"
              onClick={() => handleSelectMode("vcard")}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              Cambiar a Guardar Contacto
            </button>
          </div>
        )
      ) : (
        <div className="flex flex-col items-center w-full space-y-2.5">
          {rep.vcard ? (
            <button
              type="button"
              onClick={() => downloadVitalityVCard(rep)}
              title="Toca para descargar tarjeta de contacto (.vcf)"
              className={`group p-2.5 bg-white rounded-2xl border-2 ${
                isMobi ? "border-orange-500" : "border-primary"
              } shadow-lg flex items-center justify-center transition-transform hover:scale-[1.02] active:scale-95 cursor-pointer`}
            >
              <QRCodeSVG
                value={rep.vcard}
                size={184}
                level="M"
                marginSize={2}
                bgColor="#FFFFFF"
                fgColor="#0F172A"
              />
            </button>
          ) : !staticImgError && rep.staticQrUrl ? (
            <div
              className={`relative w-44 h-44 border-2 ${
                isMobi ? "border-orange-500" : "border-primary"
              } rounded-2xl overflow-hidden p-2 bg-white shadow-lg`}
            >
              <Image
                src={rep.staticQrUrl}
                alt={`Código QR de contacto de ${rep.label}`}
                fill
                className="object-contain p-2"
                onError={() => setStaticImgError(true)}
              />
            </div>
          ) : (
            <div className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600">
              Tarjeta de contacto pendiente de configurar para {rep.label}.
            </div>
          )}

          <p
            className={`text-center font-bold text-xs sm:text-sm ${
              isMobi ? "text-orange-600" : "text-primary"
            }`}
          >
            Escanea o toca para agregarme a contactos
          </p>

          {rep.vcard && (
            <button
              type="button"
              onClick={() => downloadVitalityVCard(rep)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                isMobi
                  ? "bg-orange-50 hover:bg-orange-100 text-orange-700"
                  : "bg-primary/10 hover:bg-primary/20 text-primary"
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              Descargar contacto (.vcf)
            </button>
          )}
        </div>
      )}
    </div>
  )
}
