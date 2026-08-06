import { useState, useEffect } from 'react';
import { Link, useParams, useLocation } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  Home, Building2, Pencil, Clock, ExternalLink, Loader2, CheckCircle2, ClipboardList,
} from 'lucide-react';
import { format } from 'date-fns';
import { useListAreas } from '@workspace/api-client-react';

interface Prop {
  id: string; customerId: string; label: string; addressLine?: string; areaId?: string; type: string; notes?: string; createdAt: string; areaName?: string;
}
interface Req {
  id: string; requestNumber: string; title: string; status: string; categoryId: string; categoryName?: string; statusToken: string; createdAt: string;
}

const PROPERTY_TYPES = [
  { value: 'home', label: 'Home' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'vacation_rental', label: 'Vacation Rental' },
  { value: 'commercial', label: 'Commercial' },
];

const STATUS_COLORS: Record<string, string> = {
  completed: 'bg-green-50 text-green-700 border-green-200',
  cancelled: 'bg-gray-50 text-gray-500 border-gray-200',
  in_progress: 'bg-orange-50 text-orange-700 border-orange-200',
  options_available: 'bg-teal-50 text-teal-700 border-teal-200',
};

function statusLabel(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

export default function PropertyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { token } = useAuth();
  const [, setLocation] = useLocation();
  const { data: areas } = useListAreas();
  const [data, setData] = useState<{ property: Prop; requests: Req[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ label: '', addressLine: '', areaId: '', type: 'home', notes: '' });

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token || !id) return;
    fetch(`/api/customer/properties/${id}`, { headers: authHeaders })
      .then(r => { if (!r.ok) { setLocation('/account/properties'); return null; } return r.json(); })
      .then((d: { property: Prop; requests: Req[] } | null) => {
        if (!d) return;
        setData(d);
        setForm({
          label: d.property.label,
          addressLine: d.property.addressLine ?? '',
          areaId: d.property.areaId ?? '',
          type: d.property.type,
          notes: d.property.notes ?? '',
        });
      })
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, id]);

  const handleSave = async () => {
    if (!form.label.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/customer/properties/${id}`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const updated = await res.json() as Prop;
      setData(d => d ? { ...d, property: { ...d.property, ...updated, areaName: areas?.find(a => a.id === updated.areaId)?.name ?? d.property.areaName } } : d);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <PageHead noIndex title="Property | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center"><Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} /></main>
        <Footer />
      </div>
    );
  }

  const prop = data?.property;
  const requests = data?.requests ?? [];
  const Icon = prop?.type === 'home' ? Home : Building2;
  const typeLabel = PROPERTY_TYPES.find(t => t.value === prop?.type)?.label ?? prop?.type;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title={`${prop?.label ?? 'Property'} | Hasi Aruba`} />
      <Header />
      <main className="flex-1 py-8 sm:py-12">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-2xl">

          <div className="mb-6">
            <Link href="/account/properties" className="text-sm text-muted-foreground hover:text-foreground">← My Properties</Link>
          </div>

          {/* Property card */}
          <Card className="mb-6">
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex-shrink-0 h-12 w-12 rounded-xl flex items-center justify-center" style={{ background: '#EAF9F7' }}>
                    <Icon className="h-6 w-6" style={{ color: '#10A6A6' }} />
                  </div>
                  <div>
                    <CardTitle className="text-xl">{prop?.label}</CardTitle>
                    <p className="text-sm text-muted-foreground mt-0.5">{typeLabel}</p>
                  </div>
                </div>
                <Button variant="outline" size="sm" className="gap-1.5 shrink-0" onClick={() => setEditing(e => !e)}>
                  <Pencil className="h-3.5 w-3.5" /> {editing ? 'Cancel' : 'Edit'}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {editing ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label>Name *</Label>
                    <Input value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} className="h-10" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Type</Label>
                    <Select value={form.type} onValueChange={v => setForm(f => ({ ...f, type: v }))}>
                      <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PROPERTY_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Address</Label>
                    <Input value={form.addressLine} onChange={e => setForm(f => ({ ...f, addressLine: e.target.value }))} className="h-10" placeholder="Street address…" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Area</Label>
                    <Select value={form.areaId} onValueChange={v => setForm(f => ({ ...f, areaId: v }))}>
                      <SelectTrigger className="h-10"><SelectValue placeholder="Select area" /></SelectTrigger>
                      <SelectContent>
                        {areas?.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Notes</Label>
                    <Textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} className="resize-none" />
                  </div>
                  <Button onClick={handleSave} disabled={!form.label.trim() || saving} className="w-full" style={{ background: '#10A6A6' }}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save changes'}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2 text-sm">
                  {prop?.addressLine && (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <span>{prop.addressLine}</span>
                    </div>
                  )}
                  {prop?.areaName && <div className="text-muted-foreground">{prop.areaName}</div>}
                  {prop?.notes && (
                    <div className="mt-2 p-3 bg-muted rounded-lg text-muted-foreground text-xs whitespace-pre-wrap">{prop.notes}</div>
                  )}
                  <div className="pt-2">
                    <Link href={`/request`}>
                      <Button size="sm" style={{ background: '#10A6A6' }}>Request service for this property</Button>
                    </Link>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Job history */}
          <div>
            <h2 className="font-semibold text-lg mb-4" style={{ color: '#062B4F' }}>Service History ({requests.length})</h2>
            {requests.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="py-10 text-center">
                  <ClipboardList className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
                  <p className="text-sm text-muted-foreground">No service history yet</p>
                  <p className="text-xs text-muted-foreground mt-1">Requests linked to this property will appear here</p>
                </CardContent>
              </Card>
            ) : (
              <div className="relative">
                {/* Timeline line */}
                <div className="absolute left-5 top-3 bottom-3 w-px bg-border" />
                <div className="space-y-4">
                  {requests.map(req => (
                    <div key={req.id} className="flex gap-4">
                      {/* Timeline dot */}
                      <div className="flex-shrink-0 relative z-10">
                        <div
                          className="h-10 w-10 rounded-full flex items-center justify-center border-2 bg-background"
                          style={{ borderColor: req.status === 'completed' ? '#10A6A6' : '#e2e8f0' }}
                        >
                          {req.status === 'completed'
                            ? <CheckCircle2 className="h-5 w-5" style={{ color: '#10A6A6' }} />
                            : <Clock className="h-4 w-4 text-muted-foreground" />
                          }
                        </div>
                      </div>
                      <Card className="flex-1 hover:shadow-sm transition-shadow">
                        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
                          <div className="min-w-0">
                            <div className="font-mono text-sm font-bold">{req.requestNumber}</div>
                            <div className="text-sm text-muted-foreground truncate max-w-[200px] mt-0.5">{req.title}</div>
                            {req.categoryName && <div className="text-xs text-muted-foreground mt-0.5">{req.categoryName}</div>}
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
                              <Clock className="h-3 w-3" />
                              {format(new Date(req.createdAt), 'MMM d, yyyy')}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${STATUS_COLORS[req.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                              {statusLabel(req.status)}
                            </span>
                            <Link href={`/status/${req.statusToken}`}>
                              <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs">
                                <ExternalLink className="h-3 w-3" />
                              </Button>
                            </Link>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
