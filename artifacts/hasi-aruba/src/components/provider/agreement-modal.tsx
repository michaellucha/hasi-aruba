import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { AGREEMENT_TEXT, AGREEMENT_VERSION } from '@/lib/agreement';

// ─── Agreement gate modal ─────────────────────────────────────────────────────
// Renders as a fixed overlay; cannot be dismissed — provider must accept before proceeding.

export function AgreementModal({
  onAccept,
  lang,
  token,
}: {
  onAccept: () => void;
  lang: 'en' | 'es';
  token: string | null;
}) {
  const [accepting, setAccepting] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const handleAccept = async () => {
    if (!agreed) return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const response = await fetch('/api/provider/accept-agreement', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ language: lang }),
      });
      if (response.ok) {
        onAccept();
      } else {
        setAcceptError(lang === 'es'
          ? 'No se pudo registrar la aceptación. Inténtalo de nuevo.'
          : 'Could not record your acceptance. Please try again.');
      }
    } catch {
      setAcceptError(lang === 'es'
        ? 'Error de red. Comprueba tu conexión e inténtalo de nuevo.'
        : 'Network error. Check your connection and try again.');
    } finally {
      setAccepting(false);
    }
  };

  const billingPoints = lang === 'es'
    ? [
        { icon: '💰', label: 'Tarifa de plataforma', value: '10% sobre la mano de obra de cada trabajo completado' },
        { icon: '📅', label: 'Fecha de facturación', value: 'El día 27 de cada mes se emite el estado de cuenta' },
        { icon: '🏦', label: 'Método de pago', value: 'Transferencia bancaria dentro del plazo indicado' },
      ]
    : [
        { icon: '💰', label: 'Platform fee', value: '10% on the labour portion of each completed job' },
        { icon: '📅', label: 'Billing date', value: 'Statement issued on the 27th of each calendar month' },
        { icon: '🏦', label: 'Payment method', value: 'Bank transfer within the period stated on the invoice' },
      ];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-6 border-b border-border shrink-0">
          <h2 className="font-display text-xl font-bold mb-1">
            {lang === 'es' ? 'Acuerdo de Proveedor Actualizado' : 'Updated Provider Agreement'}
          </h2>
          <p className="text-sm text-muted-foreground">
            {lang === 'es'
              ? 'Hemos actualizado los términos para incluir información clara sobre tarifas y facturación. Debes aceptar antes de continuar.'
              : 'We\'ve updated our terms to include clear fee and billing information. You must accept before continuing.'}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* Fee summary banner */}
          <div className="p-5 shrink-0">
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
              <p className="text-xs font-semibold text-amber-800 uppercase tracking-wide mb-3">
                {lang === 'es' ? '📋 Resumen de tarifas y facturación' : '📋 Fee & Billing Summary'}
              </p>
              <div className="space-y-3">
                {billingPoints.map(point => (
                  <div key={point.label} className="flex items-start gap-3">
                    <span className="text-base leading-none mt-0.5 shrink-0">{point.icon}</span>
                    <div>
                      <p className="text-xs font-semibold text-amber-900">{point.label}</p>
                      <p className="text-xs text-amber-800 leading-relaxed">{point.value}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Full agreement text */}
          <div className="px-5 pb-5">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              {lang === 'es' ? 'Acuerdo completo' : 'Full agreement'}
            </p>
            <div className="border rounded-lg bg-muted/30 p-4 max-h-44 overflow-y-auto">
              <pre className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed font-sans">
                {AGREEMENT_TEXT[lang]}
              </pre>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-border shrink-0 space-y-4">
          <label className="flex items-start gap-3 cursor-pointer group rounded-lg p-3 hover:bg-muted/40 transition-colors border border-transparent hover:border-border/60">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0 h-4 w-4 rounded border border-input accent-primary"
              checked={agreed}
              onChange={e => setAgreed(e.target.checked)}
            />
            <span className="text-sm leading-relaxed font-medium">
              {lang === 'es'
                ? `He leído, entiendo y acepto el Acuerdo de Proveedor de Hasi Aruba (v${AGREEMENT_VERSION}), incluyendo las tarifas y condiciones de facturación.`
                : `I have read, understand, and accept the Hasi Aruba Provider Agreement (v${AGREEMENT_VERSION}), including the fee and billing terms.`}
            </span>
          </label>
          {acceptError && (
            <p className="text-xs text-destructive">{acceptError}</p>
          )}
          <Button
            onClick={handleAccept}
            disabled={!agreed || accepting}
            className="w-full h-11 text-sm font-semibold"
          >
            {accepting
              ? (lang === 'es' ? 'Aceptando...' : 'Accepting...')
              : (lang === 'es' ? 'Acepto y continúo' : 'I Agree & Continue')}
          </Button>
        </div>
      </div>
    </div>
  );
}
