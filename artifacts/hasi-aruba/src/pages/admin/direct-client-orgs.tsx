import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { ArrowLeft, Building2, Plus, Pencil } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';

interface ClientOrg {
  id: string; name: string; financeEmail: string; generalContactEmail: string | null;
  contactPhone: string | null; billingAddress: string | null; defaultCurrency: string;
  preferredInvoiceLanguage: string; invoiceCutoffDay: number; invoiceSchedule: string;
  paymentProcessingNotes: string | null; invoiceRequirements: string | null;
  adminNotes: string | null; isActive: boolean; createdAt: string;
}

const BLANK_FORM = {
  name: '', financeEmail: '', generalContactEmail: '', contactPhone: '',
  billingAddress: '', defaultCurrency: 'AWG', preferredInvoiceLanguage: 'en',
  invoiceCutoffDay: '25', invoiceSchedule: 'monthly',
  paymentProcessingNotes: '', invoiceRequirements: '', adminNotes: '', isActive: true,
};

export default function AdminDirectClientOrgsPage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { token } = useAuth();
  const [orgs, setOrgs] = useState<ClientOrg[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ClientOrg | null>(null);
  const [form, setForm] = useState({ ...BLANK_FORM });
  const [saving, setSaving] = useState(false);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const load = () => {
    setLoading(true);
    fetch('/api/admin/direct/client-orgs', { headers: authHeaders })
      .then(r => r.json()).then(data => { setOrgs(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...BLANK_FORM });
    setDialogOpen(true);
  };

  const openEdit = (org: ClientOrg) => {
    setEditing(org);
    setForm({
      name: org.name, financeEmail: org.financeEmail,
      generalContactEmail: org.generalContactEmail ?? '',
      contactPhone: org.contactPhone ?? '',
      billingAddress: org.billingAddress ?? '',
      defaultCurrency: org.defaultCurrency,
      preferredInvoiceLanguage: org.preferredInvoiceLanguage,
      invoiceCutoffDay: String(org.invoiceCutoffDay),
      invoiceSchedule: org.invoiceSchedule,
      paymentProcessingNotes: org.paymentProcessingNotes ?? '',
      invoiceRequirements: org.invoiceRequirements ?? '',
      adminNotes: org.adminNotes ?? '',
      isActive: org.isActive,
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name || !form.financeEmail) {
      toast({ title: 'Missing fields', description: 'Name and Finance Email are required.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    const payload = {
      ...form,
      invoiceCutoffDay: parseInt(form.invoiceCutoffDay) || 25,
      generalContactEmail: form.generalContactEmail || null,
      contactPhone: form.contactPhone || null,
      billingAddress: form.billingAddress || null,
      paymentProcessingNotes: form.paymentProcessingNotes || null,
      invoiceRequirements: form.invoiceRequirements || null,
      adminNotes: form.adminNotes || null,
    };
    try {
      const url = editing
        ? `/api/admin/direct/client-orgs/${editing.id}`
        : '/api/admin/direct/client-orgs';
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await res.text());
      toast({ title: editing ? 'Client org updated' : 'Client org created', description: form.name });
      setDialogOpen(false);
      load();
    } catch {
      toast({ title: 'Error', description: 'Failed to save.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const setActive = async (org: ClientOrg, isActive: boolean) => {
    await fetch(`/api/admin/direct/client-orgs/${org.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ isActive }),
    });
    load();
  };

  return (
    <AdminLayout>
      <div className="max-w-4xl space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => navigate('/admin/direct')}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-muted-foreground" />
              <h1 className="text-xl font-display font-bold">Property Operations — Organizations</h1>
            </div>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            New Organization
          </Button>
        </div>

        {/* Org list */}
        {loading ? (
          <div className="space-y-2">
            {[1,2].map(i => <div key={i} className="h-20 rounded-lg bg-muted animate-pulse" />)}
          </div>
        ) : orgs.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">
              No client organizations yet. Create the first one.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {orgs.map(org => (
              <Card key={org.id} className="cursor-pointer hover:border-secondary/40 transition-colors"
                onClick={() => navigate(`/admin/property-ops/orgs/${org.id}`)}>
                <CardContent className="p-5 flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="font-semibold">{org.name}</span>
                      <Badge variant={org.isActive ? 'default' : 'secondary'}>{org.isActive ? 'Active' : 'Inactive'}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{org.financeEmail}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {org.invoiceSchedule} invoicing · {org.defaultCurrency} · cutoff day {org.invoiceCutoffDay}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0" onClick={e => e.stopPropagation()}>
                    {org.isActive ? (
                      <Button variant="outline" size="sm" onClick={() => setActive(org, false)}>Deactivate</Button>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => setActive(org, true)}>Activate</Button>
                    )}
                    <Button variant="outline" size="icon" onClick={() => openEdit(org)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Organization' : 'New Organization'}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
            <div className="sm:col-span-2">
              <Label>Organization Name *</Label>
              <Input className="mt-1" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Lucha Aruba" />
            </div>
            <div>
              <Label>Finance Email *</Label>
              <Input className="mt-1" type="email" value={form.financeEmail} onChange={e => setForm(f => ({ ...f, financeEmail: e.target.value }))} placeholder="finance@example.com" />
            </div>
            <div>
              <Label>General Contact Email</Label>
              <Input className="mt-1" type="email" value={form.generalContactEmail} onChange={e => setForm(f => ({ ...f, generalContactEmail: e.target.value }))} placeholder="info@example.com" />
            </div>
            <div>
              <Label>Contact Phone</Label>
              <Input className="mt-1" value={form.contactPhone} onChange={e => setForm(f => ({ ...f, contactPhone: e.target.value }))} placeholder="+297 000 0000" />
            </div>
            <div>
              <Label>Default Currency</Label>
              <Select value={form.defaultCurrency} onValueChange={v => setForm(f => ({ ...f, defaultCurrency: v }))}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="AWG">AWG</SelectItem>
                  <SelectItem value="USD">USD</SelectItem>
                  <SelectItem value="EUR">EUR</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Invoice Language</Label>
              <Select value={form.preferredInvoiceLanguage} onValueChange={v => setForm(f => ({ ...f, preferredInvoiceLanguage: v }))}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">English</SelectItem>
                  <SelectItem value="nl">Dutch</SelectItem>
                  <SelectItem value="pap">Papiamento</SelectItem>
                  <SelectItem value="es">Spanish</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Invoice Schedule</Label>
              <Select value={form.invoiceSchedule} onValueChange={v => setForm(f => ({ ...f, invoiceSchedule: v }))}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Invoice Cutoff Day</Label>
              <Input className="mt-1" type="number" min={1} max={31} value={form.invoiceCutoffDay} onChange={e => setForm(f => ({ ...f, invoiceCutoffDay: e.target.value }))} />
            </div>
            <div className="sm:col-span-2">
              <Label>Billing Address</Label>
              <Input className="mt-1" value={form.billingAddress} onChange={e => setForm(f => ({ ...f, billingAddress: e.target.value }))} />
            </div>
            <div className="sm:col-span-2">
              <Label>Payment Processing Notes</Label>
              <textarea className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[72px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                value={form.paymentProcessingNotes} onChange={e => setForm(f => ({ ...f, paymentProcessingNotes: e.target.value }))}
                placeholder="Bank details, payment terms…" />
            </div>
            <div className="sm:col-span-2">
              <Label>Invoice Requirements</Label>
              <textarea className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[72px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                value={form.invoiceRequirements} onChange={e => setForm(f => ({ ...f, invoiceRequirements: e.target.value }))}
                placeholder="PO number required, specific line items…" />
            </div>
            <div className="sm:col-span-2">
              <Label>Admin Notes (internal)</Label>
              <textarea className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[72px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                value={form.adminNotes} onChange={e => setForm(f => ({ ...f, adminNotes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
