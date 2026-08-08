import React, { useState, useRef } from 'react';
import {
  Plus,
  X,
  Activity,
  StickyNote,
  Car,
  MapPin,
  Wrench,
  DollarSign,
  CalendarClock,
  ThumbsUp,
  ThumbsDown,
  HelpCircle,
  ArrowLeft,
  Key,
  Navigation,
} from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';

export type ChatAction =
  | { type: 'change_status'; status: string; label: string }
  | { type: 'toggle_internal_note' }
  | { type: 'labor_update'; amount: number }
  | { type: 'schedule'; datetime: string; notes?: string }
  | { type: 'approval_request' }
  | { type: 'approve' }
  | { type: 'reject' }
  | { type: 'share_property_access' }
  | { type: 'share_location'; url: string };

interface ChatActionMenuProps {
  senderRole: 'provider' | 'admin';
  /** Current job/request status — determines which provider status options and approval actions to show */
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
  /** Lucha property linked to this assignment — enables "Share Access Details" action for admins */
  luchaProperty?: { id: string; name: string; address: string; mapLink: string | null } | null;
  /** Direct map link on the assignment (may differ from luchaProperty.mapLink) — enables "Share Location" */
  assignmentMapLink?: string | null;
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

// Statuses where approval-related admin actions make sense
const APPROVAL_ELIGIBLE_STATUSES = new Set([
  'work_in_progress', 'provider_selected', 'completion_pending',
  'inspection_completed', 'inspection_scheduled',
]);

type MenuView = 'list' | 'labor_input' | 'schedule_input';

export function ChatActionMenu({
  senderRole,
  jobStatus,
  isInternalNote = false,
  onAction,
  disabled = false,
  conversationType = 'marketplace',
  luchaProperty,
  assignmentMapLink,
}: ChatActionMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<MenuView>('list');
  const [laborAmount, setLaborAmount] = useState('');
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleNotes, setScheduleNotes] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  React.useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        handleClose();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleClose = () => {
    setOpen(false);
    setView('list');
    setLaborAmount('');
    setScheduleDate('');
    setScheduleNotes('');
  };

  const handleAction = (action: ChatAction) => {
    handleClose();
    onAction(action);
  };

  const handleLaborSubmit = () => {
    const parsed = parseFloat(laborAmount.replace(',', '.'));
    if (!isFinite(parsed) || parsed <= 0) return;
    handleClose();
    onAction({ type: 'labor_update', amount: parsed });
  };

  const handleScheduleSubmit = () => {
    if (!scheduleDate) return;
    handleClose();
    onAction({ type: 'schedule', datetime: scheduleDate, notes: scheduleNotes.trim() || undefined });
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

      // "Update estimate" — provider can update the job's estimated amount
      actions.push({
        id: 'labor_update',
        label: 'Update estimate',
        icon: <DollarSign className="h-4 w-4" />,
        action: { type: 'labor_update', amount: 0 }, // placeholder; actual value from inline input
      });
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

    // Share Location — admin only, when a map link is available (from property or assignment)
    const mapLink = luchaProperty?.mapLink || assignmentMapLink;
    if (mapLink) {
      actions.push({
        id: 'share_location',
        label: 'Share Location',
        icon: <Navigation className="h-4 w-4" />,
        action: { type: 'share_location', url: mapLink },
        className: 'text-blue-700',
      });
    }

    // Share Access Details — admin only, direct assignment with a linked Lucha property
    if (conversationType === 'direct' && luchaProperty) {
      actions.push({
        id: 'share_property_access',
        label: 'Share Access Details',
        icon: <Key className="h-4 w-4" />,
        action: { type: 'share_property_access' },
        className: 'text-teal-700',
      });
    }

    if (conversationType === 'marketplace') {
      // Status actions
      for (const opt of ADMIN_STATUS_OPTIONS) {
        actions.push({
          id: `status_${opt.status}`,
          label: opt.label,
          icon: <Activity className="h-4 w-4" />,
          action: { type: 'change_status', status: opt.status, label: opt.label },
        });
      }

      // Schedule appointment
      actions.push({
        id: 'schedule',
        label: 'Schedule appointment',
        icon: <CalendarClock className="h-4 w-4" />,
        action: { type: 'schedule', datetime: '' }, // placeholder; actual value from inline input
      });

      // Approval actions — conditional on current job status
      if (jobStatus === 'completion_pending') {
        // Customer has been asked to confirm — admin can now approve or reject
        actions.push({
          id: 'approve',
          label: 'Mark approved',
          icon: <ThumbsUp className="h-4 w-4" />,
          action: { type: 'approve' },
          className: 'text-green-600',
        });
        actions.push({
          id: 'reject',
          label: 'Mark rejected',
          icon: <ThumbsDown className="h-4 w-4" />,
          action: { type: 'reject' },
          className: 'text-destructive',
        });
      } else if (APPROVAL_ELIGIBLE_STATUSES.has(jobStatus ?? '')) {
        actions.push({
          id: 'approval_request',
          label: 'Request approval',
          icon: <HelpCircle className="h-4 w-4" />,
          action: { type: 'approval_request' },
        });
      }
    }
  }

