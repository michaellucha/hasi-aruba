/**
 * /org/properties — List of Lucha properties linked to this org's assignments.
 *
 * API: GET /api/org/properties → array of { id, name, address, mapLink, accessInstructions, isActive }
 * (no addressLine, no request counts — those are not in the API response)
 */
import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, Building2, MapPin, ExternalLink, ChevronRight, AlertTriangle, RefreshCcw } from 'lucide-react';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Shape returned by GET /api/org/properties */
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

const STATUS_STYLES: Record<string, string> = {
  guest_in_house: 'bg-purple-100 text-purple-800 border-purple-200',
  check_in_today: 'bg-blue-100 text-blue-800 border-blue-200',
  check_out_today: 'bg-orange-100 text-orange-800 border-orange-200',
  turnover_today: 'bg-red-100 text-red-800 border-red-200',
  vacant: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  blocked: 'bg-gray-100 text-gray-700 border-gray-200',
  unknown: 'bg-amber-100 text-amber-800 border-amber-200',
};

export default function OrgPropertiesPage() {
  const { token } = useOrgAuth();
  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    fetch(`${API}/api/org/properties`, { headers: authHeaders })
      .then(r => {
        if (!r.ok) throw new Error('Failed to load properties');
        return r.json() as Promise<OrgProperty[]>;
      })
      .then(data => setProperties(Array.isArray(data) ? data : []))
      .catch(e => setError(String(e.message)))
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const visibleProperties = statusFilter === 'all'
    ? properties
    : properties.filter(property => property.operations?.status === statusFilter);

  return (
    <OrgLayout title="Properties">
      <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
        <div className="mb-5">
          <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>Properties</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Properties assigned to your organization
          </p>
          {properties.length > 0 && (
            <select
              className="mt-3 h-10 w-full sm:w-auto rounded-md border bg-background px-3 text-sm"
              value={statusFilter}
              onChange={event => setStatusFilter(event.target.value)}
              aria-label="Filter properties by operational status"
            >
              <option value="all">All operational statuses</option>
              <option value="guest_in_house">Guest In House</option>
              <option value="check_in_today">Check-in Today</option>
              <option value="check_out_today">Check-out Today</option>
              <option value="turnover_today">Checkout & New Check-in Today</option>
              <option value="vacant">Vacant</option>
              <option value="blocked">Blocked</option>
              <option value="unknown">Not linked</option>
            </select>
          )}
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : error ? (
          <div className="text-center py-12 text-destructive text-sm">{error}</div>
        ) : properties.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-12 text-center">
              <Building2 className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
              <p className="font-medium mb-1">No properties yet</p>
              <p className="text-sm text-muted-foreground mb-4">
                An administrator can assign properties to your organization.
              </p>
              <Link href="/org/requests/new">
                <Button style={{ background: '#10A6A6' }}>Submit a request</Button>
              </Link>
            </CardContent>
          </Card>
        ) : visibleProperties.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              No properties match this operational status.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {visibleProperties.map(p => (
              <Card key={p.id} className="overflow-hidden">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <Building2 className="h-4 w-4 shrink-0" style={{ color: '#10A6A6' }} />
                        <Link href={`/org/properties/${p.id}`} className="font-semibold text-sm truncate hover:text-secondary hover:underline">{p.name}</Link>
                        {p.isActive === false && (
                          <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded-full font-medium">
                            Inactive
                          </span>
                        )}
                        {p.operations && (
                          <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${STATUS_STYLES[p.operations.status] ?? STATUS_STYLES.unknown}`}>
                            {p.operations.statusLabel}
                          </span>
                        )}
                      </div>

                      {p.address && (
                        <div className="flex items-start gap-1.5 text-xs text-muted-foreground mt-1">
                          <MapPin className="h-3 w-3 mt-0.5 shrink-0" />
                          <span>{p.address}</span>
                        </div>
                      )}

                      {p.mapLink && (
                        <a
                          href={p.mapLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs mt-2 hover:underline"
                          style={{ color: '#10A6A6' }}
                          onClick={e => e.stopPropagation()}
                        >
                          <ExternalLink className="h-3 w-3" />
                          View on map
                        </a>
                      )}

                      <div className="flex items-center gap-2 mt-3 flex-wrap">
                        {p.openMaintenanceCount > 0 && (
                          <span className="text-[11px] rounded-full bg-blue-50 text-blue-700 px-2 py-1 font-medium">
                            {p.openMaintenanceCount} open maintenance
                          </span>
                        )}
                        {p.urgentMaintenanceCount > 0 && (
                          <span className="text-[11px] rounded-full bg-red-50 text-red-700 px-2 py-1 font-semibold flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            {p.urgentMaintenanceCount} urgent
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <Link
                        href={`/org/properties/${p.id}`}
                        className="flex items-center gap-1 text-xs font-semibold text-secondary hover:underline"
                      >
                        Service history <ChevronRight className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={`/org/requests?propertyName=${encodeURIComponent(p.name)}`}
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                      >
                        Requests <ChevronRight className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={`/org/reviews?propertyId=${p.id}`}
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                      >
                        Reviews <ChevronRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>

                  {p.accessInstructions && (
                    <div className="mt-3 pt-3 border-t">
                      <p className="text-xs font-medium text-muted-foreground mb-1">Access instructions</p>
                      <p className="text-xs text-foreground/80 whitespace-pre-wrap">{p.accessInstructions}</p>
                    </div>
                  )}
                  {p.operations && (
                    <div className="mt-3 pt-3 border-t space-y-1.5">
                      {p.operations.serviceWindow && (
                        <p className="text-xs text-foreground">{p.operations.serviceWindow}</p>
                      )}
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                        {p.operations.nextArrivalDate && <span>Next arrival: {p.operations.nextArrivalDate}</span>}
                        {p.operations.nextDepartureDate && <span>Next departure: {p.operations.nextDepartureDate}</span>}
                      </div>
                      {p.operations.isStale && (
                        <p className="text-[11px] text-amber-700 flex items-center gap-1">
                          <RefreshCcw className="h-3 w-3" />
                          Reservation context may be out of date. Hasi is using the last successful sync.
                        </p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </OrgLayout>
  );
}
