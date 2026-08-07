import React, { useState, useRef } from 'react';
import {
  Plus,
  X,
  Activity,
  StickyNote,
  CheckCircle,
  Car,
  MapPin,
  Wrench,
} from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';

export type ChatAction =
  | { type: 'change_status'; status: string; label: string }
  | { type: 'toggle_internal_note' }
  | { type: 'request_labor_update' };

interface ChatActionMenuProps {
  senderRole: 'provider' | 'admin';
  /** Current job status — determines which provider status options to show */
  jobStatus?: string | null;
  /** Whether internal note mode is currently on */
  isInternalNote?: boolean;
  onAction: (action: ChatAction) => void;
  disabled?: boolean;
  /**
   * 'marketplace' | 'direct' — status-change actions are only available for
   * marketplace conversations; they are hidden for direct assignments.
   */
  conversationType?: 'marketplace' | 'direct';
}

interface ActionItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  action: ChatAction;
  className?: string;
}

// Provider statuses: ordered by typical workflow progression
const PROVIDER_STATUS_OPTIONS: Array<{ status: string; label: string; icon: React.ReactNode }> = [
  { status: 'on_my_way', label: 'On my way', icon: <Car className="h-4 w-4" /> },
  { status: 'arrived', label: 'Arrived', icon: <MapPin className="h-4 w-4" /> },
  { status: 'work_started', label: 'Work started', icon: <Wrench className="h-4 w-4" /> },
];

// Admin statuses for marketplace requests
const ADMIN_STATUS_OPTIONS: Array<{ status: string; label: string }> = [
  { status: 'under_review', label: 'Under review' },
  { status: 'options_available', label: 'Options available' },
  { status: 'provider_selected', label: 'Provider selected' },
  { status: 'work_in_progress', label: 'Work in progress' },
  { status: 'issue_reported', label: 'Issue reported' },
];

export function ChatActionMenu({
  senderRole,
  jobStatus,
  isInternalNote = false,
  onAction,
  disabled = false,
  conversationType = 'marketplace',
}: ChatActionMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  React.useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleAction = (action: ChatAction) => {
    setOpen(false);
    onAction(action);
  };

  // Build action list based on role
  const actions: ActionItem[] = [];

  if (senderRole === 'provider') {
    // Status changes only work for marketplace conversations
    if (conversationType === 'marketplace') {
      const available = PROVIDER_STATUS_OPTIONS.filter(({ status }) => {
        if (!jobStatus) return true;
        if (status === jobStatus) return false;
        const order = ['on_my_way', 'arrived', 'work_started'];
        const currentIdx = order.indexOf(jobStatus);
        const thisIdx = order.indexOf(status);
        if (currentIdx === -1) return true;
        return thisIdx >= currentIdx;
      });

      for (const opt of available) {
        actions.push({
          id: `status_${opt.status}`,
          label: opt.label,
          icon: opt.icon,
          action: { type: 'change_status', status: opt.status, label: opt.label },
        });
      }
    }
  }

  if (senderRole === 'admin') {
    // Admin: toggle internal note mode (available for all conversation types)
    actions.push({
      id: 'internal_note',
      label: isInternalNote ? 'Cancel note mode' : 'Internal note',
      icon: <StickyNote className="h-4 w-4" />,
      action: { type: 'toggle_internal_note' },
      className: isInternalNote ? 'text-amber-600' : undefined,
    });

    // Admin: status options only for marketplace conversations
    if (conversationType === 'marketplace') {
      for (const opt of ADMIN_STATUS_OPTIONS) {
        actions.push({
          id: `status_${opt.status}`,
          label: opt.label,
          icon: <Activity className="h-4 w-4" />,
          action: { type: 'change_status', status: opt.status, label: opt.label },
        });
      }
    }
  }

  if (actions.length === 0) return null;

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-40 ${
          open
            ? 'bg-secondary text-secondary-foreground border-secondary'
            : 'bg-muted hover:bg-muted/70 border-border'
        }`}
        aria-label={t('chat.actions')}
      >
        {open ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4 text-muted-foreground" />}
      </button>

      {open && (
        <div className="absolute bottom-full mb-2 left-0 z-40 w-52 rounded-xl bg-card border shadow-lg overflow-hidden">
          <div className="px-3 py-2 border-b">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
              {t('chat.quickActions')}
            </span>
          </div>
          {actions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleAction(item.action)}
              className={`flex items-center gap-2.5 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left ${item.className ?? ''}`}
            >
              <span className="text-muted-foreground shrink-0">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
