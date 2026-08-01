import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  /** Optional right-side slot — actions, badges, etc. */
  actions?: ReactNode;
  className?: string;
  /** When true renders inside a coloured hero band (navy bg) */
  hero?: boolean;
}

export function PageHeader({
  title,
  subtitle,
  actions,
  className,
  hero = false,
}: PageHeaderProps) {
  if (hero) {
    return (
      <div
        className={cn(
          'relative overflow-hidden bg-primary text-primary-foreground py-12 px-6 md:px-10',
          className,
        )}
      >
        {/* Subtle wind-line texture */}
        <div className="absolute inset-0 pointer-events-none opacity-[0.06]">
          <svg viewBox="0 0 1000 200" className="w-full h-full" preserveAspectRatio="none">
            {[0, 40, 80, 120, 160].map((y, i) => (
              <path
                key={i}
                d={`M0,${y + 20} Q250,${y} 500,${y + 25} T1000,${y + 10}`}
                stroke="white"
                strokeWidth="1.5"
                fill="none"
              />
            ))}
          </svg>
        </div>
        <div className="relative max-w-4xl">
          <h1 className="font-display text-3xl md:text-4xl font-bold">{title}</h1>
          {subtitle && (
            <p className="mt-2 text-primary-foreground/70 text-base md:text-lg max-w-2xl">
              {subtitle}
            </p>
          )}
          {actions && <div className="mt-5">{actions}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between', className)}>
      <div>
        <h1 className="font-display text-2xl md:text-3xl font-bold text-foreground">{title}</h1>
        {subtitle && (
          <p className="mt-1 text-sm text-muted-foreground max-w-2xl">{subtitle}</p>
        )}
      </div>
      {actions && <div className="mt-3 sm:mt-0 flex-shrink-0">{actions}</div>}
    </div>
  );
}
