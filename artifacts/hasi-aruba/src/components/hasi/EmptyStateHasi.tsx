import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface EmptyStateHasiProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: {
    label: string;
    onClick: () => void;
    variant?: 'default' | 'outline' | 'secondary' | 'accent';
  };
  className?: string;
  /** Compact mode — less vertical padding, smaller icon */
  compact?: boolean;
}

/**
 * Branded empty state.  Uses a turquoise icon on a light-aqua circle,
 * consistent with the Hasi Aruba visual language.
 * All text must be passed as pre-translated strings via t().
 */
export function EmptyStateHasi({
  icon: Icon,
  title,
  description,
  action,
  className,
  compact = false,
}: EmptyStateHasiProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'py-10 px-4' : 'py-16 px-6',
        className,
      )}
    >
      {/* Icon circle */}
      <div
        className={cn(
          'rounded-full flex items-center justify-center mb-5',
          'bg-[var(--hasi-light-aqua)]',
          compact ? 'h-14 w-14' : 'h-20 w-20',
        )}
      >
        <Icon
          className={cn(
            'text-[var(--hasi-turquoise)]',
            compact ? 'h-7 w-7' : 'h-10 w-10',
          )}
          strokeWidth={1.5}
        />
      </div>

      <h3
        className={cn(
          'font-display font-semibold text-foreground mb-2',
          compact ? 'text-base' : 'text-lg',
        )}
      >
        {title}
      </h3>
      <p
        className={cn(
          'text-muted-foreground max-w-xs',
          compact ? 'text-xs' : 'text-sm',
        )}
      >
        {description}
      </p>

      {action && (
        <Button
          variant={action.variant ?? 'outline'}
          onClick={action.onClick}
          className="mt-6"
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}
