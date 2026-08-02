import { AlertTriangle, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface HasiAssistErrorProps {
  /** HTTP status code — used to customize the message (429, 503, etc.). */
  statusCode?: number;
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}

function errorMessage(statusCode?: number): { en: string; es: string } {
  if (statusCode === 429) {
    return {
      en: "You've reached the Hasi Assist usage limit. Try again later.",
      es: 'Has alcanzado el límite de uso de Hasi Assist. Inténtalo más tarde.',
    };
  }
  if (statusCode === 503) {
    return {
      en: 'Hasi Assist is temporarily unavailable. You can continue filling the form manually.',
      es: 'Hasi Assist no está disponible en este momento. Puedes continuar llenando el formulario manualmente.',
    };
  }
  return {
    en: 'Hasi Assist couldn\'t generate a draft. You can continue filling the form manually.',
    es: 'Hasi Assist no pudo generar un borrador. Puedes continuar llenando el formulario manualmente.',
  };
}

/**
 * Bilingual error state for Hasi Assist — shown when the AI call fails.
 * The form remains usable; this is a non-blocking error.
 */
export function HasiAssistError({
  statusCode,
  onRetry,
  onDismiss,
  className,
}: HasiAssistErrorProps) {
  const msg = errorMessage(statusCode);

  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3',
        className,
      )}
    >
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-destructive/10 mt-0.5">
        <AlertTriangle className="h-4 w-4 text-destructive" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 mb-0.5">
          <Sparkles className="h-3 w-3 text-destructive" />
          <p className="text-xs font-semibold text-destructive">Hasi Assist — Error</p>
        </div>
        <p className="text-xs text-destructive/80">{msg.en}</p>
        <p className="text-[11px] text-destructive/60 mt-0.5 italic">{msg.es}</p>
        <div className="flex items-center gap-2 mt-2">
          {onRetry && (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}
              className="text-xs h-7 border-destructive/30 text-destructive hover:bg-destructive/10">
              Try again / Intentar de nuevo
            </Button>
          )}
          {onDismiss && (
            <Button type="button" variant="ghost" size="sm" onClick={onDismiss}
              className="text-xs h-7 text-muted-foreground">
              Dismiss / Cerrar
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
