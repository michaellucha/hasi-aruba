import { useState } from 'react';
import { Sparkles, ShieldCheck, Eye, ChevronDown, ChevronUp, Link2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type { ProtectedField, ProtectedFieldType } from '@/hooks/use-hasi-assist-sanitize';

// ─── Types ───────────────────────────────────────────────────────────────────

interface SanitizedPreviewModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * Text as sanitized by the server (authoritative). Read-only — editing is not
   * supported because this exact string is HMAC-bound into previewToken by the
   * server. Any modification would invalidate the token and cause
   * PREVIEW_TOKEN_INVALID on the confirmed request.
   */
  sanitizedText: string;
  redactedTypes: string[];
  protectedFields: ProtectedField[];
  mapLinks: string[];
  confirmedMapLink: string | null;
  onConfirmMapLink: (url: string | null) => void;
  /** Property name suggestion detected from the pasted text. */
  suggestedProperty?: string | null;
  onConfirmProperty?: (name: string) => void;
  onDismissProperty?: () => void;
  propertyConfirmed?: boolean;
  /** Whether the server preview is still loading (shows spinner in text area). */
  serverLoading?: boolean;
  onContinue: () => void;
  disabled?: boolean;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const FIELD_TYPE_LABELS: Record<ProtectedFieldType, string> = {
  map_link:        'Map / Location link',
  phone:           'Phone number',
  email:           'Email address',
  currency:        'Financial amount',
  date:            'Date',
  number_sequence: 'ID / code number',
};

function FieldTypeBadge({ type }: { type: ProtectedFieldType }) {
  const label = FIELD_TYPE_LABELS[type] ?? type;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--hasi-turquoise)]/30 bg-[var(--hasi-light-aqua)] px-2 py-0.5 text-[11px] font-medium text-[var(--hasi-turquoise)]">
      {label}
    </span>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export function SanitizedPreviewModal({
  open,
  onClose,
  sanitizedText,
  redactedTypes,
  protectedFields,
  mapLinks,
  confirmedMapLink,
  onConfirmMapLink,
  suggestedProperty,
  onConfirmProperty,
  onDismissProperty,
  propertyConfirmed,
  serverLoading,
  onContinue,
  disabled,
}: SanitizedPreviewModalProps) {
  const [confirmed, setConfirmed] = useState(false);
  const [showFields, setShowFields] = useState(true);

  const hasProtectedFields = protectedFields.length > 0;
  const hasMapLinks = mapLinks.length > 0;
  const uniqueTypes = Array.from(new Set(redactedTypes)) as ProtectedFieldType[];

  // Reset confirmation when modal reopens
  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) {
      setConfirmed(false);
      onClose();
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--hasi-turquoise)]/15">
              <Sparkles className="h-4 w-4 text-[var(--hasi-turquoise)]" />
            </div>
            <div>
              <DialogTitle className="text-base">Privacy Review / Revisión de privacidad</DialogTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Hasi Assist · Review before continuing
              </p>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-1">

          {/* Privacy notice */}
          <div className="flex items-start gap-3 rounded-lg bg-[var(--hasi-light-aqua)] border border-[var(--hasi-turquoise)]/20 px-4 py-3">
            <ShieldCheck className="h-4 w-4 text-[var(--hasi-turquoise)] shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-medium text-[var(--hasi-navy)]">
                Only the text below will be sent to Hasi Assist. Review it carefully.
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5 italic">
                Solo el texto a continuación será enviado a Hasi Assist. Revísalo cuidadosamente.
              </p>
            </div>
          </div>

          {/* Property suggestion */}
          {suggestedProperty && !propertyConfirmed && (
            <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-amber-800">
                  Possible property detected: <span className="font-semibold">{suggestedProperty}</span>
                </p>
                <p className="text-[11px] text-amber-700/70 italic">
                  Propiedad posible detectada: {suggestedProperty}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button type="button" variant="outline" size="sm"
                  className="h-7 text-xs border-amber-300 text-amber-800 hover:bg-amber-100"
                  onClick={() => onConfirmProperty?.(suggestedProperty)}>
                  Use it
                </Button>
                <Button type="button" variant="ghost" size="sm"
                  className="h-7 text-xs text-muted-foreground"
                  onClick={() => onDismissProperty?.()}>
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {/* Protected fields panel */}
          {hasProtectedFields && (
            <div className="rounded-lg border border-border overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center justify-between px-4 py-3 bg-muted/40 hover:bg-muted/60 transition-colors"
                onClick={() => setShowFields((v) => !v)}
              >
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4 text-muted-foreground" />
                  <span className="text-xs font-medium">
                    Protected fields ({protectedFields.length}) — hidden from AI
                  </span>
                  <span className="text-[10px] text-muted-foreground italic">/ Campos protegidos — ocultos de la IA</span>
                </div>
                {showFields ? (
                  <ChevronUp className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted-foreground" />
                )}
              </button>

              {showFields && (
                <div className="divide-y divide-border">
                  {protectedFields.map((field, i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                      <FieldTypeBadge type={field.type} />
                      <span className="font-mono text-xs text-muted-foreground ml-auto truncate max-w-[40%]">
                        {field.masked}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Map link confirmation */}
          {hasMapLinks && (
            <div className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-[var(--hasi-turquoise)]" />
                <p className="text-xs font-medium">
                  Map link{mapLinks.length > 1 ? 's' : ''} found — select the correct one
                </p>
                <span className="text-[10px] text-muted-foreground italic">/ Enlace{mapLinks.length > 1 ? 's' : ''} de mapa encontrado{mapLinks.length > 1 ? 's' : ''}</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                The confirmed link will be placed in the Map Link field — it is never sent to AI.
                {' '}<span className="italic">El enlace confirmado se colocará en el campo de mapa — nunca se envía a la IA.</span>
              </p>
              <div className="space-y-2">
                {mapLinks.length === 1 ? (
                  <label className="flex items-start gap-3 cursor-pointer">
                    <Checkbox
                      checked={confirmedMapLink === mapLinks[0]}
                      onCheckedChange={(checked) =>
                        onConfirmMapLink(checked ? mapLinks[0] : null)
                      }
                      className="mt-0.5"
                    />
                    <span className="text-xs break-all">
                      <a
                        href={mapLinks[0]}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--hasi-turquoise)] underline hover:no-underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {mapLinks[0].length > 70 ? mapLinks[0].slice(0, 70) + '…' : mapLinks[0]}
                      </a>
                    </span>
                  </label>
                ) : (
                  mapLinks.map((url, i) => (
                    <label key={i} className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="radio"
                        name="map-link-selection"
                        className="mt-0.5 accent-[var(--hasi-turquoise)]"
                        checked={confirmedMapLink === url}
                        onChange={() => onConfirmMapLink(url)}
                      />
                      <span className="text-xs break-all">
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--hasi-turquoise)] underline hover:no-underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {url.length > 70 ? url.slice(0, 70) + '…' : url}
                        </a>
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Sanitized text preview — read-only */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">
              Text that will be sent to AI / Texto que se enviará a la IA
            </p>
            {serverLoading ? (
              <div className="min-h-[120px] rounded-md border border-input bg-muted/30 px-3 py-2 flex items-center justify-center">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="h-4 w-4 rounded-full border-2 border-[var(--hasi-light-aqua)] border-t-[var(--hasi-turquoise)] animate-spin" />
                  Preparing privacy preview… / Preparando vista de privacidad…
                </div>
              </div>
            ) : (
              <div className="min-h-[120px] rounded-md border border-[var(--hasi-turquoise)]/20 bg-[var(--hasi-sand)]/40 px-3 py-2 text-sm whitespace-pre-wrap text-[var(--hasi-main-text)] max-h-64 overflow-y-auto select-all cursor-default">
                {sanitizedText || <span className="text-muted-foreground italic">No text to preview.</span>}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              This text is read-only. Private information has been removed by the server.{' '}
              <span className="italic">Este texto es de solo lectura. La información privada fue eliminada por el servidor.</span>
            </p>
          </div>

          {/* Type summary chips */}
          {uniqueTypes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              <span className="text-[11px] text-muted-foreground mr-1">Redacted:</span>
              {uniqueTypes.map((t) => (
                <FieldTypeBadge key={t} type={t} />
              ))}
            </div>
          )}

          {/* Confirmation checkbox */}
          <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-border px-4 py-3 hover:bg-muted/30 transition-colors">
            <Checkbox
              checked={confirmed}
              onCheckedChange={(v) => setConfirmed(!!v)}
              className="mt-0.5"
              disabled={serverLoading}
            />
            <div>
              <p className="text-xs font-medium leading-snug">
                I confirm that the text above does not contain private or financial information.
              </p>
              <p className="text-[11px] text-muted-foreground italic mt-0.5">
                Confirmo que el texto anterior no contiene información privada ni financiera.
              </p>
            </div>
          </label>
        </div>

        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}
            className="text-muted-foreground order-last sm:order-first">
            Cancel / Cancelar
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => { if (confirmed) onContinue(); }}
            disabled={!confirmed || serverLoading || disabled}
            className={cn(
              'gap-1.5',
              confirmed && !serverLoading && !disabled
                ? 'bg-[var(--hasi-turquoise)] hover:bg-[var(--hasi-turquoise)]/90 text-white'
                : '',
            )}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Continue with Hasi Assist / Continuar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
