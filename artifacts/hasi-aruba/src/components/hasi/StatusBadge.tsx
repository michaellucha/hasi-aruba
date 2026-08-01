import { cn } from '@/lib/utils';

export type StatusVariant =
  | 'turquoise'
  | 'yellow'
  | 'green'
  | 'red'
  | 'muted'
  | 'navy'
  | 'orange';

interface StatusBadgeProps {
  label: string;
  variant?: StatusVariant;
  className?: string;
  dot?: boolean;
}

const variantClasses: Record<StatusVariant, string> = {
  turquoise: 'bg-[#EAF9F7] text-[#0C8080] border-[#B2E8E8]',
  yellow:    'bg-[#FFF8E1] text-[#8A6200] border-[#FFE082]',
  green:     'bg-[#E8F5E9] text-[#2E7D32] border-[#A5D6A7]',
  red:       'bg-[#FFEBEE] text-[#C62828] border-[#EF9A9A]',
  muted:     'bg-[#F0F4F8] text-[#60758A] border-[#CBD5E0]',
  navy:      'bg-[#062B4F] text-white border-[#084C74]',
  orange:    'bg-[#FFF3E0] text-[#8B4500] border-[#FFCC80]',
};

const dotClasses: Record<StatusVariant, string> = {
  turquoise: 'bg-[#10A6A6]',
  yellow:    'bg-[#FFB51B]',
  green:     'bg-[#4CAF50]',
  red:       'bg-[#E53935]',
  muted:     'bg-[#90A4AE]',
  navy:      'bg-white',
  orange:    'bg-[#FF9800]',
};

export function StatusBadge({
  label,
  variant = 'muted',
  className,
  dot = false,
}: StatusBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold',
        variantClasses[variant],
        className,
      )}
    >
      {dot && (
        <span
          className={cn('h-1.5 w-1.5 rounded-full flex-shrink-0', dotClasses[variant])}
        />
      )}
      {label}
    </span>
  );
}

/** Map a raw request/job status string to the appropriate badge variant */
export function statusToVariant(status: string): StatusVariant {
  switch (status) {
    case 'completed':
      return 'green';
    case 'work_in_progress':
    case 'inspection_scheduled':
    case 'provider_selected':
      return 'turquoise';
    case 'options_available':
    case 'responses_received':
      return 'yellow';
    case 'cancelled':
    case 'issue_reported':
      return 'red';
    case 'under_review':
    case 'providers_contacted':
      return 'navy';
    default:
      return 'muted';
  }
}
