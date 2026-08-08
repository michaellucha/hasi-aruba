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
import { Loader2, Building2, MapPin, ExternalLink, ChevronRight } from 'lucide-react';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Shape returned by GET /api/org/properties */
interface OrgProperty {
  id: string;
  name: string;
  address: string | null;
  mapLink: string | null;
  accessInstructions: string | null;
  isActive: boolean | null;
}

export default function OrgPropertiesPage() {
  const { token } = useOrgAuth();
  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <OrgLayout title="Properties">
      <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
        <div className="mb-5">
          <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>Properties</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Properties linked to your service requests
          </p>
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
                Properties appear here once a service request is linked to one.
              </p>
              <Link href="/org/requests/new">
                <Button style={{ background: '#10A6A6' }}>Submit a request</Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {properties.map(p => (
              <Card key={p.id} className="overflow-hidden">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <Building2 className="h-4 w-4 shrink-0" style={{ color: '#10A6A6' }} />
                        <span className="font-semibold text-sm truncate">{p.name}</span>
                        {p.isActive === false && (
                          <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-500 rounded-full font-medium">
                            Inactive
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
                    </div>

                    {/* Link to requests filtered by property name */}
                    <Link
                      href={`/org/requests?propertyName=${encodeURIComponent(p.name)}`}
                      className="flex items-center gap-1 shrink-0 text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      Requests <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>

                  {p.accessInstructions && (
                    <div className="mt-3 pt-3 border-t">
                      <p className="text-xs font-medium text-muted-foreground mb-1">Access instructions</p>
                      <p className="text-xs text-foreground/80 whitespace-pre-wrap">{p.accessInstructions}</p>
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
