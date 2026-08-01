import { cn } from '@/lib/utils';

interface SkeletonCardProps {
  className?: string;
  /** Number of text line skeletons to show in the body */
  lines?: number;
  /** Show a circular avatar/icon skeleton at the top */
  avatar?: boolean;
  /** Show a footer bar skeleton */
  footer?: boolean;
}

function Shimmer({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'rounded-md bg-muted animate-pulse',
        className,
      )}
    />
  );
}

/**
 * Loading skeleton card that matches the HasiCard visual shape.
 */
export function SkeletonCard({
  className,
  lines = 3,
  avatar = false,
  footer = false,
}: SkeletonCardProps) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-card-border bg-card p-6 shadow-sm',
        className,
      )}
    >
      {/* Header row */}
      <div className="flex items-start gap-3 mb-4">
        {avatar && <Shimmer className="h-10 w-10 rounded-full flex-shrink-0" />}
        <div className="flex-1 space-y-2">
          <Shimmer className="h-4 w-2/3" />
          <Shimmer className="h-3 w-1/3" />
        </div>
      </div>

      {/* Body lines */}
      <div className="space-y-2">
        {Array.from({ length: lines }).map((_, i) => (
          <Shimmer
            key={i}
            className={cn('h-3', i === lines - 1 ? 'w-3/5' : 'w-full')}
          />
        ))}
      </div>

      {/* Footer */}
      {footer && (
        <div className="mt-5 flex gap-2">
          <Shimmer className="h-8 w-24 rounded-lg" />
          <Shimmer className="h-8 w-20 rounded-lg" />
        </div>
      )}
    </div>
  );
}

/** Inline text skeleton — for loading states inside table cells, etc. */
export function SkeletonText({ className }: { className?: string }) {
  return <Shimmer className={cn('h-3 w-24', className)} />;
}
