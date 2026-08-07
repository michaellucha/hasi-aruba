import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Building2, Clock, ExternalLink, Home, Plus, Loader2, User, LogOut,
  CheckCircle2, AlertCircle, ClipboardList, Link2, MessageSquare,
} from 'lucide-react';
import { format } from 'date-fns';

interface CustomerAccount {
  id: string; email: string; name: string; phone?: string; preferredLanguage: string;
}
interface CustomerProperty {
  id: string; customerId: string; label: string; addressLine?: string; areaId?: string; type: string; notes?: string; createdAt: string;
}
interface CustomerRequest {
  id: string; requestNumber: string; title: string; status: string; categoryId: string; propertyId?: string; statusToken: string; createdAt: string;
}

const STATUS_COLORS: Record<string, string> = {
  received: 'bg-blue-50 text-blue-700 border-blue-200',
  under_review: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  options_available: 'bg-teal-50 text-teal-700 border-teal-200',
  provider_selected: 'bg-purple-50 text-purple-700 border-purple-200',
  in_progress: 'bg-orange-50 text-orange-700 border-orange-200',
  completed: 'bg-green-50 text-green-700 border-green-200',
  cancelled: 'bg-gray-50 text-gray-500 border-gray-200',
};

const PROPERTY_TYPE_ICONS: Record<string, typeof Home> = {
  home: Home, apartment: Building2, vacation_rental: Building2, commercial: Building2,
};

const PROPERTY_TYPE_LABELS: Record<string, string> = {
  home: 'Home', apartment: 'Apartment', vacation_rental: 'Vacation Rental', commercial: 'Commercial',
};

