import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Handshake, Plus, Search, Building2, ChevronRight, AlertCircle } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';

interface ClientOrg { id: string; name: string; isActive: boolean; }
interface Provider { id: string; displayName: string; hasDirectApproved: boolean; }
interface AssignmentSummary {
  id: string; assignmentNumber: string; assignmentType: string; status: string;
  propertyName: string; title: string; priority: string | null;
  estimatedBudget: number | null; clientOrg: { name: string } | null;
  assignedProvider: { displayName: string } | null;
  createdAt: string;
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', invited: 'Invited', accepted: 'Accepted', declined: 'Declined',
  in_progress: 'In Progress', provider_marked_complete: 'Submitted',
  changes_requested: 'Changes Requested', completion_rejected: 'Rejected',
  admin_approved: 'Approved', ready_for_invoice: 'Invoice Ready',
  invoiced: 'Invoiced', cancelled: 'Cancelled',
};
const STATUS_VARIANTS: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  draft: 'secondary', invited: 'outline', accepted: 'default',
  declined: 'destructive', in_progress: 'default', admin_approved: 'default',
  ready_for_invoice: 'default', invoiced: 'secondary', cancelled: 'destructive',
};

export default function AdminDirectPage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { token } = useAuth();

  const [assignments, setAssignments] = useState<AssignmentSummary[]>([]);
  const [clientOrgs, setClientOrgs] = useState<ClientOrg[]>([]);
  const [approvedProviders, setApprovedProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterOrg, setFilterOrg] = useState('all');
  const [showCreateDialog, setShowCreateDialog] = useState(false);

  // Create form state
  const [form, setForm] = useState({
    clientOrgId: '', assignmentType: 'direct', propertyName: '', title: '',
    description: '', priority: 'normal', estimatedBudget: '',
    requestedCompletionDate: '', appointmentDatetime: '',
    mapLink: '', locationNote: '', adminNotes: '', providerIds: [] as string[],
    sendToAll: false,
  });
  const [saving, setSaving] = useState(false);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const loadData = () => {
    setLoading(true);
    Promise.all([
      fetch('/api/admin/direct/assignments', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/admin/direct/client-orgs', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/admin/direct/providers?approved=true', { headers: authHeaders }).then(r => r.json()),
    ]).then(([a, o, p]) => {
      setAssignments(Array.isArray(a) ? a : []);
      setClientOrgs(Array.isArray(o) ? o : []);
      setApprovedProviders(Array.isArray(p) ? p : []);
      setLoading(false);
    }).catch(() => setLoading(false));
  };

  useEffect(() => { if (token) loadData(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = assignments.filter(a => {
    const matchSearch = !search || a.title.toLowerCase().includes(search.toLowerCase()) ||
      a.propertyName.toLowerCase().includes(search.toLowerCase()) ||
      a.assignmentNumber.toLowerCase().includes(search.toLowerCase());
    const matchStatus = filterStatus === 'all' || a.status === filterStatus;
    const matchOrg = filterOrg === 'all' || a.clientOrg?.name === filterOrg;
    return matchSearch && matchStatus && matchOrg;
  });

  const handleCreate = async () => {
    if (!form.clientOrgId || !form.propertyName || !form.title || !form.description) {
      toast({ title: 'Missing fields', description: 'Client org, property, title and description are required.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/admin/direct/assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          ...form,
          estimatedBudget: form.estimatedBudget ? parseFloat(form.estimatedBudget) : null,
          providerIds: form.sendToAll ? [] : form.providerIds,
          sendToAll: form.sendToAll,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const created = await res.json();
      toast({ title: 'Assignment created', description: `${created.assignmentNumber} — ${created.title}` });
      setShowCreateDialog(false);
      setForm({ clientOrgId: '', assignmentType: 'direct', propertyName: '', title: '', description: '', priority: 'normal', estimatedBudget: '', requestedCompletionDate: '', appointmentDatetime: '', mapLink: '', locationNote: '', adminNotes: '', providerIds: [], sendToAll: false });
      loadData();
    } catch {
      toast({ title: 'Error', description: 'Failed to create assignment.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary/10">
              <Handshake className="h-5 w-5 text-secondary" />
            </div>
            <div>
              <h1 className="text-xl font-display font-bold text-foreground">Hasi Direct</h1>
              <p className="text-sm text-muted-foreground">Private client assignments</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/direct/client-orgs')}>
              <Building2 className="h-4 w-4 mr-1.5" />
              Client Orgs
            </Button>
            <Button size="sm" onClick={() => setShowCreateDialog(true)}>
              <Plus className="h-4 w-4 mr-1.5" />
              New Assignment
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(['draft','invited','accepted','in_progress'] as const).map(s => (
            <Card key={s} className="cursor-pointer hover:border-secondary/40 transition-colors"
              onClick={() => setFilterStatus(s === filterStatus ? 'all' : s)}>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground capitalize mb-1">{STATUS_LABELS[s]}</p>
                <p className="text-2xl font-bold">{assignments.filter(a => a.status === s).length}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Filters */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Search assignments…" className="pl-9" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-40"><SelectValue placeholder="All statuses" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {Object.entries(STATUS_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterOrg} onValueChange={setFilterOrg}>
            <SelectTrigger className="w-44"><SelectValue placeholder="All orgs" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All client orgs</SelectItem>
              {clientOrgs.map(o => <SelectItem key={o.id} value={o.name}>{o.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        {loading ? (
          <div className="space-y-2">
            {[1,2,3,4].map(i => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="flex items-center gap-3 py-12 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              {assignments.length === 0 ? 'No assignments yet. Create your first one.' : 'No assignments match the current filters.'}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {filtered.map(a => (
              <Card key={a.id} className="cursor-pointer hover:border-secondary/40 transition-colors"
                onClick={() => navigate(`/admin/direct/assignments/${a.id}`)}>
                <CardContent className="p-4 flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-0.5">
                      <span className="text-xs font-mono text-muted-foreground">{a.assignmentNumber}</span>
                      <Badge variant={STATUS_VARIANTS[a.status] ?? 'secondary'}>{STATUS_LABELS[a.status] ?? a.status}</Badge>
                      {a.assignmentType === 'private_opportunity' && (
                        <Badge variant="outline" className="text-xs">Multi-bid</Badge>
                      )}
                      {a.priority && a.priority !== 'normal' && (
                        <Badge variant={a.priority === 'urgent' || a.priority === 'high' ? 'destructive' : 'outline'} className="capitalize text-xs">{a.priority}</Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-medium text-sm">{a.propertyName} — {a.title}</span>
                      {a.clientOrg && <span className="text-xs text-muted-foreground">{a.clientOrg.name}</span>}
                      {a.assignedProvider && <span className="text-xs text-muted-foreground">→ {a.assignedProvider.displayName}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {a.estimatedBudget != null && (
                      <span className="text-sm font-medium text-muted-foreground">AWG {a.estimatedBudget.toLocaleString()}</span>
                    )}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Create Assignment Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Hasi Direct Assignment</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
            <div className="sm:col-span-2">
              <Label>Client Organization *</Label>
              <Select value={form.clientOrgId} onValueChange={v => setForm(f => ({ ...f, clientOrgId: v }))}>
                <SelectTrigger className="mt-1"><SelectValue placeholder="Select client org" /></SelectTrigger>
                <SelectContent>
                  {clientOrgs.filter(o => o.isActive).map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Assignment Type *</Label>
              <Select
                value={form.sendToAll ? 'send_to_all' : form.assignmentType}
                onValueChange={v => {
                  if (v === 'send_to_all') {
                    setForm(f => ({ ...f, assignmentType: 'private_opportunity', sendToAll: true, providerIds: [] }));
                  } else {
                    setForm(f => ({ ...f, assignmentType: v, sendToAll: false, providerIds: [] }));
                  }
                }}
              >
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="direct">Direct (single provider)</SelectItem>
                  <SelectItem value="private_opportunity">Private Opportunity (multi-bid)</SelectItem>
                  <SelectItem value="send_to_all">Send to All (first come, first served)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={v => setForm(f => ({ ...f, priority: v }))}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="normal">Normal</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="urgent">Urgent</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Property Name *</Label>
              <Input className="mt-1" placeholder="e.g. Eagle Beach Resort" value={form.propertyName} onChange={e => setForm(f => ({ ...f, propertyName: e.target.value }))} />
            </div>

            <div>
              <Label>Estimated Budget (AWG)</Label>
              <Input className="mt-1" type="number" min={0} placeholder="0.00" value={form.estimatedBudget} onChange={e => setForm(f => ({ ...f, estimatedBudget: e.target.value }))} />
            </div>

            <div className="sm:col-span-2">
              <Label>Job Title *</Label>
              <Input className="mt-1" placeholder="Brief title of the work" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
            </div>

            <div className="sm:col-span-2">
              <Label>Description *</Label>
              <textarea
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[100px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                placeholder="Describe the work in detail…"
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              />
            </div>

            <div>
              <Label>Requested Completion Date</Label>
              <Input className="mt-1" type="date" value={form.requestedCompletionDate} onChange={e => setForm(f => ({ ...f, requestedCompletionDate: e.target.value }))} />
            </div>

            <div>
              <Label>Appointment Date & Time</Label>
              <Input className="mt-1" type="datetime-local" value={form.appointmentDatetime} onChange={e => setForm(f => ({ ...f, appointmentDatetime: e.target.value }))} />
            </div>

            <div>
              <Label>Map Link</Label>
              <Input
                className="mt-1"
                type="url"
                placeholder="https://maps.google.com/…"
                value={form.mapLink}
                onChange={e => setForm(f => ({ ...f, mapLink: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground mt-1">Paste a Google Maps or similar link — providers can open it directly.</p>
            </div>

            <div>
              <Label>Location note <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input
                className="mt-1"
                placeholder="Unit 3, second floor · Blue gate at back…"
                maxLength={150}
                value={form.locationNote}
                onChange={e => setForm(f => ({ ...f, locationNote: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground mt-1">Plain text only, max 150 characters. Do not include access codes — share those via WhatsApp.</p>
            </div>

            <div className="sm:col-span-2">
              <Label>Internal Admin Notes</Label>
              <textarea
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[72px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                placeholder="Not visible to providers or clients…"
                value={form.adminNotes}
                onChange={e => setForm(f => ({ ...f, adminNotes: e.target.value }))}
              />
            </div>

            {/* Provider selection */}
            <div className="sm:col-span-2">
              {form.sendToAll ? (
                <div className="rounded-md border border-secondary/30 bg-secondary/5 px-4 py-3 text-sm text-secondary">
                  <p className="font-medium">All {approvedProviders.length} approved Hasi Direct provider{approvedProviders.length !== 1 ? 's' : ''} will be invited.</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Whoever accepts first claims the assignment. Others will see it is no longer available.</p>
                </div>
              ) : (
                <>
                  <Label>
                    {form.assignmentType === 'direct' ? 'Assign Provider' : 'Invite Providers (multi-bid)'}
                  </Label>
                  {approvedProviders.length === 0 ? (
                    <p className="text-xs text-muted-foreground mt-1">No Hasi Direct–approved providers found. Approve providers from the Providers page first.</p>
                  ) : form.assignmentType === 'direct' ? (
                    <Select
                      value={form.providerIds[0] ?? ''}
                      onValueChange={v => setForm(f => ({ ...f, providerIds: v ? [v] : [] }))}
                    >
                      <SelectTrigger className="mt-1"><SelectValue placeholder="Leave blank to save as draft" /></SelectTrigger>
                      <SelectContent>
                        {approvedProviders.map(p => <SelectItem key={p.id} value={p.id}>{p.displayName}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="mt-1 border rounded-md p-3 max-h-48 overflow-y-auto space-y-1">
                      {approvedProviders.map(p => (
                        <label key={p.id} className="flex items-center gap-2 cursor-pointer hover:bg-muted px-2 py-1 rounded">
                          <input
                            type="checkbox"
                            className="rounded"
                            checked={form.providerIds.includes(p.id)}
                            onChange={e => setForm(f => ({
                              ...f,
                              providerIds: e.target.checked
                                ? [...f.providerIds, p.id]
                                : f.providerIds.filter(id => id !== p.id),
                            }))}
                          />
                          <span className="text-sm">{p.displayName}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={saving}>
              {saving ? 'Creating…' : form.providerIds.length > 0 ? 'Create & Invite' : 'Save as Draft'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
