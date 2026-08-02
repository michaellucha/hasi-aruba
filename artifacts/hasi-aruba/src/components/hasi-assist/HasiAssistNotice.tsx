import { Sparkles, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

interface HasiAssistNoticeProps {
  className?: string;
}

/**
 * Bilingual banner shown after an AI draft is approved and applied to the form.
 * Informs the user that no private or financial data was shared with AI.
 */
export function HasiAssistNotice({ className }: HasiAssistNoticeProps) {
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-lg border border-[var(--hasi-turquoise)]/30 bg-[var(--hasi-light-aqua)] px-4 py-3',
        className,
      )}
    >
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--hasi-turquoise)]/15 mt-0.5">
        <ShieldCheck className="h-4 w-4 text-[var(--hasi-turquoise)]" />
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <Sparkles className="h-3 w-3 text-[var(--hasi-turquoise)]" />
          <p className="text-xs font-semibold text-[var(--hasi-navy)]">
            Draft created by Hasi Assist
          </p>
        </div>
        <p className="text-xs text-[var(--hasi-muted-text)]">
          Private and financial information was not shared with the AI.
          Review all fields before saving.
        </p>
        <p className="text-[11px] text-[var(--hasi-muted-text)]/70 mt-0.5 italic">
          Borrador creado por Hasi Assist. Información privada y financiera no fue compartida con la IA.
        </p>
      </div>
    </div>
  );
}
