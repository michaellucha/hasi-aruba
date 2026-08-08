import { useLocation, useParams } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ArrowLeft, User, Calendar, DollarSign, Pencil, X,
  CheckCircle2, Clock, Loader2, Phone, Mail, AlertCircle, MessageSquare,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import { useState, useEffect } from 'react';
import { useGetAdminJob } from '@workspace/api-client-react';
import { format } from 'date-fns';

/** Decode the `sub` claim from a JWT without verifying the signature. */
function decodeTokenSub(token: string): string | null {
  try {
    const segment = token.split('.')[1];
    const json = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as Record<string, unknown>;
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

const JOB_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  selected:              { label: 'Selected',              cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  inspection_scheduled:  { label: 'Inspection Scheduled',  cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  inspection_completed:  { label: 'Inspection Completed',  cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  in_progress:           { label: 'In Progress',           cls: 'bg-[#EAF9F7] text-secondary border-secondary/30' },
  work_in_progress:      { label: 'In Progress',           cls: 'bg-[#EAF9F7] text-secondary border-secondary/30' },
  awaiting_confirmation: { label: 'Awaiting Confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completion_pending:    { label: 'Awaiting Confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completed:             { label: 'Completed',             cls: 'bg-green-50 text-green-700 border-green-200' },
  cancelled:             { label: 'Cancelled',             cls: 'bg-muted text-muted-foreground/70 border-border' },
  dispute:               { label: 'Dispute',               cls: 'bg-red-50 text-red-700 border-red-200' },
};

function StatusBadge({ status }: { status: string }) {
  const cfg = JOB_STATUS_LABELS[status] ?? { label: status, cls: 'bg-muted text-muted-foreground border-border' };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

interface EditForm {
  title: string;
  description: string;
  categoryId: string;
  areaId: string;
  preferredDate: string;
  isFlexibleDate: boolean;
  isUrgent: boolean;
  address: string;
  clarificationNotes: string;
}

export default function AdminJobDetailPage() {
  const [, navigate] = useLocation();
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const { token } = useAuth();
  const ah = () => ({ Authorization: `Bearer ${token}` });

  const { data, isLoading, refetch } = useGetAdminJob(params.id);

  // Chat conversation resolution
  const [chatConvId, setChatConvId] = useState<string | null>(null);
  const [chatUnread, setChatUnread] = useState(0);

  useEffect(() => {
    if (!data?.request?.id) return;
    const requestId = data.request.id;
    const headers = ah();

    fetch(`/api/jobs/by-request/${requestId}/conversation`, { headers })
      .then(r => r.ok ? r.json() as Promise<{ conversationId: string }> : null)
      .then(j => {
        if (!j?.conversationId) return;
        setChatConvId(j.conversationId);
        // Fetch unread count for this admin
        return fetch(`/api/admin/jobs/${j.conversationId}/conversations`, { headers })
          .then(r => r.ok ? r.json() as Promise<{ isParticipant: boolean; participants: { participantType: string; userId: string | null; removedAt: string | null; unreadCount: number }[] }> : null)
          .then(meta => {
            if (!meta?.isParticipant) return;
            const adminSub = token ? decodeTokenSub(token) : null;
            const adminPart = meta.participants.find(
              p => p.participantType === 'admin' && p.userId === adminSub && !p.removedAt,
            );
            if (adminPart) setChatUnread(adminPart.unreadCount);
          });
      })
      .catch(() => {});
  }, [data?.request?.id, token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edit panel
  const [editPanel, setEditPanel] = useState(false);
  const [editForm, setEditForm] = useState<EditForm>({
    title: '', description: '', categoryId: '', areaId: '',
    preferredDate: '', isFlexibleDate: false, isUrgent: false,
    address: '', clarificationNotes: '',
  });
  const [editSaving, setEditSaving] = useState(false);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [areas, setAreas] = useState<{ id: string; name: string }[]>([]);

  const openEditPanel = () => {
    if (!data) return;
    setEditForm({
      title: data.request.title ?? '',
      description: data.request.description,
      categoryId: data.request.categoryId,
      areaId: data.request.areaId,
      preferredDate: data.request.preferredDate ?? '',
      isFlexibleDate: data.request.isFlexibleDate,
      isUrgent: data.request.isUrgent,
      address: data.request.address ?? '',
      clarificationNotes: data.request.clarificationNotes ?? '',
    });
    setEditPanel(true);
    if (categories.length === 0) {
      fetch('/api/categories', { headers: ah() })
        .then(r => r.ok ? r.json() : [])
        .then((cs: { id: string; name: string }[]) => setCategories(Array.isArray(cs) ? cs : []))
        .catch(() => {});
    }
    if (areas.length === 0) {
      fetch('/api/areas', { headers: ah() })
        .then(r => r.ok ? r.json() : [])
        .then((as: { id: string; name: string }[]) => setAreas(Array.isArray(as) ? as : []))
        .catch(() => {});
    }
  };

  const handleEditSave = async () => {
    if (!data) return;
    setEditSaving(true);
    try {
      const res = await fetch(`/api/admin/requests/${data.request.id}/details`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({
          // undefined values are stripped by JSON.stringify — omit rather than null for required fields
          ...(editForm.title.trim() ? { title: editForm.title.trim() } : {}),
          description: editForm.description,
          categoryId: editForm.categoryId || undefined,
          areaId: editForm.areaId || undefined,
          preferredDate: editForm.preferredDate || null,
          isFlexibleDate: editForm.isFlexibleDate,
          isUrgent: editForm.isUrgent,
          address: editForm.address.trim() || null,
          clarificationNotes: editForm.clarificationNotes.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? 'Failed to save');
      }
      toast({ title: 'Request details updated' });
      setEditPanel(false);
      refetch();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed to save changes.', variant: 'destructive' });
    } finally {
      setEditSaving(false);
    }
  };

  if (isLoading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center py-24 text-muted-foreground gap-3">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-sm">Loading job…</span>
        </div>
      </AdminLayout>
    );
  }

  if (!data) {
    return (
      <AdminLayout>
        <div className="flex flex-col items-center justify-center py-24 gap-3 text-muted-foreground">
          <AlertCircle className="h-8 w-8 opacity-40" />
          <p className="text-sm">Job not found.</p>
          <Button variant="outline" size="sm" onClick={() => navigate('/admin/jobs')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Jobs
          </Button>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-4xl">
        {/* Header */}
        <div className="flex items-start gap-4">
          <Button variant="ghost" size="sm" className="mt-0.5 shrink-0" onClick={() => navigate('/admin/jobs')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="font-display text-2xl font-bold font-mono">{data.jobNumber}</h1>
              <StatusBadge status={data.status} />
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Request <span className="font-mono">{data.request.requestNumber}</span>
              {' · '}{data.request.title ?? 'Untitled request'}
            </p>
          </div>
          {chatConvId && (
            <div className="relative shrink-0 mt-0.5">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => navigate(`/admin/conversations/${chatConvId}`)}
              >
                <MessageSquare className="h-4 w-4" />
                Chat
              </Button>
              {chatUnread > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white leading-none">
                  {chatUnread > 9 ? '9+' : chatUnread}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Provider */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <User className="h-4 w-4 text-muted-foreground" />
                Provider
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="font-semibold">{data.provider.displayName}</p>
              {data.quote && data.quote.quotePrice != null && (
                <p className="text-sm text-muted-foreground mt-1">
                  Quote: <span className="font-medium text-foreground">AWG {data.quote.quotePrice.toLocaleString()}</span>
                </p>
              )}
            </CardContent>
          </Card>

          {/* Appointment */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                Appointment
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.proposedAppointmentAt ? (
                <div className="space-y-1">
                  <p className="font-semibold">{format(new Date(data.proposedAppointmentAt), 'EEE d MMM yyyy')}</p>
                  <p className="text-sm text-muted-foreground">
                    {format(new Date(data.proposedAppointmentAt), 'HH:mm')}
                    {data.appointmentWindowEndAt && ` – ${format(new Date(data.appointmentWindowEndAt), 'HH:mm')}`}
                  </p>
                  {data.appointmentConfirmedAt ? (
                    <div className="flex items-center gap-1 text-xs text-green-600 font-medium">
                      <CheckCircle2 className="h-3 w-3" /> Confirmed
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 text-xs text-amber-600">
                      <Clock className="h-3 w-3" /> Awaiting confirmation
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Not scheduled</p>
              )}
            </CardContent>
          </Card>

          {/* Price */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-muted-foreground" />
                Price
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.finalPrice != null ? (
                <p className="font-semibold text-lg">AWG {data.finalPrice.toLocaleString()}</p>
              ) : (
                <p className="text-sm text-muted-foreground">Not set</p>
              )}
              <p className="text-xs text-muted-foreground mt-1">
                Created {format(new Date(data.createdAt), 'MMM d, yyyy')}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Request details */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Request Details</CardTitle>
              {!editPanel && (
                <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={openEditPanel}>
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {!editPanel ? (
              <>
                {/* Read view */}
                <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Title</span>
                    <p className="mt-0.5 font-medium">{data.request.title ?? '—'}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Category</span>
                    <p className="mt-0.5">{data.request.categoryName ?? data.request.categoryId}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Area</span>
                    <p className="mt-0.5">{data.request.areaName ?? data.request.areaId}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Preferred Date</span>
                    <p className="mt-0.5">{data.request.preferredDate ?? '—'}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Flexible</span>
                    <p className="mt-0.5">{data.request.isFlexibleDate ? 'Yes' : 'No'}</p>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Urgent</span>
                    <p className="mt-0.5">{data.request.isUrgent ? 'Yes' : 'No'}</p>
                  </div>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground uppercase tracking-wide">Description</span>
                  <p className="mt-0.5 whitespace-pre-wrap">{data.request.description}</p>
                </div>
                {data.request.address && (
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Address</span>
                    <p className="mt-0.5">{data.request.address}</p>
                  </div>
                )}
                {data.request.clarificationNotes && (
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Clarification Notes</span>
                    <p className="mt-0.5">{data.request.clarificationNotes}</p>
                  </div>
                )}
                {data.quote?.notes && (
                  <div>
                    <span className="text-xs text-muted-foreground uppercase tracking-wide">Provider Quote Notes</span>
                    <p className="mt-0.5 italic text-muted-foreground">{data.quote.notes}</p>
                  </div>
                )}
              </>
            ) : (
              /* Edit form */
              <div className="space-y-4 border-t pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-blue-700 flex items-center gap-1.5">
                    <Pencil className="h-3.5 w-3.5" /> Editing request details
                  </p>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => setEditPanel(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-medium">Title</Label>
                  <Input
                    className="text-sm h-9"
                    value={editForm.title}
                    onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))}
                    placeholder="e.g. Fix leaking kitchen tap"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Category</Label>
                    <Select value={editForm.categoryId} onValueChange={v => setEditForm(f => ({ ...f, categoryId: v }))}>
                      <SelectTrigger className="text-sm h-9">
                        <SelectValue placeholder="Select category" />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map(c => (
                          <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Area</Label>
                    <Select value={editForm.areaId} onValueChange={v => setEditForm(f => ({ ...f, areaId: v }))}>
                      <SelectTrigger className="text-sm h-9">
                        <SelectValue placeholder="Select area" />
                      </SelectTrigger>
                      <SelectContent>
                        {areas.map(a => (
                          <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-medium">Description <span className="text-red-500">*</span></Label>
                  <Textarea
                    value={editForm.description}
                    onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))}
                    rows={4}
                    className="text-sm"
                    placeholder="Describe the work required…"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Preferred Date</Label>
                    <Input
                      type="date"
                      className="text-sm h-9"
                      value={editForm.preferredDate}
                      onChange={e => setEditForm(f => ({ ...f, preferredDate: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Flags</Label>
                    <div className="flex flex-col gap-1.5 pt-1">
                      <label className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editForm.isFlexibleDate}
                          onChange={e => setEditForm(f => ({ ...f, isFlexibleDate: e.target.checked }))}
                          className="rounded"
                        />
                        Flexible date
                      </label>
                      <label className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editForm.isUrgent}
                          onChange={e => setEditForm(f => ({ ...f, isUrgent: e.target.checked }))}
                          className="rounded"
                        />
                        Urgent
                      </label>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-medium">Address <span className="text-muted-foreground font-normal">(private)</span></Label>
                  <Input
                    className="text-sm h-9"
                    value={editForm.address}
                    onChange={e => setEditForm(f => ({ ...f, address: e.target.value }))}
                    placeholder="Street address"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-medium">Clarification Notes</Label>
                  <Textarea
                    value={editForm.clarificationNotes}
                    onChange={e => setEditForm(f => ({ ...f, clarificationNotes: e.target.value }))}
                    rows={2}
                    className="text-sm"
                    placeholder="Additional notes or clarifications…"
                  />
                </div>

                <div className="flex gap-2 pt-1">
                  <Button
                    size="sm"
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                    disabled={editSaving || !editForm.description.trim()}
                    onClick={handleEditSave}
                  >
                    {editSaving ? 'Saving…' : 'Save Changes'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditPanel(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Customer contact */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Customer Contact</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="font-medium">{data.request.fullName}</p>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Mail className="h-3.5 w-3.5 shrink-0" />
              <a href={`mailto:${data.request.email}`} className="hover:underline">{data.request.email}</a>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Phone className="h-3.5 w-3.5 shrink-0" />
              <span>{data.request.whatsapp}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
