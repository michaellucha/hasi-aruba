import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

interface HasiCardProps {
  children: ReactNode;
  className?: string;
  /** Adds a subtle left accent border in turquoise */
  accent?: boolean;
  /** Adds a sandy warm tint to the card background */
  sand?: boolean;
  /** Makes the card clickable with a hover lift */
  onClick?: () => void;
  as?: 'div' | 'article' | 'section';
}

/**
 * Island-styled card with rounded corners and a sand/navy shadow.
 * Use as the primary container for content blocks throughout the app.
 */
export function HasiCard({
  children,
  className,
  accent = false,
  sand = false,
  onClick,
  as: Tag = 'div',
}: HasiCardProps) {
  return (
    <Tag
      onClick={onClick}
      className={cn(
        'rounded-2xl border border-card-border bg-card text-card-foreground',
        'shadow-sm transition-shadow duration-200',
        accent && 'border-l-4 border-l-[var(--hasi-turquoise)] pl-0',
        sand && 'bg-[var(--hasi-sand)]',
        onClick && 'cursor-pointer hover:shadow-md active:shadow-sm',
        className,
      )}
    >
      {children}
    </Tag>
  );
}

interface HasiCardHeaderProps {
  children: ReactNode;
  className?: string;
}
export function HasiCardHeader({ children, className }: HasiCardHeaderProps) {
  return (
    <div className={cn('flex flex-col gap-1.5 p-6', className)}>{children}</div>
  );
}

interface HasiCardTitleProps {
  children: ReactNode;
  className?: string;
}
export function HasiCardTitle({ children, className }: HasiCardTitleProps) {
  return (
    <div className={cn('font-display font-semibold leading-snug', className)}>
      {children}
    </div>
  );
}

interface HasiCardContentProps {
  children: ReactNode;
  className?: string;
}
export function HasiCardContent({ children, className }: HasiCardContentProps) {
  return (
    <div className={cn('p-6 pt-0', className)}>{children}</div>
  );
}

interface HasiCardFooterProps {
  children: ReactNode;
  className?: string;
}
export function HasiCardFooter({ children, className }: HasiCardFooterProps) {
  return (
    <div className={cn('flex items-center gap-3 p-6 pt-0', className)}>
      {children}
    </div>
  );
}
