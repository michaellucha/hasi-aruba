import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Home, Building2, Plus, ChevronRight, Loader2, Trash2 } from 'lucide-react';
import { useListAreas } from '@workspace/api-client-react';

interface CustomerProperty {
  id: string; customerId: string; label: string; addressLine?: string; areaId?: string; type: string; notes?: string; createdAt: string;
}

const PROPERTY_TYPES = [
  { value: 'home', label: 'Home' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'vacation_rental', label: 'Vacation Rental' },
  { value: 'commercial', label: 'Commercial' },
];

function PropertyTypeIcon({ type }: { type: string }) {
  const Icon = type === 'home' ? Home : Building2;
  return (
    <div className="flex-shrink-0 h-10 w-10 rounded-lg flex items-center justify-center" style={{ background: '#EAF9F7' }}>
      <Icon className="h-5 w-5" style={{ color: '#10A6A6' }} />
    </div>
  );
}

export default function AccountPropertiesPage() {
  const { token } = useAuth();
  const { data: areas } = useListAreas();
  const [properties, setProperties] = useState<CustomerProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const [form, setForm] = useState({ label: '', addressLine: '', areaId: '', type: 'home', notes: '' });

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchProps = () =>
    fetch('/api/customer/properties', { headers: authHeaders })
      .then(r => r.json())
      .then(data => setProperties(Array.isArray(data) ? data : []))
      .finally(() => setLoading(false));

  useEffect(() => { if (token) fetchProps(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAdd = async () => {
    if (!form.label.trim()) return;
    setSaving(true);
    try {
      await fetch('/api/customer/properties', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      setForm({ label: '', addressLine: '', areaId: '', type: 'home', notes: '' });
      setShowForm(false);
      setLoading(true);
      await fetchProps();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/customer/properties/${id}`, { method: 'DELETE', headers: authHeaders });
    setDeleteId(null);
    setProperties(ps => ps.filter(p => p.id !== id));
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="My Properties | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-8 sm:py-12">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-2xl">

          <div className="flex items-center justify-between mb-6">
            <div>
              <Link href="/account" className="text-sm text-muted-foreground hover:text-foreground">← Dashboard</Link>
              <h1 className="font-display text-2xl font-bold mt-1" style={{ color: '#062B4F' }}>My Properties</h1>
            </div>
            <Button onClick={() => setShowForm(true)} className="gap-1.5" style={{ background: '#10A6A6' }}>
              <Plus className="h-4 w-4" /> Add property
            </Button>
          </div>

          {loading ? (
            <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} /></div>
          ) : properties.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="py-12 text-center">
                <Building2 className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
                <p className="font-medium mb-1">No properties yet</p>
                <p className="text-sm text-muted-foreground mb-4">Add a property to track all work done at each address</p>
                <Button onClick={() => setShowForm(true)} style={{ background: '#10A6A6' }}>Add your first property</Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {properties.map(prop => (
                <Card key={prop.id} className="hover:shadow-sm transition-shadow">
                  <CardContent className="p-4 flex items-center gap-3">
                    <PropertyTypeIcon type={prop.type} />
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold truncate">{prop.label}</div>
                      <div className="text-xs text-muted-foreground">{PROPERTY_TYPES.find(t => t.value === prop.type)?.label}</div>
                      {prop.addressLine && <div className="text-xs text-muted-foreground mt-0.5 truncate">{prop.addressLine}</div>}
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={() => setDeleteId(prop.id)}
                        className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-muted transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <Link href={`/account/properties/${prop.id}`}>
                        <button className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Add property dialog */}
      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a property</DialogTitle>
            <DialogDescription>Give your property a name so you can find it easily</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label>Property name *</Label>
              <Input value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} placeholder="e.g. Eagle Beach Villa, Unit 3B" className="h-11" />
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={form.type} onValueChange={v => setForm(f => ({ ...f, type: v }))}>
                <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PROPERTY_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Address <span className="text-muted-foreground text-xs">(optional)</span></Label>
              <Input value={form.addressLine} onChange={e => setForm(f => ({ ...f, addressLine: e.target.value }))} placeholder="Street address or unit number" className="h-11" />
            </div>
            <div className="space-y-1.5">
              <Label>Area <span className="text-muted-foreground text-xs">(optional)</span></Label>
              <Select value={form.areaId} onValueChange={v => setForm(f => ({ ...f, areaId: v }))}>
                <SelectTrigger className="h-11"><SelectValue placeholder="Select area" /></SelectTrigger>
                <SelectContent>
                  {areas?.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Notes <span className="text-muted-foreground text-xs">(optional)</span></Label>
              <Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="Gate code, special access instructions…" rows={2} className="resize-none" />
            </div>
            <div className="flex gap-2 pt-2">
              <Button variant="outline" className="flex-1" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button className="flex-1" style={{ background: '#10A6A6' }} disabled={!form.label.trim() || saving} onClick={handleAdd}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add property'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirm delete */}
      <Dialog open={!!deleteId} onOpenChange={open => !open && setDeleteId(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete property?</DialogTitle>
            <DialogDescription>This will remove the property. Your linked requests will not be deleted.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 mt-4">
            <Button variant="outline" className="flex-1" onClick={() => setDeleteId(null)}>Cancel</Button>
            <Button variant="destructive" className="flex-1" onClick={() => deleteId && handleDelete(deleteId)}>Delete</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Footer />
    </div>
  );
}
