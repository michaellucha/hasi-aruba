import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, CheckCircle2 } from 'lucide-react';

interface CustomerAccount {
  id: string; email: string; name: string; phone?: string; preferredLanguage: string; hasPassword: boolean; googleLinked: boolean;
}

export default function AccountProfilePage() {
  const { token, logout } = useAuth();
  const [, setLocation] = useLocation();
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', preferredLanguage: 'en' });

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token) return;
    fetch('/api/customer/me', { headers: authHeaders })
      .then(r => r.json())
      .then((me: CustomerAccount) => {
        setAccount(me);
        setForm({ name: me.name, phone: me.phone ?? '', preferredLanguage: me.preferredLanguage });
      })
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleSave = async () => {
    setSaving(true); setSaved(false);
    try {
      const res = await fetch('/api/customer/me', {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) { setSaved(true); setTimeout(() => setSaved(false), 3000); }
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = () => { logout(); setLocation('/'); };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <PageHead noIndex title="Profile | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center"><Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} /></main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="My Profile | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-8 sm:py-12">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-lg">
          <div className="mb-6">
            <Link href="/account" className="text-sm text-muted-foreground hover:text-foreground">← Dashboard</Link>
            <h1 className="font-display text-2xl font-bold mt-1" style={{ color: '#062B4F' }}>My Profile</h1>
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">Account details</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Name</Label>
                  <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className="h-11" />
                </div>
                <div className="space-y-1.5">
                  <Label>Email <span className="text-muted-foreground text-xs">(cannot be changed)</span></Label>
                  <Input value={account?.email ?? ''} disabled className="h-11 opacity-60" />
                </div>
                <div className="space-y-1.5">
                  <Label>Phone <span className="text-muted-foreground text-xs">(optional)</span></Label>
                  <PhoneInput value={form.phone} onChange={v => setForm(f => ({ ...f, phone: v }))} className="h-11" />
                </div>
                <div className="space-y-1.5">
                  <Label>Language</Label>
                  <Select value={form.preferredLanguage} onValueChange={v => setForm(f => ({ ...f, preferredLanguage: v }))}>
                    <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">English</SelectItem>
                      <SelectItem value="es">Español</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Button onClick={handleSave} disabled={saving} style={{ background: '#10A6A6' }}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save changes'}
                  </Button>
                  {saved && (
                    <div className="flex items-center gap-1.5 text-sm text-green-700">
                      <CheckCircle2 className="h-4 w-4" /> Saved
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base text-destructive">Sign out</CardTitle></CardHeader>
              <CardContent>
                <Button variant="outline" className="border-destructive/30 text-destructive hover:bg-destructive/5" onClick={handleLogout}>
                  Sign out of my account
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
