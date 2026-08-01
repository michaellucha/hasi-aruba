import { WaveDivider } from './decorative/WaveDivider';
import { cn } from '@/lib/utils';

interface SectionDividerProps {
  /** Wave style (default) or a simple line */
  variant?: 'wave' | 'line' | 'dots';
  fill?: string;
  flip?: boolean;
  className?: string;
}

/**
 * Drop-in section separator.  Wraps WaveDivider with a convenient API
 * and adds two additional non-wave variants.
 */
export function SectionDivider({
  variant = 'wave',
  fill,
  flip = false,
  className,
}: SectionDividerProps) {
  if (variant === 'line') {
    return (
      <div className={cn('w-full flex items-center gap-4 py-6 px-6', className)}>
        <div className="flex-1 h-px bg-border" />
        <div className="h-1.5 w-1.5 rounded-full bg-[var(--hasi-turquoise)]" />
        <div className="flex-1 h-px bg-border" />
      </div>
    );
  }

  if (variant === 'dots') {
    return (
      <div className={cn('flex justify-center gap-2 py-8', className)}>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor:
                i === 1 ? 'var(--hasi-turquoise)' : 'var(--hasi-muted-text)',
              opacity: i === 1 ? 1 : 0.4,
            }}
          />
        ))}
      </div>
    );
  }

  return <WaveDivider fill={fill} flip={flip} className={className} />;
}
