/**
 * /org/properties — Organization Property Portfolio & Operational Asset Cards.
 *
 * API: GET /api/org/properties → OrgProperty[]
 */
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Loader2,
  Building2,
  MapPin,
  ExternalLink,
  ChevronRight,
  AlertTriangle,
  RefreshCcw,
  Plus,
  Search,
  KeyRound,
  Clock,
  ClipboardList,
  Star,
  FileText,
  Sparkles,
} from 'lucide-react';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgProperty {
  id: string;
  name: string;
  address: string | null;
  mapLink: string | null;
  accessInstructions: string | null;
  isActive: boolean | null;
  openMaintenanceCount: number;
  urgentMaintenanceCount: number;
  operations: {
    status: string;
    statusLabel: string;
    occupancy: string;
    serviceWindow: string | null;
    nextArrivalDate: string | null;
    nextDepartureDate: string | null;
    lastUpdatedAt: string | null;
    isStale: boolean;
    source: string;
  } | null;
}

const PMS_STATUS_STYLES: Record<string, { label: string; style: string }> = {
  turnover_today: {
    label: 'Turnover Today',
    style: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
  },
  check_in_today: {
    label: 'Check-in Today',
    style: 'bg-blue-50 text-blue-700 border-blue-200 font-semibold',
  },
  check_out_today: {
    label: 'Check-out Today',
    style: 'bg-amber-50 text-amber-800 border-amber-200 font-semibold',
  },
  guest_in_house: {
    label: 'Guest In House',
    style: 'bg-purple-50 text-purple-700 border-purple-200 font-semibold',
  },
  vacant: {
    label: 'Vacant / Ready',
    style: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-semibold',
  },
  blocked: {
    label: 'Blocked',
    style: 'bg-gray-100 text-gray-700 border-gray-200 font-medium',
  },
  unknown: {
    label: 'Operational',
    style: 'bg-slate-100 text-slate-700 border-slate-200 font-medium',
  },
};

const FILTER_OPTIONS = [
  { label: 'All Properties', value: 'all' },
  { label: 'Turnover Today', value: 'turnover_today' },
  { label: 'Check-in Today', value: 'check_in_today' },
  { label: 'Check-out Today', value: 'check_out_today' },
  { label: 'Guest In House', value: 'guest_in_house' },
  { label: 'Vacant', value: 'vacant' },
  { label: 'With Urgent Issues', value: 'urgent' },
];