function statusLabel(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

export default function AccountDashboardPage() {
  const { token, logout } = useAuth();
  const [, setLocation] = useLocation();
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [properties, setProperties] = useState<CustomerProperty[]>([]);
  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [claimToken, setClaimToken] = useState('');
  const [claimLoading, setClaimLoading] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token) return;
    Promise.all([
      fetch('/api/customer/me', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/customer/properties', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/customer/requests', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/customer/conversations/unread-count', { headers: authHeaders }).then(r => r.json()).catch(() => ({ unreadCount: 0 })),
    ]).then(([me, props, reqs, unread]) => {
      setAccount(me as CustomerAccount);
      setProperties(Array.isArray(props) ? props : []);
      setRequests(Array.isArray(reqs) ? reqs : []);
      setUnreadMessages((unread as { unreadCount?: number })?.unreadCount ?? 0);
    }).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleLogout = () => { logout(); setLocation('/'); };

  const handleClaim = async () => {
    if (!claimToken.trim()) return;
    setClaimLoading(true); setClaimError(null); setClaimSuccess(false);
    try {
      const res = await fetch('/api/customer/requests/claim', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ statusToken: claimToken.trim() }),
      });
      const json = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok) { setClaimError(json.error ?? 'Could not link this request'); return; }
      setClaimSuccess(true);
      setClaimToken('');
      // Refresh requests
      const reqs = await fetch('/api/customer/requests', { headers: authHeaders }).then(r => r.json());
      setRequests(Array.isArray(reqs) ? reqs : []);
    } catch {
      setClaimError('Connection error');
    } finally {
      setClaimLoading(false);
    }
  };

  const activeRequests = requests.filter(r => !['completed', 'cancelled'].includes(r.status));
  const pastRequests = requests.filter(r => ['completed', 'cancelled'].includes(r.status));

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <PageHead noIndex title="My Account | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="My Account | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-8 sm:py-12">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">

          {/* Header */}
          <div className="flex items-center justify-between mb-8">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold" style={{ color: '#062B4F' }}>
                {account?.name ? `Hi, ${account.name.split(' ')[0]}` : 'My Account'}
              </h1>
              <p className="text-sm text-muted-foreground mt-1">{account?.email}</p>
            </div>
            <div className="flex items-center gap-2">
              <Link href="/account/messages">
                <Button variant="outline" size="sm" className="gap-1.5 relative">
                  <MessageSquare className="h-4 w-4" /> Messages
                  {unreadMessages > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-white px-1">
                      {unreadMessages > 99 ? '99+' : unreadMessages}
                    </span>
                  )}
                </Button>
              </Link>
              <Link href="/account/profile">
                <Button variant="outline" size="sm" className="gap-1.5">
                  <User className="h-4 w-4" /> Profile
                </Button>
              </Link>
              <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={handleLogout}>
                <LogOut className="h-4 w-4" /> Sign out
              </Button>
            </div>
          </div>

          <div className="space-y-8">
            {/* Properties */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-lg" style={{ color: '#062B4F' }}>My Properties</h2>
                <Link href="/account/properties">
                  <Button size="sm" className="gap-1.5" style={{ background: '#10A6A6' }}>
                    <Plus className="h-4 w-4" /> Add property
                  </Button>
                </Link>
              </div>
              {properties.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="py-8 text-center">
                    <Building2 className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
                    <p className="text-sm text-muted-foreground">No properties yet</p>
                    <p className="text-xs text-muted-foreground mt-1">Add a property to track all maintenance by address</p>
                    <Link href="/account/properties">
                      <Button size="sm" variant="outline" className="mt-4">Add your first property</Button>
                    </Link>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {properties.slice(0, 4).map(prop => {
                    const Icon = PROPERTY_TYPE_ICONS[prop.type] ?? Home;
                    const propRequests = requests.filter(r => r.propertyId === prop.id);
                    return (
                      <Link key={prop.id} href={`/account/properties/${prop.id}`}>
                        <Card className="hover:shadow-sm transition-shadow cursor-pointer h-full">
                          <CardContent className="p-4 flex items-start gap-3">
                            <div className="flex-shrink-0 h-9 w-9 rounded-lg flex items-center justify-center" style={{ background: '#EAF9F7' }}>
                              <Icon className="h-5 w-5" style={{ color: '#10A6A6' }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-sm truncate">{prop.label}</div>
                              <div className="text-xs text-muted-foreground">{PROPERTY_TYPE_LABELS[prop.type] ?? prop.type}</div>
                              {prop.addressLine && <div className="text-xs text-muted-foreground truncate mt-0.5">{prop.addressLine}</div>}
                              <div className="text-xs text-muted-foreground mt-1">{propRequests.length} request{propRequests.length !== 1 ? 's' : ''}</div>
                            </div>
                          </CardContent>
                        </Card>
                      </Link>
                    );
                  })}
                  {properties.length > 4 && (
                    <Link href="/account/properties">
                      <Card className="hover:shadow-sm transition-shadow cursor-pointer border-dashed h-full flex items-center justify-center">
                        <CardContent className="py-4 text-center">
                          <p className="text-sm text-muted-foreground">+{properties.length - 4} more</p>
                        </CardContent>
                      </Card>
                    </Link>
                  )}
                </div>
              )}
            </section>

            {/* Active requests */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-lg" style={{ color: '#062B4F' }}>Active Requests</h2>
                <Link href="/request">
                  <Button size="sm" style={{ background: '#10A6A6' }}>New request</Button>
                </Link>
              </div>
              {activeRequests.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="py-6 text-center">
                    <ClipboardList className="h-7 w-7 mx-auto text-muted-foreground mb-2" />
                    <p className="text-sm text-muted-foreground">No active requests</p>
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {activeRequests.map(req => (
                    <Card key={req.id} className="hover:shadow-sm transition-shadow">
                      <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
                        <div className="min-w-0">
                          <div className="font-mono text-sm font-bold">{req.requestNumber}</div>
                          <div className="text-sm text-muted-foreground truncate max-w-[240px] mt-0.5">{req.title}</div>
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
                            <Button size="sm" variant="outline" className="gap-1.5">
                              <ExternalLink className="h-3.5 w-3.5" /> Track
                            </Button>
                          </Link>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {/* Past requests */}
            {pastRequests.length > 0 && (
              <section>
                <h2 className="font-semibold text-lg mb-3" style={{ color: '#062B4F' }}>Past Requests</h2>
                <div className="space-y-2">
                  {pastRequests.slice(0, 5).map(req => (
                    <Card key={req.id}>
                      <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
                        <div className="min-w-0">
                          <div className="font-mono text-sm font-bold">{req.requestNumber}</div>
                          <div className="text-sm text-muted-foreground truncate max-w-[240px] mt-0.5">{req.title}</div>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <Badge variant="secondary" className="text-xs">{statusLabel(req.status)}</Badge>
                          <Link href={`/status/${req.statusToken}`}>
                            <Button size="sm" variant="ghost" className="gap-1.5 text-xs h-8">
                              <ExternalLink className="h-3 w-3" /> View
                            </Button>
                          </Link>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </section>
            )}

            {/* Claim a request */}
            <section>
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Link2 className="h-4 w-4" style={{ color: '#10A6A6' }} />
                    Link an existing request
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Submitted a request before creating your account? Paste the tracking link or lookup token below.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={claimToken}
                      onChange={e => { setClaimToken(e.target.value); setClaimError(null); setClaimSuccess(false); }}
                      placeholder="Paste your status link or token…"
                      className="h-10 text-sm"
                    />
                    <Button onClick={handleClaim} disabled={claimLoading || !claimToken.trim()} className="shrink-0 h-10" style={{ background: '#10A6A6' }}>
                      {claimLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Link'}
                    </Button>
                  </div>
                  {claimError && (
                    <div className="flex items-center gap-2 text-sm text-destructive">
                      <AlertCircle className="h-4 w-4 shrink-0" /> {claimError}
                    </div>
                  )}
                  {claimSuccess && (
                    <div className="flex items-center gap-2 text-sm text-green-700">
                      <CheckCircle2 className="h-4 w-4 shrink-0" /> Request linked to your account
                    </div>
                  )}
                </CardContent>
              </Card>
            </section>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
