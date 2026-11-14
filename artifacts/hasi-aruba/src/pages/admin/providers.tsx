import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import { describeApplicationAnswers, parseApplicationAnswers } from '@/lib/provider-application';
import { Loader2, User, CheckCircle, XCircle, AlertCircle, Clock, ChevronRight, Star, TrendingUp } from 'lucide-react';

interface Provider {
  id: string;
  displayName: string;
  companyName?: string;
  legalFirstName?: string;
  legalLastName?: string;
  bio: string | null;
  whatsapp: string | null;
  isCompany: boolean;
  legalName: string | null;
  status: string;
  minimumCallout: number | null;
  quotesFromPhotos: boolean;
  inspectionPolicy: string | null;
  languages: string;
  createdAt: string;
  categoriesServed?: string[];
  areasServed?: string[];
  // from join with account
  email?: string;
  preferredLanguage?: string;
  badgeHasiPreferred?: boolean;
  servesAllAruba?: boolean;
  hasDirectApproved?: boolean;
  isHiddenFromDirectory?: boolean;
  applicationAnswers?: string | null;
}

const STATUS_LABELS: Record<string, { label: string; color: string; icon: typeof Clock }> = {
  application_submitted: { label: 'Pending Review', color: 'bg-yellow-100 text-yellow-800 border-yellow-200', icon: Clock },
  application_incomplete: { label: 'Incomplete', color: 'bg-gray-100 text-gray-700 border-gray-200', icon: AlertCircle },
  pending_changes: { label: 'Changes Requested', color: 'bg-orange-100 text-orange-800 border-orange-200', icon: AlertCircle },
  active: { label: 'Approved', color: 'bg-green-100 text-green-800 border-green-200', icon: CheckCircle },
  active_paused: { label: 'Paused', color: 'bg-blue-100 text-blue-700 border-blue-200', icon: Clock },
  rejected: { label: 'Rejected', color: 'bg-red-100 text-red-800 border-red-200', icon: XCircle },
  suspended: { label: 'Suspended', color: 'bg-red-100 text-red-800 border-red-200', icon: XCircle },
};