export default function OrgPropertiesPage() {
  const { token } = useOrgAuth();
  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [q, setQ] = useState('');

  const authHeaders = { Authorization: `Bearer ${token}` };

  const loadProperties = () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    fetch(`${API}/api/org/properties`, { headers: authHeaders })
      .then((r) => {
        if (!r.ok) throw new Error('Failed to load properties');
        return r.json() as Promise<OrgProperty[]>;
      })
      .then((data) => setProperties(Array.isArray(data) ? data : []))
      .catch((e) => setError(String(e.message)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadProperties();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const filteredProperties = useMemo(() => {
    return properties.filter((p) => {
      // Status filter
      if (statusFilter === 'urgent') {
        if ((p.urgentMaintenanceCount ?? 0) <= 0) return false;
      } else if (statusFilter !== 'all') {
        if (p.operations?.status !== statusFilter) return false;
      }

      // Search query
      if (q.trim()) {
        const query = q.toLowerCase();
        const matchesName = p.name.toLowerCase().includes(query);
        const matchesAddress = p.address?.toLowerCase().includes(query) ?? false;
        if (!matchesName && !matchesAddress) return false;
      }

      return true;
    });
  }, [properties, statusFilter, q]);

  return (
    <OrgLayout title="Properties">
      <div className="space-y-6">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">
              Property Portfolio
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Live occupancy status, turnover windows, and service history for your properties.
            </p>
          </div>
          <Link href="/org/requests/new">
            <Button
              className="gap-2 font-bold shadow-xs text-white"
              style={{ background: '#10A6A6' }}
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              New Service Request
            </Button>
          </Link>
        </div>

        {/* Filter Controls Bar */}
        <div className="space-y-3 bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
          {/* Status Tabs */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {FILTER_OPTIONS.map((f) => {
              const active = statusFilter === f.value;
              return (
                <button
                  key={f.value}
                  onClick={() => setStatusFilter(f.value)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                    active
                      ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {/* Search Input */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search properties by name or address..."
              className="pl-9 h-9.5 text-xs sm:text-sm bg-slate-50 border-slate-200"
            />
          </div>
        </div>

        {/* Property Cards Grid */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-24">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
            <p className="text-xs text-muted-foreground mt-2 font-medium">Loading properties…</p>
          </div>
        ) : error ? (
          <Card className="border-dashed bg-white">
            <CardContent className="py-12 text-center flex flex-col items-center">
              <p className="font-bold text-base text-destructive mb-1">Failed to load properties</p>
              <p className="text-sm text-muted-foreground mb-4">{error}</p>
              <Button variant="outline" onClick={loadProperties} className="gap-2 font-bold text-xs">
                <RefreshCcw className="h-4 w-4" /> Retry
              </Button>
            </CardContent>
          </Card>
        ) : properties.length === 0 ? (
          <Card className="border-dashed bg-white">
            <CardContent className="py-16 text-center">
              <Building2 className="h-9 w-9 mx-auto text-muted-foreground/40 mb-3" />
              <h3 className="font-bold text-base text-slate-800 mb-1">No properties assigned yet</h3>
              <p className="text-xs text-muted-foreground mb-5 max-w-sm mx-auto">
                An administrator can link properties from your portfolio to this organization.
              </p>
              <Link href="/org/requests/new">
                <Button className="font-bold text-white shadow-xs" style={{ background: '#10A6A6' }}>
                  Submit Request
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : filteredProperties.length === 0 ? (
          <Card className="border-dashed bg-white">
            <CardContent className="py-12 text-center text-xs text-muted-foreground">
              No properties match the current search filter.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            <div className="text-xs font-bold text-slate-500 px-1">
              Showing {filteredProperties.length} of {properties.length} propert{properties.length !== 1 ? 'ies' : 'y'}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredProperties.map((p) => {
                const pmsStatus = p.operations?.status ?? 'unknown';
                const badgeInfo = PMS_STATUS_STYLES[pmsStatus] ?? PMS_STATUS_STYLES.unknown;

                return (
                  <Card
                    key={p.id}
                    className="border border-slate-200 bg-white hover:border-slate-300 hover:shadow-xs transition-all flex flex-col justify-between"
                  >
                    <CardContent className="p-4 sm:p-5 space-y-3">
                      {/* Property Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <Link
                              href={`/org/properties/${p.id}`}
                              className="font-display font-bold text-base sm:text-lg text-[#062B4F] hover:text-primary transition-colors truncate"
                            >
                              {p.name}
                            </Link>
                            {p.isActive === false && (
                              <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded font-medium">
                                Inactive
                              </span>
                            )}
                          </div>

                          {p.address && (
                            <div className="flex items-start gap-1.5 text-xs text-slate-500">
                              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-slate-400" />
                              <span className="truncate">{p.address}</span>
                              {p.mapLink && (
                                <a
                                  href={p.mapLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-primary hover:underline font-semibold shrink-0 ml-1"
                                >
                                  Map <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          )}
                        </div>

                        {/* PMS Operational Status Tag */}
                        <span
                          className={`shrink-0 text-[10px] px-2.5 py-1 rounded-md border whitespace-nowrap ${badgeInfo.style}`}
                        >
                          {p.operations?.statusLabel ?? badgeInfo.label}
                        </span>
                      </div>

                      {/* Operational Details Strip */}
                      {p.operations && (
                        <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-200/70 space-y-1.5 text-xs">
                          {p.operations.serviceWindow && (
                            <div className="flex items-center gap-1.5 font-medium text-slate-800">
                              <Clock className="h-3.5 w-3.5 text-slate-500" />
                              <span>{p.operations.serviceWindow}</span>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                            {p.operations.nextArrivalDate && (
                              <span>Next Arrival: {p.operations.nextArrivalDate}</span>
                            )}
                            {p.operations.nextDepartureDate && (
                              <span>Next Departure: {p.operations.nextDepartureDate}</span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Access Instructions Preview */}
                      {p.accessInstructions && (
                        <div className="flex items-start gap-1.5 text-xs text-slate-600 bg-amber-50/40 p-2 rounded-md border border-amber-200/50">
                          <KeyRound className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
                          <p className="line-clamp-1 font-mono text-[11px]">{p.accessInstructions}</p>
                        </div>
                      )}

                      {/* Maintenance Badges */}
                      <div className="flex items-center gap-2 flex-wrap pt-1">
                        {p.openMaintenanceCount > 0 ? (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                            {p.openMaintenanceCount} active request{p.openMaintenanceCount !== 1 ? 's' : ''}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            0 open issues
                          </span>
                        )}

                        {p.urgentMaintenanceCount > 0 && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-200 flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" /> {p.urgentMaintenanceCount} urgent
                          </span>
                        )}
                      </div>

                      {/* Action Bar on Card */}
                      <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/org/properties/${p.id}`} className="shrink-0">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs font-bold text-[#062B4F] gap-1 hover:border-primary hover:text-primary whitespace-nowrap"
                          >
                            <FileText className="h-3.5 w-3.5" /> Passport & History
                          </Button>
                        </Link>

                        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                          <Link href={`/org/requests?propertyName=${encodeURIComponent(p.name)}`}>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 text-xs text-slate-600 font-semibold px-2 hover:text-slate-900 whitespace-nowrap"
                            >
                              Requests ({p.openMaintenanceCount})
                            </Button>
                          </Link>
                          <Link href={`/org/requests/new?propertyName=${encodeURIComponent(p.name)}`}>
                            <Button
                              size="sm"
                              className="h-8 text-xs font-bold text-white shadow-2xs whitespace-nowrap shrink-0"
                              style={{ background: '#10A6A6' }}
                            >
                              <Plus className="h-3.5 w-3.5 mr-0.5 stroke-[2.5]" /> Request
                            </Button>
                          </Link>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </OrgLayout>
  );
}