  if (actions.length === 0) return null;

  // Handlers for items that open an inline form instead of firing immediately
  const handleItemClick = (item: ActionItem) => {
    if (item.id === 'labor_update') {
      setView('labor_input');
      return;
    }
    if (item.id === 'schedule') {
      setView('schedule_input');
      return;
    }
    handleAction(item.action);
  };

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); setView('list'); }}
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
        <div className="absolute bottom-full mb-2 left-0 z-40 w-60 rounded-xl bg-card border shadow-lg overflow-hidden">
          {/* Header */}
          <div className="flex items-center gap-2 px-3 py-2 border-b">
            {view !== 'list' && (
              <button
                type="button"
                onClick={() => setView('list')}
                className="text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
              {view === 'list' ? t('chat.quickActions') : view === 'labor_input' ? 'Update estimate' : 'Schedule appointment'}
            </span>
          </div>

          {/* List view */}
          {view === 'list' && actions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleItemClick(item)}
              className={`flex items-center gap-2.5 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left ${item.className ?? ''}`}
            >
              <span className="text-muted-foreground shrink-0">{item.icon}</span>
              {item.label}
            </button>
          ))}

          {/* Labor / estimate input */}
          {view === 'labor_input' && (
            <div className="p-3 flex flex-col gap-2">
              <label className="text-xs text-muted-foreground">New estimate (AWG)</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="e.g. 250.00"
                value={laborAmount}
                onChange={(e) => setLaborAmount(e.target.value)}
                autoFocus
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
                onKeyDown={(e) => { if (e.key === 'Enter') handleLaborSubmit(); }}
              />
              <button
                type="button"
                onClick={handleLaborSubmit}
                disabled={!laborAmount || parseFloat(laborAmount) <= 0}
                className="w-full rounded-lg bg-primary text-primary-foreground py-2 text-sm font-medium disabled:opacity-40 hover:bg-primary/90 transition-colors"
              >
                Update estimate
              </button>
            </div>
          )}

          {/* Schedule input */}
          {view === 'schedule_input' && (
            <div className="p-3 flex flex-col gap-2">
              <label className="text-xs text-muted-foreground">Date & time</label>
              <input
                type="datetime-local"
                value={scheduleDate}
                onChange={(e) => setScheduleDate(e.target.value)}
                autoFocus
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
              />
              <label className="text-xs text-muted-foreground">Notes (optional)</label>
              <input
                type="text"
                placeholder="e.g. Bring access card"
                value={scheduleNotes}
                onChange={(e) => setScheduleNotes(e.target.value)}
                maxLength={200}
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
                onKeyDown={(e) => { if (e.key === 'Enter') handleScheduleSubmit(); }}
              />
              <button
                type="button"
                onClick={handleScheduleSubmit}
                disabled={!scheduleDate}
                className="w-full rounded-lg bg-primary text-primary-foreground py-2 text-sm font-medium disabled:opacity-40 hover:bg-primary/90 transition-colors"
              >
                Schedule appointment
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
