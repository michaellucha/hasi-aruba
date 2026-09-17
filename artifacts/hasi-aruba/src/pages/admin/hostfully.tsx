import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Link2,
  Loader2,
  RefreshCcw,
  Unplug,
} from 'lucide-react';

interface HostfullyHealth {
  configured: boolean;
  agencyUidConfigured: boolean;
  webhookConfigured: boolean;
  environment: string;
  syncStatus: string;
  lastSuccessfulSyncAt: string | null;
  lastSyncError: string | null;
  lastSyncErrorCode: string | null;
  lastWebhookAt: string | null;
  propertyCount: number;
  linkedPropertyCount: number;
  unmatchedPropertyCount: number;
  reviewCount: number;
  reviewSyncStatus: string;
  lastReviewSyncAt: string | null;
  lastReviewSyncError: string | null;
}

interface LocalProperty {
  id: string;
  name: string;
  address: string;
  isActive: boolean;
}

interface HostfullyProperty {
  propertyUid: string;
  name: string;
  address: string | null;
  isActive: boolean;
  lastSeenAt: string;
  reviewCount: number;
  link: {
    luchaPropertyId: string;
    luchaPropertyName: string | null;
    matchSource: string;
    confidence: number;
  } | null;
  operations: {
    statusLabel: string;
    isStale: boolean;
  } | null;
}

function formatDate(value: string | null) {
  if (!value) return 'Never';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Unknown' : parsed.toLocaleString();
}

