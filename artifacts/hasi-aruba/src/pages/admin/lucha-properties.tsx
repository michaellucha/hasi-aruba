import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Home, Plus, Search, Pencil, Trash2, Lock, Eye, EyeOff, Star,
  ChevronRight, AlertCircle, MapPin, Shield, ArrowLeft, ExternalLink,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';

// ─── Types ────────────────────────────────────────────────────────────────────

interface LuchaProperty {
  id: string;
  name: string;
  address: string;
  mapLink: string | null;
  accessInstructions: string | null;
  notes: string | null;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface LuchaPropertyDetail extends LuchaProperty {
  credentials: {
    id: string;
    propertyId: string;
    smartLockCode: string | null;
    keyboxCode: string | null;
    alarmCode: string | null;
    sensitiveNotes: string | null;
    updatedBy: string;
    updatedAt: string;
  } | null;
}

const BLANK_FORM = {
  name: '',
  address: '',
  mapLink: '',
  accessInstructions: '',
  notes: '',
  smartLockCode: '',
  keyboxCode: '',
  alarmCode: '',
  sensitiveNotes: '',
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function AdminLuchaPropertiesPage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { token } = useAuth();

  const [properties, setProperties] = useState<LuchaProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [editing, setEditing] = useState<LuchaPropertyDetail | null>(null);
  const [form, setForm] = useState({ ...BLANK_FORM });
  const [saving, setSaving] = useState(false);
  const [showCredentials, setShowCredentials] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<LuchaProperty | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const loadProperties = () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (showInactive) params.set('includeInactive', 'true');
    fetch(`/api/admin/properties/lucha?${params}`, { headers: authHeaders })
      .then(r => r.json())
      .then(data => { setProperties(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { if (token) loadProperties(); }, [token, showInactive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search debounce
  useEffect(() => {
    const timer = setTimeout(() => { if (token) loadProperties(); }, 300);
    return () => clearTimeout(timer);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const openCreate = () => {
    setEditing(null);
    setForm({ ...BLANK_FORM });
    setShowCredentials(false);
    setDialogOpen(true);
  };

  const openEdit = async (p: LuchaProperty) => {
    try {
      const res = await fetch(`/api/admin/properties/lucha/${p.id}`, { headers: authHeaders });
      if (!res.ok) throw new Error();
      const detail: LuchaPropertyDetail = await res.json();
      setEditing(detail);
      setForm({
        name: detail.name,
        address: detail.address,
        mapLink: detail.mapLink ?? '',
        accessInstructions: detail.accessInstructions ?? '',
        notes: detail.notes ?? '',
        smartLockCode: detail.credentials?.smartLockCode ?? '',
        keyboxCode: detail.credentials?.keyboxCode ?? '',
        alarmCode: detail.credentials?.alarmCode ?? '',
        sensitiveNotes: detail.credentials?.sensitiveNotes ?? '',
      });
      setShowCredentials(false);
      setDialogOpen(true);
    } catch {
      toast({ title: 'Error', description: 'Failed to load property details.', variant: 'destructive' });
    }
  };

  const openDetail = async (p: LuchaProperty) => {
    try {
      const res = await fetch(`/api/admin/properties/lucha/${p.id}`, { headers: authHeaders });
      if (!res.ok) throw new Error();
      const detail: LuchaPropertyDetail = await res.json();
      setEditing(detail);
      setShowCredentials(false);
      setDetailOpen(true);
    } catch {
      toast({ title: 'Error', description: 'Failed to load property details.', variant: 'destructive' });
    }
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.address.trim()) {
      toast({ title: 'Missing fields', description: 'Name and address are required.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        address: form.address.trim(),
        mapLink: form.mapLink.trim() || null,
        accessInstructions: form.accessInstructions.trim() || null,
        notes: form.notes.trim() || null,
        smartLockCode: form.smartLockCode.trim() || null,
        keyboxCode: form.keyboxCode.trim() || null,
        alarmCode: form.alarmCode.trim() || null,
        sensitiveNotes: form.sensitiveNotes.trim() || null,
      };
      const url = editing ? `/api/admin/properties/lucha/${editing.id}` : '/api/admin/properties/lucha';
      const method = editing ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await res.text());
      toast({ title: editing ? 'Property updated' : 'Property created', description: form.name });
      setDialogOpen(false);
      loadProperties();
    } catch {
      toast({ title: 'Error', description: 'Failed to save property.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/admin/properties/lucha/${deleteTarget.id}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!res.ok) throw new Error();
      toast({ title: 'Property deactivated', description: deleteTarget.name });
      setDeleteTarget(null);
      loadProperties();
    } catch {
      toast({ title: 'Error', description: 'Failed to deactivate property.', variant: 'destructive' });
    }
  };

  const handleReactivate = async (p: LuchaProperty) => {
    try {
      const res = await fetch(`/api/admin/properties/lucha/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ isActive: true }),
      });
      if (!res.ok) throw new Error();
      toast({ title: 'Property reactivated', description: p.name });
      loadProperties();
    } catch {
      toast({ title: 'Error', description: 'Failed to reactivate property.', variant: 'destructive' });
    }
  };

  const filtered = properties.filter(p =>
    !search.trim() ||
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    p.address.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => navigate('/admin/direct')}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Back
            </Button>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary/10">
              <Home className="h-5 w-5 text-secondary" />
            </div>
            <div>
              <h1 className="text-xl font-display font-bold text-foreground">Lucha Properties</h1>
              <p className="text-sm text-muted-foreground">Admin-managed property directory</p>
            </div>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4 mr-1.5" />
            New Property
          </Button>
        </div>

        {/* Filters */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search properties…"
              className="pl-9"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <Button
            variant={showInactive ? 'default' : 'outline'}
            size="sm"
            onClick={() => setShowInactive(v => !v)}
          >
            {showInactive ? 'Showing all' : 'Active only'}
          </Button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground mb-1">Total Properties</p>
              <p className="text-2xl font-bold">{properties.length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground mb-1">Active</p>
              <p className="text-2xl font-bold">{properties.filter(p => p.isActive).length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground mb-1">Inactive</p>
              <p className="text-2xl font-bold">{properties.filter(p => !p.isActive).length}</p>
            </CardContent>
          </Card>
        </div>

        {/* List */}
        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3].map(i => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="flex items-center gap-3 py-12 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              {properties.length === 0 ? 'No properties yet. Create your first one.' : 'No properties match your search.'}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {filtered.map(p => (
              <Card key={p.id} className={`hover:border-secondary/40 transition-colors ${!p.isActive ? 'opacity-60' : ''}`}>
                <CardContent className="p-4 flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-0.5">
                      <span className="font-medium text-sm">{p.name}</span>
                      {!p.isActive && <Badge variant="secondary" className="text-xs">Inactive</Badge>}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{p.address}</span>
                      {p.mapLink && (
                        <a
                          href={p.mapLink}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 text-blue-600 hover:underline"
                          onClick={e => e.stopPropagation()}
                        >
                          <ExternalLink className="h-3 w-3" /> Map
                        </a>
                      )}
                    </div>
                    {p.accessInstructions && (
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">{p.accessInstructions}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      title={`View reviews for ${p.name}`}
                      onClick={() => navigate(`/admin/hostfully/reviews?propertyId=${encodeURIComponent(p.id)}`)}
                    >
                      <Star className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => openDetail(p)}>
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => openEdit(p)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {p.isActive ? (
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(p)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-secondary hover:text-secondary text-xs px-2"
                        onClick={() => handleReactivate(p)}
                      >
                        Reactivate
                      </Button>
                    )}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Property' : 'New Lucha Property'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-5">
            {/* Property Info Section */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground border-b pb-1">Property Info</h3>
              <div className="space-y-1">
                <Label>Property Name *</Label>
                <Input
                  placeholder="e.g. Villa Mar Azul"
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>Address *</Label>
                <Input
                  placeholder="Full property address"
                  value={form.address}
                  onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>Google Maps Link</Label>
                <Input
                  placeholder="https://maps.google.com/…"
                  value={form.mapLink}
                  onChange={e => setForm(f => ({ ...f, mapLink: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>Access Instructions</Label>
                <Textarea
                  placeholder="Non-sensitive access notes (e.g. 'Enter through front gate, ring bell')"
                  value={form.accessInstructions}
                  onChange={e => setForm(f => ({ ...f, accessInstructions: e.target.value }))}
                  rows={2}
                />
              </div>
              <div className="space-y-1">
                <Label>Notes</Label>
                <Textarea
                  placeholder="General property notes"
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  rows={2}
                />
              </div>
            </div>

            {/* Secure Credentials Section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b pb-1">
                <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-amber-600" />
                  Secure Credentials
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => setShowCredentials(v => !v)}
                >
                  {showCredentials ? <EyeOff className="h-3.5 w-3.5 mr-1" /> : <Eye className="h-3.5 w-3.5 mr-1" />}
                  {showCredentials ? 'Hide' : 'Show'}
                </Button>
              </div>
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex items-start gap-2">
                <Shield className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                These credentials are stored securely and never visible to providers or returned in list responses. Only admins can view them via the detail endpoint.
              </p>
              {showCredentials && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label>Smart Lock Code</Label>
                    <Input
                      type="text"
                      placeholder="e.g. 1234#"
                      value={form.smartLockCode}
                      onChange={e => setForm(f => ({ ...f, smartLockCode: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Keybox Code</Label>
                    <Input
                      type="text"
                      placeholder="e.g. 5678"
                      value={form.keyboxCode}
                      onChange={e => setForm(f => ({ ...f, keyboxCode: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Alarm Code</Label>
                    <Input
                      type="text"
                      placeholder="e.g. 9012"
                      value={form.alarmCode}
                      onChange={e => setForm(f => ({ ...f, alarmCode: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Sensitive Notes</Label>
                    <Textarea
                      placeholder="Any other sensitive access details"
                      value={form.sensitiveNotes}
                      onChange={e => setForm(f => ({ ...f, sensitiveNotes: e.target.value }))}
                      rows={2}
                    />
                  </div>
                </div>
              )}
              {!showCredentials && (
                <p className="text-xs text-muted-foreground italic">Click "Show" to view or edit credentials.</p>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Property'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail View Dialog */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Home className="h-4 w-4" />
              {editing?.name ?? 'Property Detail'}
            </DialogTitle>
          </DialogHeader>

          {editing && (
            <div className="space-y-5">
              {/* Property Info */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold border-b pb-1">Property Info</h3>
                <div className="grid gap-2 text-sm">
                  <div><span className="font-medium text-muted-foreground">Address:</span> {editing.address}</div>
                  {editing.mapLink && (
                    <div>
                      <span className="font-medium text-muted-foreground">Map Link:</span>{' '}
                      <a href={editing.mapLink} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline flex items-center gap-1 inline-flex">
                        Open Map <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  )}
                  {editing.accessInstructions && (
                    <div><span className="font-medium text-muted-foreground">Access Instructions:</span> {editing.accessInstructions}</div>
                  )}
                  {editing.notes && (
                    <div><span className="font-medium text-muted-foreground">Notes:</span> {editing.notes}</div>
                  )}
                  <div>
                    <span className="font-medium text-muted-foreground">Status:</span>{' '}
                    <Badge variant={editing.isActive ? 'default' : 'secondary'}>{editing.isActive ? 'Active' : 'Inactive'}</Badge>
                  </div>
                  <div className="text-xs text-muted-foreground">Created by {editing.createdBy} on {new Date(editing.createdAt).toLocaleDateString()}</div>
                </div>
              </div>

              {/* Secure Credentials */}
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b pb-1">
                  <h3 className="text-sm font-semibold flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-amber-600" />
                    Secure Credentials
                  </h3>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setShowCredentials(v => !v)}
                  >
                    {showCredentials ? <EyeOff className="h-3.5 w-3.5 mr-1" /> : <Eye className="h-3.5 w-3.5 mr-1" />}
                    {showCredentials ? 'Hide' : 'Reveal'}
                  </Button>
                </div>
                {!showCredentials ? (
                  <p className="text-xs text-muted-foreground italic">Click "Reveal" to view credentials. Admin access only.</p>
                ) : editing.credentials ? (
                  <div className="grid gap-2 text-sm font-mono bg-amber-50 border border-amber-200 rounded-md p-3">
                    {editing.credentials.smartLockCode && (
                      <div><span className="font-sans font-medium text-muted-foreground">Smart Lock:</span> {editing.credentials.smartLockCode}</div>
                    )}
                    {editing.credentials.keyboxCode && (
                      <div><span className="font-sans font-medium text-muted-foreground">Keybox:</span> {editing.credentials.keyboxCode}</div>
                    )}
                    {editing.credentials.alarmCode && (
                      <div><span className="font-sans font-medium text-muted-foreground">Alarm:</span> {editing.credentials.alarmCode}</div>
                    )}
                    {editing.credentials.sensitiveNotes && (
                      <div><span className="font-sans font-medium text-muted-foreground">Notes:</span> {editing.credentials.sensitiveNotes}</div>
                    )}
                    {!editing.credentials.smartLockCode && !editing.credentials.keyboxCode && !editing.credentials.alarmCode && !editing.credentials.sensitiveNotes && (
                      <p className="text-muted-foreground font-sans italic">No credentials stored.</p>
                    )}
                    <p className="text-xs text-muted-foreground font-sans">Last updated by {editing.credentials.updatedBy}</p>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">No credentials record found.</p>
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDetailOpen(false)}>Close</Button>
            {editing && (
              <Button onClick={() => { setDetailOpen(false); openEdit(editing); }}>
                <Pencil className="h-4 w-4 mr-1" /> Edit
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate Property?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleteTarget?.name}" will be hidden from the property picker on new assignments. Existing assignments linked to it are not affected. This can be reversed by editing the property and toggling it back to active.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Deactivate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
