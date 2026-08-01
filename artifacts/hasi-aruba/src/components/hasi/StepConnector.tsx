import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

export interface Step {
  label: string;
  description?: string;
  status: 'complete' | 'active' | 'upcoming';
}

interface StepConnectorProps {
  steps: Step[];
  className?: string;
  /** Render steps horizontally (default) or vertically */
  orientation?: 'horizontal' | 'vertical';
}

/**
 * Visual step/progress path used in multi-step flows.
 * Each step shows a numbered circle connected by a line.
 */
export function StepConnector({
  steps,
  className,
  orientation = 'horizontal',
}: StepConnectorProps) {
  if (orientation === 'vertical') {
    return (
      <ol className={cn('flex flex-col gap-0', className)}>
        {steps.map((step, idx) => {
          const isLast = idx === steps.length - 1;
          return (
            <li key={idx} className="flex gap-4">
              {/* Left column: circle + line */}
              <div className="flex flex-col items-center">
                <StepCircle step={step} index={idx} />
                {!isLast && (
                  <div
                    className={cn(
                      'w-px flex-1 my-1 min-h-[32px]',
                      step.status === 'complete'
                        ? 'bg-[var(--hasi-turquoise)]'
                        : 'bg-border',
                    )}
                  />
                )}
              </div>
              {/* Right column: text */}
              <div className={cn('pb-6', isLast && 'pb-0')}>
                <p
                  className={cn(
                    'text-sm font-semibold',
                    step.status === 'upcoming'
                      ? 'text-muted-foreground'
                      : 'text-foreground',
                  )}
                >
                  {step.label}
                </p>
                {step.description && (
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {step.description}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  // Horizontal
  return (
    <ol className={cn('flex items-start gap-0', className)}>
      {steps.map((step, idx) => {
        const isLast = idx === steps.length - 1;
        return (
          <li key={idx} className="flex flex-1 items-center">
            <div className="flex flex-col items-center gap-2 flex-shrink-0">
              <StepCircle step={step} index={idx} />
              <span
                className={cn(
                  'text-xs font-medium text-center max-w-[80px] leading-tight',
                  step.status === 'upcoming'
                    ? 'text-muted-foreground'
                    : 'text-foreground',
                )}
              >
                {step.label}
              </span>
            </div>
            {!isLast && (
              <div
                className={cn(
                  'h-px flex-1 mx-2 mt-[-20px]',
                  step.status === 'complete'
                    ? 'bg-[var(--hasi-turquoise)]'
                    : 'bg-border',
                )}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function StepCircle({ step, index }: { step: Step; index: number }) {
  if (step.status === 'complete') {
    return (
      <div className="h-8 w-8 rounded-full bg-[var(--hasi-turquoise)] flex items-center justify-center flex-shrink-0">
        <svg viewBox="0 0 16 16" className="h-4 w-4 text-white fill-none stroke-white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="3,8 6.5,11.5 13,4.5" />
        </svg>
      </div>
    );
  }
  if (step.status === 'active') {
    return (
      <div className="h-8 w-8 rounded-full bg-primary flex items-center justify-center flex-shrink-0 ring-4 ring-primary/20">
        <span className="text-sm font-bold text-primary-foreground">{index + 1}</span>
      </div>
    );
  }
  return (
    <div className="h-8 w-8 rounded-full border-2 border-border bg-background flex items-center justify-center flex-shrink-0">
      <span className="text-sm font-medium text-muted-foreground">{index + 1}</span>
    </div>
  );
}