export default function AdminHostfullyPage() {
  const { token } = useAuth();
  const { toast } = useToast();
  const [health, setHealth] = useState<HostfullyHealth | null>(null);
  const [properties, setProperties] = useState<HostfullyProperty[]>([]);
  const [localProperties, setLocalProperties] = useState<LocalProperty[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [statusResponse, propertiesResponse] = await Promise.all([
        fetch('/api/admin/hostfully/status', { headers, cache: 'no-store' }),
        fetch('/api/admin/hostfully/properties', { headers, cache: 'no-store' }),
      ]);
      if (!statusResponse.ok || !propertiesResponse.ok) throw new Error('Could not load Hostfully status');
      const [statusData, propertyData] = await Promise.all([
        statusResponse.json() as Promise<HostfullyHealth>,
        propertiesResponse.json() as Promise<{ properties: HostfullyProperty[]; localProperties: LocalProperty[] }>,
      ]);
      setHealth(statusData);
      setProperties(Array.isArray(propertyData.properties) ? propertyData.properties : []);
      setLocalProperties(Array.isArray(propertyData.localProperties) ? propertyData.localProperties : []);
    } catch (error) {
      toast({
        title: 'Could not load Hostfully integration',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [headers, toast, token]);

  useEffect(() => { void load(); }, [load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const response = await fetch('/api/admin/hostfully/sync', { method: 'POST', headers });
      const body = await response.json().catch(() => ({})) as { error?: string; properties?: number; reservations?: number; reviews?: number };
      if (!response.ok) throw new Error(body.error ?? 'Sync failed');
      toast({
        title: 'Hostfully sync complete',
        description: `${body.properties ?? 0} properties, ${body.reservations ?? 0} reservations, and ${body.reviews ?? 0} updated reviews refreshed.`,
      });
      await load();
    } catch (error) {
      toast({
        title: 'Hostfully sync could not complete',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
      await load();
    } finally {
      setSyncing(false);
    }
  };

  const updateLink = async (propertyUid: string, luchaPropertyId: string) => {
    setSavingUid(propertyUid);
    try {
      const response = await fetch(`/api/admin/hostfully/properties/${encodeURIComponent(propertyUid)}/link`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ luchaPropertyId }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Could not update match');
      toast({ title: luchaPropertyId ? 'Property match saved' : 'Property match removed' });
      await load();
    } catch (error) {
      toast({
        title: 'Could not update property match',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    } finally {
      setSavingUid(null);
    }
  };

  return (
    <AdminLayout>
      <div className="max-w-5xl space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-2xl font-bold">Hostfully Integration</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Property and reservation context for Lucha operations. Hostfully remains read-only.
            </p>
          </div>
          <Button
            onClick={() => void sync()}
            disabled={!health?.configured || !health?.agencyUidConfigured || syncing || loading}
            className="gap-2"
          >
            {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
            Sync now
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-24"><Loader2 className="h-7 w-7 animate-spin" /></div>
        ) : (
          <>
            {!health?.configured && (
              <Card className="border-amber-300 bg-amber-50">
                <CardContent className="p-4 flex gap-3">
                  <Unplug className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-amber-900">Hostfully is not configured</p>
                    <p className="text-xs text-amber-800 mt-1">
                      Add the server-side Hostfully connection settings in the workspace environment. No API key is stored or shown in this portal.
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}
            {health?.configured && !health.agencyUidConfigured && (
              <Card className="border-amber-300 bg-amber-50">
                <CardContent className="p-4 flex gap-3">
                  <Unplug className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-amber-900">Hostfully Agency UID is missing</p>
                    <p className="text-xs text-amber-800 mt-1">
                      Add <span className="font-mono">HOSTFULLY_AGENCY_UID</span> to the workspace environment before syncing.
                      The API key is already configured.
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">Connection</p>
                  <div className="mt-2 flex items-center gap-2">
                    {health?.syncStatus === 'healthy'
                      ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      : <Cloud className="h-4 w-4 text-muted-foreground" />}
                    <span className="text-sm font-semibold capitalize">{health?.syncStatus?.replace(/_/g, ' ') ?? 'Unknown'}</span>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">Hostfully properties</p>
                  <p className="text-2xl font-bold mt-1">{health?.propertyCount ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">Matched</p>
                  <p className="text-2xl font-bold mt-1 text-emerald-700">{health?.linkedPropertyCount ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">Needs review</p>
                  <p className="text-2xl font-bold mt-1 text-amber-700">{health?.unmatchedPropertyCount ?? 0}</p>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Sync health</CardTitle>
              </CardHeader>
              <CardContent className="grid sm:grid-cols-2 gap-3 text-sm">
                <div><span className="text-muted-foreground">Environment:</span> <span className="capitalize">{health?.environment ?? 'Unknown'}</span></div>
                <div><span className="text-muted-foreground">Last successful sync:</span> {formatDate(health?.lastSuccessfulSyncAt ?? null)}</div>
                <div><span className="text-muted-foreground">Review snapshots:</span> {health?.reviewCount ?? 0}</div>
                <div><span className="text-muted-foreground">Review sync:</span> <span className="capitalize">{health?.reviewSyncStatus?.replace(/_/g, ' ') ?? 'Not synced'}</span></div>
                <div><span className="text-muted-foreground">Last review sync:</span> {formatDate(health?.lastReviewSyncAt ?? null)}</div>
                {health?.lastReviewSyncError && (
                  <div className="sm:col-span-2 text-amber-700">Review sync warning: {health.lastReviewSyncError}</div>
                )}
                <div><span className="text-muted-foreground">Webhook:</span> {health?.webhookConfigured ? 'Configured' : 'Not configured'}</div>
                <div><span className="text-muted-foreground">Last webhook:</span> {formatDate(health?.lastWebhookAt ?? null)}</div>
                {health?.lastSyncError && (
                  <div className="sm:col-span-2 flex gap-2 rounded-md bg-red-50 border border-red-200 p-3 text-red-800">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{health.lastSyncErrorCode ? `${health.lastSyncErrorCode}: ` : ''}{health.lastSyncError}</span>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Link2 className="h-4 w-4" /> Property matching
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {properties.length === 0 ? (
                  <p className="p-6 text-sm text-muted-foreground">
                    No Hostfully properties have been synchronized yet.
                  </p>
                ) : (
                  <div className="divide-y">
                    {properties.map((property) => (
                      <div key={property.propertyUid} className="p-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(220px,0.8fr)] sm:items-center">
                        <div className="min-w-0">
                          <div className="flex gap-2 items-center flex-wrap">
                            <p className="font-medium text-sm truncate">{property.name}</p>
                            {property.operations && <Badge variant="outline">{property.operations.statusLabel}</Badge>}
                            {!property.link && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Unmatched</Badge>}
                            {property.link?.matchSource === 'auto_import' && <Badge variant="outline">Imported from Hostfully</Badge>}
                            {property.reviewCount > 0 && (
                              <Badge variant="secondary">
                                {property.reviewCount} review{property.reviewCount === 1 ? '' : 's'}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{property.address || 'No address from Hostfully'}</p>
                          <p className="text-[10px] font-mono text-muted-foreground mt-1 break-all">UID {property.propertyUid}</p>
                          {!property.link && property.reviewCount > 0 && (
                            <p className="text-xs text-amber-700 mt-2">
                              Match this property to make its reviews available in the review dashboard.
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Lucha match for ${property.name}`}
                            className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm"
                            value={property.link?.luchaPropertyId ?? ''}
                            disabled={savingUid === property.propertyUid}
                            onChange={(event) => void updateLink(property.propertyUid, event.target.value)}
                          >
                            <option value="">Not matched</option>
                            {localProperties.filter((item) => item.isActive).map((item) => (
                              <option key={item.id} value={item.id}>{item.name}</option>
                            ))}
                          </select>
                          {savingUid === property.propertyUid && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AdminLayout>
  );
}