const FILTER_TABS = [
  { key: '', label: 'All' },
  { key: 'application_submitted', label: 'Pending' },
  { key: 'pending_changes', label: 'Changes Requested' },
  { key: 'active', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
];

function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_LABELS[status] ?? { label: status, color: 'bg-gray-100 text-gray-700 border-gray-200', icon: Clock };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${meta.color}`}>
      {meta.label}
    </span>
  );
}

export default function AdminProvidersPage() {
  const { token } = useAuth();
  const [filter, setFilter] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Provider | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [notes, setNotes] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [detailTab, setDetailTab] = useState<'info' | 'performance'>('info');
  interface DirectPerf {
    received: number; accepted: number; declined: number; completed: number;
    totalApprovedValue: number; reviewCount: number;
    avgOverallRating: number | null; avgQualityRating: number | null;
    avgCommunicationRating: number | null; avgPunctualityRating: number | null;
    avgProfessionalismRating: number | null; outstandingFeesAwg: number;
  }
  const [perf, setPerf] = useState<DirectPerf | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);

  const fetchProviders = useCallback(async () => {
    setLoading(true);
    try {
      const url = `/api/admin/providers${filter ? `?status=${filter}` : ''}`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setProviders(data.providers ?? []);
        setTotal(data.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [filter, token]);

  useEffect(() => { fetchProviders(); }, [fetchProviders]);

  const openDetail = async (p: Provider) => {
    setSelected(p);
    setNotes('');
    setActionSuccess('');
    setDetailTab('info');
    setPerf(null);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/providers/${p.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setSelected(data);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const loadPerf = async (providerId: string) => {
    setPerfLoading(true);
    try {
      const res = await fetch(`/api/admin/direct/providers/${providerId}/performance`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setPerf(await res.json());
    } finally {
      setPerfLoading(false);
    }
  };

  const toggleDirectAccess = async (value: boolean) => {
    if (!selected) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/admin/direct/providers/${selected.id}/approval`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ approved: value }),
      });
      if (res.ok) {
        setSelected(prev => prev ? { ...prev, hasDirectApproved: value } : null);
        setActionSuccess(value ? 'Hasi Direct access granted.' : 'Hasi Direct access revoked.');
        fetchProviders();
      }
    } finally {
      setActionLoading(false);
    }
  };

  const toggleBadge = async (field: 'hasiPreferred' | 'servesAllAruba', value: boolean) => {
    if (!selected) return;
    setActionLoading(true);
    setActionSuccess('');
    try {
      const body: Record<string, boolean> = {};
      if (field === 'hasiPreferred') body.hasiPreferred = value;
      else body.servesAllAruba = value;
      const res = await fetch(`/api/admin/providers/${selected.id}/badges`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        if (field === 'hasiPreferred') {
          setSelected(prev => prev ? { ...prev, badgeHasiPreferred: value } : null);
          setActionSuccess(value ? 'Marked as Hasi Preferred Provider.' : 'Preferred status removed.');
        } else {
          setSelected(prev => prev ? { ...prev, servesAllAruba: value } : null);
          setActionSuccess(value ? 'Provider now serves all Aruba.' : 'Serves-all-Aruba removed.');
        }
        fetchProviders();
      }
    } finally {
      setActionLoading(false);
    }
  };

  const toggleDirectoryVisibility = async (hidden: boolean) => {
    if (!selected) return;
    setActionLoading(true);
    setActionSuccess('');
    try {
      const res = await fetch(`/api/admin/providers/${selected.id}/directory-visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ hidden }),
      });
      if (res.ok) {
        setSelected(prev => prev ? { ...prev, isHiddenFromDirectory: hidden } : null);
        setActionSuccess(hidden ? 'Provider hidden from public directory.' : 'Provider restored to public directory.');
        fetchProviders();
      }
    } finally {
      setActionLoading(false);
    }
  };

  const applyStatus = async (status: string) => {
    if (!selected) return;
    setActionLoading(true);
    setActionSuccess('');
    try {
      const res = await fetch(`/api/admin/providers/${selected.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status, notes: notes.trim() || undefined }),
      });
      if (res.ok) {
        const label = STATUS_LABELS[status]?.label ?? status;
        setActionSuccess(`Status updated to "${label}". Email sent to provider.`);
        setSelected(prev => prev ? { ...prev, status } : null);
        fetchProviders();
      }
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">Providers</h1>
            <p className="text-muted-foreground text-sm mt-1">{total} total providers</p>
          </div>
        </div>

        {/* Filter tabs */}
        <div className="flex gap-1 border-b">
          {FILTER_TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                filter === tab.key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Provider list */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : providers.length === 0 ? (
          <div className="text-center py-16">
            <User className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No providers found</p>
            <p className="text-sm text-muted-foreground mt-1">
              {filter ? 'Try a different status filter.' : 'Provider applications will appear here.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {providers.map(p => (
              <button
                key={p.id}
                onClick={() => openDetail(p)}
                className="w-full text-left"
              >
                <Card className="hover:shadow-md transition-all hover:border-primary/30 cursor-pointer group">
                  <CardContent className="py-4 px-5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                          <span className="font-display font-bold text-primary text-sm">
                            {p.displayName.charAt(0).toUpperCase()}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm truncate">{p.companyName || p.displayName}</span>
                            {p.isCompany && (
                              <span className="text-xs text-muted-foreground border rounded px-1.5 py-0.5">Company</span>
                            )}
                            {p.badgeHasiPreferred && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-300">
                                <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500" /> Preferred
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                            <StatusBadge status={p.status} />
                            <span className="text-xs text-muted-foreground">
                              Applied {new Date(p.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            </span>
                            {p.whatsapp && (
                              <span className="text-xs text-muted-foreground hidden sm:block">{p.whatsapp}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                    </div>
                  </CardContent>
                </Card>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Provider detail dialog */}
      <Dialog open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="font-display font-bold text-primary">
                      {(selected.companyName || selected.displayName).charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <span className="block">{selected.companyName || selected.displayName}</span>
                    {selected.legalFirstName && (
                      <span className="block text-sm font-normal text-muted-foreground">
                        Contact person: {selected.legalFirstName} {selected.legalLastName}
                      </span>
                    )}
                    <StatusBadge status={selected.status} />
                  </div>
                </DialogTitle>
                <DialogDescription>
                  Applied {new Date(selected.createdAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                </DialogDescription>
              </DialogHeader>

              {/* Tabs */}
              <div className="flex border-b mb-1">
                <button
                  onClick={() => setDetailTab('info')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${detailTab === 'info' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                  Provider Info
                </button>
                {selected.hasDirectApproved && (
                  <button
                    onClick={() => { setDetailTab('performance'); if (!perf && !perfLoading) loadPerf(selected.id); }}
                    className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors flex items-center gap-1.5 ${detailTab === 'performance' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                  >
                    <TrendingUp className="h-3.5 w-3.5" />
                    Hasi Direct Performance
                  </button>
                )}
              </div>

              {detailLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : detailTab === 'performance' ? (
                <div className="space-y-4 mt-2">
                  {perfLoading ? (
                    <div className="flex items-center justify-center py-10">
                      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : perf ? (
                    <>
                      {/* Assignment counts */}
                      <section>
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Assignment Activity</h3>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {[
                            { label: 'Received', value: perf.received },
                            { label: 'Accepted', value: perf.accepted },
                            { label: 'Declined', value: perf.declined },
                            { label: 'Completed', value: perf.completed },
                          ].map(({ label, value }) => (
                            <div key={label} className="rounded-lg border bg-muted/30 p-3 text-center">
                              <p className="text-2xl font-bold">{value}</p>
                              <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
                            </div>
                          ))}
                        </div>
                      </section>

                      {/* Financial */}
                      <section>
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Financials</h3>
                        <dl className="grid grid-cols-2 gap-3 text-sm">
                          <div className="rounded-lg border p-3">
                            <dt className="text-xs text-muted-foreground">Total Approved Value</dt>
                            <dd className="font-bold text-lg mt-0.5">AWG {perf.totalApprovedValue.toFixed(2)}</dd>
                          </div>
                          <div className="rounded-lg border p-3">
                            <dt className="text-xs text-muted-foreground">Outstanding Fees</dt>
                            <dd className={`font-bold text-lg mt-0.5 ${perf.outstandingFeesAwg > 0 ? 'text-red-600' : 'text-green-700'}`}>
                              AWG {perf.outstandingFeesAwg.toFixed(2)}
                            </dd>
                          </div>
                        </dl>
                      </section>

                      {/* Ratings */}
                      <section>
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
                          Quality Ratings ({perf.reviewCount} review{perf.reviewCount !== 1 ? 's' : ''})
                        </h3>
                        {perf.reviewCount === 0 ? (
                          <p className="text-sm text-muted-foreground">No admin reviews submitted yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {([
                              ['Overall', perf.avgOverallRating],
                              ['Quality', perf.avgQualityRating],
                              ['Communication', perf.avgCommunicationRating],
                              ['Punctuality', perf.avgPunctualityRating],
                              ['Professionalism', perf.avgProfessionalismRating],
                            ] as [string, number | null][]).filter(([, v]) => v != null).map(([label, val]) => (
                              <div key={label} className="flex items-center gap-3 text-sm">
                                <span className="w-28 text-muted-foreground shrink-0">{label}</span>
                                <div className="flex">
                                  {Array.from({ length: 5 }).map((_, i) => (
                                    <Star key={i} className="h-3.5 w-3.5"
                                      style={{ fill: val! > i ? '#FFB51B' : 'transparent', color: val! > i ? '#FFB51B' : '#CBD5E1' }} />
                                  ))}
                                </div>
                                <span className="font-medium">{val!.toFixed(1)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">Unable to load performance data.</p>
                  )}
                </div>
              ) : (
                <div className="space-y-5 mt-2">
                  {/* Contact */}
                  <section>
                    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Contact</h3>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                      {selected.email && (
                        <div><dt className="text-muted-foreground">Email</dt><dd className="font-medium break-all">{selected.email}</dd></div>
                      )}
                      {selected.whatsapp && (
                        <div><dt className="text-muted-foreground">WhatsApp</dt><dd className="font-medium">{selected.whatsapp}</dd></div>
                      )}
                      {selected.legalFirstName && (
                        <div><dt className="text-muted-foreground">Contact person</dt><dd className="font-medium">{selected.legalFirstName} {selected.legalLastName}</dd></div>
                      )}
                      {!selected.legalFirstName && selected.legalName && (
                        <div><dt className="text-muted-foreground">Legal Name</dt><dd className="font-medium">{selected.legalName}</dd></div>
                      )}
                      <div><dt className="text-muted-foreground">Type</dt><dd className="font-medium">{selected.isCompany ? 'Company' : 'Individual'}</dd></div>
                      {selected.preferredLanguage && (
                        <div><dt className="text-muted-foreground">Language</dt><dd className="font-medium">{selected.preferredLanguage === 'es' ? 'Spanish' : 'English'}</dd></div>
                      )}
                    </dl>
                  </section>

                  {/* Bio */}
                  {selected.bio && (
                    <section>
                      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">About</h3>
                      <p className="text-sm leading-relaxed">{selected.bio}</p>
                    </section>
                  )}

                  {/* Screening answers from the application */}
                  {(() => {
                    const answers = parseApplicationAnswers(selected.applicationAnswers);
                    if (!answers) return null;
                    const rows = describeApplicationAnswers(answers);
                    const notes = typeof answers.notes === 'string' ? answers.notes : null;
                    if (rows.length === 0 && !notes) return null;
                    return (
                      <section>
                        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">How they work</h3>
                        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                          {rows.map(row => (
                            <div key={row.id}>
                              <dt className="text-muted-foreground">{row.label}</dt>
                              <dd className="font-medium">{row.value}</dd>
                            </div>
                          ))}
                        </dl>
                        {notes && (
                          <div className="mt-3 text-sm">
                            <p className="text-muted-foreground">A recent job they did well</p>
                            <p className="leading-relaxed whitespace-pre-wrap break-words">{notes}</p>
                          </div>
                        )}
                      </section>
                    );
                  })()}

                  {/* Services & Areas */}
                  <section>
                    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Services & Coverage</h3>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <dt className="text-muted-foreground mb-1">Services offered</dt>
                        <dd className="font-medium">{(selected.categoriesServed?.length ?? 0)} categories</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground mb-1">Areas served</dt>
                        <dd className="font-medium">{(selected.areasServed?.length ?? 0)} areas</dd>
                      </div>
                    </div>
                  </section>

                  {/* Pricing */}
                  <section>
                    <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Pricing</h3>
                    <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                      <div>
                        <dt className="text-muted-foreground">Min. callout</dt>
                        <dd className="font-medium">{selected.minimumCallout ? `AWG ${selected.minimumCallout}` : '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Quote from photos</dt>
                        <dd className="font-medium">{selected.quotesFromPhotos ? '✓ Yes' : '✗ No'}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Inspection required</dt>
                        <dd className="font-medium">{selected.inspectionPolicy === 'required' ? '✓ Yes' : '✗ No'}</dd>
                      </div>
                    </dl>
                  </section>

                  {/* Directory visibility */}
                  <section className="border-t pt-5">
                    <h3 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                      🌐 Public Directory
                    </h3>
                    <div className="flex items-center justify-between gap-4 text-sm">
                      <div>
                        <p className="font-medium">Hide from public directory</p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Provider stays active but won't appear on the public Providers page.
                        </p>
                        {selected.isHiddenFromDirectory && (
                          <p className="text-xs font-semibold text-amber-700 mt-1">⚠ Currently hidden from directory</p>
                        )}
                      </div>
                      <button
                        onClick={() => toggleDirectoryVisibility(!selected.isHiddenFromDirectory)}
                        disabled={actionLoading}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${selected.isHiddenFromDirectory ? 'bg-amber-500' : 'bg-gray-200'}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${selected.isHiddenFromDirectory ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  </section>

                  {/* Hasi Direct Access */}
                  <section className="border-t pt-5">
                    <h3 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                      🤝 Hasi Direct
                    </h3>
                    <div className="flex items-center justify-between gap-4 text-sm">
                      <div>
                        <p className="font-medium">Hasi Direct access</p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Grants the provider access to the Hasi Direct private-assignment portal.
                        </p>
                      </div>
                      <button
                        onClick={() => toggleDirectAccess(!selected.hasDirectApproved)}
                        disabled={actionLoading}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${selected.hasDirectApproved ? 'bg-secondary' : 'bg-gray-200'}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${selected.hasDirectApproved ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  </section>

                  {/* Preferred Provider */}
                  <section className="border-t pt-5">
                    <h3 className="text-sm font-semibold mb-3 flex items-center gap-1.5"><Star className="h-4 w-4 text-amber-500" /> Preferred Provider</h3>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-4 text-sm">
                        <div>
                          <p className="font-medium">Hasi Preferred badge</p>
                          <p className="text-xs text-muted-foreground mt-0.5">Shown to customers on quotes and the public profile. New jobs still reach every matching provider at the same time.</p>
                        </div>
                        <button
                          onClick={() => toggleBadge('hasiPreferred', !selected.badgeHasiPreferred)}
                          disabled={actionLoading}
                          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${selected.badgeHasiPreferred ? 'bg-amber-500' : 'bg-gray-200'}`}
                        >
                          <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${selected.badgeHasiPreferred ? 'translate-x-6' : 'translate-x-1'}`} />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-4 text-sm">
                        <div>
                          <p className="font-medium">Serves all Aruba</p>
                          <p className="text-xs text-muted-foreground mt-0.5">Match this provider to requests from any area.</p>
                        </div>
                        <button
                          onClick={() => toggleBadge('servesAllAruba', !selected.servesAllAruba)}
                          disabled={actionLoading}
                          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${selected.servesAllAruba ? 'bg-primary' : 'bg-gray-200'}`}
                        >
                          <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${selected.servesAllAruba ? 'translate-x-6' : 'translate-x-1'}`} />
                        </button>
                      </div>
                    </div>
                  </section>

                  {/* Admin action */}
                  <section className="border-t pt-5">
                    <h3 className="text-sm font-semibold mb-3">Admin Action</h3>

                    {actionSuccess && (
                      <div className="bg-green-50 text-green-800 text-sm rounded-md px-4 py-3 border border-green-200 mb-4 flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 shrink-0" />
                        {actionSuccess}
                      </div>
                    )}

                    <div className="space-y-3">
                      <div>
                        <Label htmlFor="admin-notes" className="text-sm">Notes to provider (optional)</Label>
                        <Textarea
                          id="admin-notes"
                          value={notes}
                          onChange={e => setNotes(e.target.value)}
                          placeholder="Add a note explaining the decision — this will be included in the email sent to the provider."
                          className="mt-1.5 resize-none"
                          rows={3}
                        />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {selected.status !== 'active' && (
                          <Button
                            onClick={() => applyStatus('active')}
                            disabled={actionLoading}
                            className="gap-2 bg-green-600 hover:bg-green-700 text-white"
                          >
                            {actionLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                            Approve
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          onClick={() => applyStatus('pending_changes')}
                          disabled={actionLoading}
                          className="gap-2 border-orange-300 text-orange-700 hover:bg-orange-50"
                        >
                          <AlertCircle className="h-4 w-4" />
                          Request Changes
                        </Button>
                        {selected.status !== 'rejected' && (
                          <Button
                            variant="outline"
                            onClick={() => applyStatus('rejected')}
                            disabled={actionLoading}
                            className="gap-2 border-red-300 text-red-700 hover:bg-red-50"
                          >
                            <XCircle className="h-4 w-4" />
                            Reject
                          </Button>
                        )}
                        {selected.status === 'active' && (
                          <Button
                            variant="outline"
                            onClick={() => applyStatus('suspended')}
                            disabled={actionLoading}
                            className="gap-2 text-muted-foreground"
                          >
                            Suspend
                          </Button>
                        )}
                      </div>
                    </div>
                  </section>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
