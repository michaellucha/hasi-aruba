import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface HasiAssistButtonProps {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  size?: 'sm' | 'default';
}

/**
 * Bilingual "Organize with Hasi Assist" button with sparkle icon.
 * Used wherever Hasi Assist can be triggered.
 */
export function HasiAssistButton({
  onClick,
  disabled,
  loading,
  className,
  size = 'default',
}: HasiAssistButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      onClick={onClick}
      disabled={disabled || loading}
      className={cn(
        'border-[var(--hasi-turquoise)] text-[var(--hasi-turquoise)] hover:bg-[var(--hasi-light-aqua)] hover:text-[var(--hasi-turquoise)] gap-2',
        className,
      )}
    >
      <Sparkles className={cn('shrink-0', size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4')} />
      <span className="leading-tight text-left">
        {loading ? (
          <>
            <span className="block text-xs font-medium">Processing…</span>
            <span className="block text-[10px] text-muted-foreground">Procesando…</span>
          </>
        ) : (
          <>
            <span className="block text-xs font-medium">Organize with Hasi Assist</span>
            <span className="block text-[10px] text-muted-foreground">Organizar con Hasi Assist</span>
          </>
        )}
      </span>
    </Button>
  );
}
