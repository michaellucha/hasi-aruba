import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import {
  ArrowLeft, Building2, Users, Briefcase, MapPin,
  Plus, UserPlus, Mail, Phone, AlertCircle, Loader2,
  ChevronRight, ExternalLink, Link2, Copy,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import { LuchaConnectionCard } from '@/components/admin/lucha-connection-card';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ClientOrg {
  id: string; name: string; financeEmail: string; generalContactEmail: string | null;
  contactPhone: string | null; billingAddress: string | null; defaultCurrency: string;
  preferredInvoiceLanguage: string; invoiceCutoffDay: number; invoiceSchedule: string;
  paymentProcessingNotes: string | null; invoiceRequirements: string | null;
  adminNotes: string | null; isActive: boolean; createdAt: string;
  autoEnableHostfullyProperties: boolean;
  integrationBaseUrl?: string | null; aiCoordinationMode?: string | null; handsOff?: boolean | null;
}

interface OrgUser {
  id: string; orgId: string; email: string; name: string; phone: string | null;
  role: string; isActive: boolean; hasPassword: boolean;
  invitedBy: string | null; createdAt: string;
}

interface AssignmentSummary {
  id: string; assignmentNumber: string; status: string;
  propertyName: string; title: string; priority: string | null;
  labourPrice: number | null; createdAt: string;
  assignedProvider: { displayName: string } | null;
}

interface OrgProperty {
  id: string; name: string; address: string;
  mapLink: string | null; isActive: boolean; relationshipId: string | null; enabled: boolean;
  isHostfully: boolean;
}

interface OrgProvider {
  id: string;
  companyName: string;
  displayName: string;
  status: string;
  isPaused: boolean;
  hasDirectApproved: boolean;
  enabled: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', invited: 'Invited', accepted: 'Accepted', declined: 'Declined',
  in_progress: 'In Progress', provider_marked_complete: 'Submitted',
  changes_requested: 'Changes Requested', completion_rejected: 'Rejected',
  admin_approved: 'Approved', ready_for_invoice: 'Invoice Ready',
  invoiced: 'Invoiced', cancelled: 'Cancelled',
};

const BLANK_INVITE = { name: '', email: '', phone: '', role: 'agent', sendInvite: true };

// ─── Component ────────────────────────────────────────────────────────────────

export default function AdminPropertyOpsOrgDetailPage() {
  const [, navigate] = useLocation();
  const params = useParams<{ orgId: string }>();
  const { toast } = useToast();
  const { token, role } = useAuth();
  const ah = () => ({ Authorization: `Bearer ${token}` });

  const [org, setOrg] = useState<ClientOrg | null>(null);
  const [users, setUsers] = useState<OrgUser[]>([]);
  const [assignments, setAssignments] = useState<AssignmentSummary[]>([]);
  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [providers, setProviders] = useState<OrgProvider[]>([]);
  const [providerSavingId, setProviderSavingId] = useState<string | null>(null);
  const [propertySavingId, setPropertySavingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Invite user dialog
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({ ...BLANK_INVITE });
  const [inviteSaving, setInviteSaving] = useState(false);
  const [lastInviteLink, setLastInviteLink] = useState<string | null>(null);

  const loadAll = async () => {
    if (!params.orgId || !token) return;
    setLoading(true);
    try {
      const [orgRes, usersRes, assignRes, propsRes, providersRes] = await Promise.all([
        fetch(`/api/admin/direct/client-orgs/${params.orgId}`, { headers: ah() }),
        fetch(`/api/admin/org/users?orgId=${params.orgId}`, { headers: ah() }),
        fetch(`/api/admin/direct/assignments?clientOrgId=${params.orgId}&limit=100`, { headers: ah() }),
        fetch(`/api/admin/direct/client-orgs/${params.orgId}/properties`, { headers: ah() }),
        fetch(`/api/admin/direct/client-orgs/${params.orgId}/providers`, { headers: ah() }),
      ]);
      const [orgData, usersData, assignData, propsData, providersData] = await Promise.all([
        orgRes.ok ? orgRes.json() : null,
        usersRes.ok ? usersRes.json() : [],
        assignRes.ok ? assignRes.json() : [],
        propsRes.ok ? propsRes.json() : [],
        providersRes.ok ? providersRes.json() : [],
      ]);
      if (orgData) setOrg(orgData);
      setUsers(Array.isArray(usersData) ? usersData : []);
      setAssignments(Array.isArray(assignData) ? assignData : []);
      setProperties(Array.isArray(propsData) ? propsData : []);
      setProviders(Array.isArray(providersData) ? providersData : []);
    } catch {
      toast({ title: 'Failed to load org details', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  // ── Quick-log links: one per provider + org, opens /quick/<token> without login ──
  const [quickLinkProvider, setQuickLinkProvider] = useState<OrgProvider | null>(null);
  const [quickLink, setQuickLink] = useState<{ url: string | null; expiresAt: string | null } | null>(null);
  const [quickLinkBusy, setQuickLinkBusy] = useState(false);

  const quickLinkPath = (providerId: string) => `/api/admin/direct/client-orgs/${params.orgId}/providers/${providerId}/quick-link`;

  const openQuickLink = async (provider: OrgProvider) => {
    setQuickLinkProvider(provider);
    setQuickLink(null);
    setQuickLinkBusy(true);
    try {
      const res = await fetch(quickLinkPath(provider.id), { headers: ah() });
      if (!res.ok) throw new Error('Failed to load quick link');
      setQuickLink(await res.json() as { url: string | null; expiresAt: string | null });
    } catch (error) {
      toast({ title: 'Could not load quick link', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setQuickLinkProvider(null);
    } finally {
      setQuickLinkBusy(false);
    }
  };

  const issueQuickLink = async () => {
    if (!quickLinkProvider) return;
    setQuickLinkBusy(true);
    try {
      const res = await fetch(quickLinkPath(quickLinkProvider.id), { method: 'POST', headers: ah() });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Failed to issue quick link');
      }
      setQuickLink(await res.json() as { url: string | null; expiresAt: string | null });
      toast({ title: quickLink?.url ? 'Quick link replaced — the old one no longer works' : 'Quick link created' });
    } catch (error) {
      toast({ title: 'Could not issue quick link', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setQuickLinkBusy(false);
    }
  };

  const revokeQuickLink = async () => {
    if (!quickLinkProvider) return;
    setQuickLinkBusy(true);
    try {
      const res = await fetch(quickLinkPath(quickLinkProvider.id), { method: 'DELETE', headers: ah() });
      if (!res.ok) throw new Error('Failed to revoke quick link');
      setQuickLink({ url: null, expiresAt: null });
      toast({ title: 'Quick link revoked' });
    } catch (error) {
      toast({ title: 'Could not revoke quick link', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setQuickLinkBusy(false);
    }
  };

  const handleToggleProvider = async (provider: OrgProvider) => {
    if (!params.orgId) return;
    setProviderSavingId(provider.id);
    try {
      const res = await fetch(`/api/admin/direct/client-orgs/${params.orgId}/providers/${provider.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ enabled: !provider.enabled }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Failed to update provider access');
      }
      setProviders(items => items.map(item => item.id === provider.id ? { ...item, enabled: !provider.enabled } : item));
      toast({ title: provider.enabled ? 'Provider access disabled' : 'Provider access enabled', description: provider.companyName || provider.displayName });
    } catch (error) {
      toast({ title: 'Could not update provider access', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setProviderSavingId(null);
    }
  };

  const [autoEnableSaving, setAutoEnableSaving] = useState(false);
  const handleToggleAutoEnableHostfully = async (enabled: boolean) => {
    if (!org) return;
    setAutoEnableSaving(true);
    try {
      const res = await fetch(`/api/admin/direct/client-orgs/${org.id}`, {
        method: 'PATCH', headers: { ...ah(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoEnableHostfullyProperties: enabled }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string; autoAssigned?: number };
      if (!res.ok) throw new Error(data.error ?? 'Failed to update organization');
      setOrg(current => current ? { ...current, autoEnableHostfullyProperties: enabled } : current);
      toast({
        title: enabled ? 'Hostfully properties auto-enabled' : 'Hostfully auto-enable turned off',
        description: enabled
          ? `${data.autoAssigned ?? 0} propert${data.autoAssigned === 1 ? 'y' : 'ies'} assigned now; new Hostfully properties are added after each sync.`
          : 'Existing assignments are kept. New Hostfully properties must be assigned manually.',
      });
      if (enabled) {
        const propertiesRes = await fetch(`/api/admin/direct/client-orgs/${org.id}/properties`, { headers: ah() });
        if (propertiesRes.ok) setProperties(await propertiesRes.json());
      }
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to update organization', variant: 'destructive' });
    } finally {
      setAutoEnableSaving(false);
    }
  };

  const handleToggleProperty = async (property: OrgProperty) => {
    if (!params.orgId) return;
    setPropertySavingId(property.id);
    try {
      const res = await fetch(`/api/admin/direct/client-orgs/${params.orgId}/properties/${property.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ enabled: !property.enabled }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Failed to update property access');
      }
      setProperties(items => items.map(item => item.id === property.id ? { ...item, enabled: !property.enabled } : item));
      toast({ title: property.enabled ? 'Property removed' : 'Property assigned', description: property.name });
    } catch (error) {
      toast({ title: 'Could not update property access', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setPropertySavingId(null);
    }
  };

  useEffect(() => { loadAll(); }, [params.orgId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggleUser = async (user: OrgUser) => {
    try {
      const res = await fetch(`/api/admin/org/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      if (!res.ok) throw new Error();
      setUsers(u => u.map(x => x.id === user.id ? { ...x, isActive: !user.isActive } : x));
      toast({ title: user.isActive ? 'User deactivated' : 'User activated' });
    } catch {
      toast({ title: 'Failed to update user', variant: 'destructive' });
    }
  };

  const handleInviteUser = async () => {
    if (!inviteForm.name || !inviteForm.email) {
      toast({ title: 'Name and email are required', variant: 'destructive' }); return;
    }
    setInviteSaving(true);
    try {
      const res = await fetch('/api/admin/org/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({
          orgId: params.orgId,
          name: inviteForm.name,
          email: inviteForm.email,
          phone: inviteForm.phone || undefined,
          role: inviteForm.role,
          sendInvite: inviteForm.sendInvite,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? 'Failed');
      }
      const created = await res.json() as { inviteToken?: string };
      toast({ title: 'User invited', description: inviteForm.email });

      // If not emailed, show invite link in UI so admin can share it manually
      if (!inviteForm.sendInvite && created.inviteToken) {
        const base = window.location.origin;
        setLastInviteLink(`${base}/org/reset-password?token=${created.inviteToken}`);
      } else {
        setLastInviteLink(null);
      }

      setInviteForm({ ...BLANK_INVITE });
      setInviteOpen(false);
      loadAll();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setInviteSaving(false);
    }
  };

  if (loading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center py-24">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </AdminLayout>
    );
  }

  if (!org) {
    return (
      <AdminLayout>
        <div className="max-w-4xl">
          <Button variant="ghost" size="sm" className="mb-4 -ml-1 text-muted-foreground"
            onClick={() => navigate('/admin/direct/client-orgs')}>
            <ArrowLeft className="h-4 w-4 mr-1" /> Back
          </Button>
          <Card>
            <CardContent className="flex items-center gap-3 py-12 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              Organization not found.
            </CardContent>
          </Card>
        </div>
      </AdminLayout>
    );
  }

  const LANG_LABELS: Record<string, string> = { en: 'English', nl: 'Dutch', pap: 'Papiamento', es: 'Spanish' };

  return (
    <AdminLayout>
      <div className="max-w-4xl space-y-6">

        {/* ── Back + Heading ── */}
        <div>
          <Button variant="ghost" size="sm" className="mb-3 -ml-1 text-muted-foreground"
            onClick={() => navigate('/admin/direct/client-orgs')}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            Property Operations — Organizations
          </Button>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 shrink-0">
                <Building2 className="h-5 w-5 text-indigo-600" />
              </div>
              <div>
                <h1 className="text-xl font-display font-bold">{org.name}</h1>
                <Badge variant={org.isActive ? 'default' : 'secondary'} className="mt-0.5">
                  {org.isActive ? 'Active' : 'Inactive'}
                </Badge>
              </div>
            </div>
          </div>
        </div>

        {/* ── Org Profile Card ── */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Building2 className="h-4 w-4 text-muted-foreground" />
              Organization Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">Finance Email</p>
              <p className="flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                {org.financeEmail}
              </p>
            </div>
            {org.generalContactEmail && (
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">General Contact Email</p>
                <p className="flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  {org.generalContactEmail}
                </p>
              </div>
            )}
            {org.contactPhone && (
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">Phone</p>
                <p className="flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  {org.contactPhone}
                </p>
              </div>
            )}
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">Currency</p>
              <p>{org.defaultCurrency}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">Invoice Schedule</p>
              <p className="capitalize">{org.invoiceSchedule} · cutoff day {org.invoiceCutoffDay}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">Invoice Language</p>
              <p>{LANG_LABELS[org.preferredInvoiceLanguage] ?? org.preferredInvoiceLanguage}</p>
            </div>
            {org.billingAddress && (
              <div className="sm:col-span-2">
                <p className="text-xs text-muted-foreground mb-0.5">Billing Address</p>
                <p>{org.billingAddress}</p>
              </div>
            )}
            {org.paymentProcessingNotes && (
              <div className="sm:col-span-2">
                <p className="text-xs text-muted-foreground mb-0.5">Payment Processing Notes</p>
                <p className="text-muted-foreground whitespace-pre-wrap text-xs">{org.paymentProcessingNotes}</p>
              </div>
            )}
            {org.invoiceRequirements && (
              <div className="sm:col-span-2">
                <p className="text-xs text-muted-foreground mb-0.5">Invoice Requirements</p>
                <p className="text-muted-foreground whitespace-pre-wrap text-xs">{org.invoiceRequirements}</p>
              </div>
            )}
            {org.adminNotes && (
              <div className="sm:col-span-2">
                <p className="text-xs text-muted-foreground mb-0.5">Admin Notes (internal)</p>
                <p className="text-muted-foreground whitespace-pre-wrap text-xs">{org.adminNotes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Lucha connection (admins only; the API refuses staff too) ── */}
        {role === 'admin' && (
          <LuchaConnectionCard
            org={org}
            token={token}
            onOrgUpdated={patch => setOrg(current => current ? { ...current, ...patch } : current)}
          />
        )}

        {/* ── Org Users ── */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" />
                Users
                <span className="text-xs font-normal text-muted-foreground ml-1">({users.length})</span>
              </CardTitle>
              <Button size="sm" variant="outline" onClick={() => { setLastInviteLink(null); setInviteOpen(true); }}>
                <UserPlus className="h-4 w-4 mr-1.5" />
                Invite User
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {/* Last invite link (show once, manual share) */}
            {lastInviteLink && (
              <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm">
                <p className="font-medium text-indigo-800 mb-1">Invite link (share manually)</p>
                <p className="text-xs text-indigo-700 break-all font-mono select-all">{lastInviteLink}</p>
                <Button size="sm" variant="ghost" className="mt-2 text-xs h-7" onClick={() => {
                  navigator.clipboard.writeText(lastInviteLink);
                  toast({ title: 'Copied to clipboard' });
                }}>Copy</Button>
              </div>
            )}
            {users.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No users yet. Invite the first one.</p>
            ) : (
              <div className="divide-y">
                {users.map(u => (
                  <div key={u.id} className="py-3 flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{u.name}</span>
                        <Badge variant="outline" className="text-xs capitalize">{u.role}</Badge>
                        {!u.hasPassword && (
                          <Badge variant="secondary" className="text-xs">Invite pending</Badge>
                        )}
                        {!u.isActive && (
                          <Badge variant="secondary" className="text-xs">Inactive</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{u.email}{u.phone ? ` · ${u.phone}` : ''}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className={u.isActive ? 'text-destructive hover:text-destructive' : ''}
                      onClick={() => handleToggleUser(u)}
                    >
                      {u.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Provider Access ── */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-muted-foreground" />
              Service Provider Access
              <span className="text-xs font-normal text-muted-foreground ml-1">
                ({providers.filter(provider => provider.enabled).length} enabled)
              </span>
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Enable a Hasi Direct provider to work with this organization and appear in its active Lucha provider list.
            </p>
          </CardHeader>
          <CardContent>
            {providers.length === 0 ? (
              <p className="text-sm text-muted-foreground py-2">No approved providers are available yet.</p>
            ) : (
              <div className="divide-y">
                {providers.map(provider => {
                  const canEnable = provider.hasDirectApproved && !provider.isPaused;
                  return (
                    <div key={provider.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{provider.companyName || 'Independent provider'}</p>
                        <p className="text-xs text-muted-foreground truncate">Provider: {provider.displayName}</p>
                        {!canEnable && (
                          <p className="mt-1 text-xs text-amber-700">Approve Hasi Direct access and unpause this provider before enabling them here.</p>
                        )}
                      </div>
                      <div className="shrink-0 flex items-center gap-2">
                        {provider.enabled && (
                          <Button size="sm" variant="ghost" onClick={() => void openQuickLink(provider)}>
                            <Link2 className="h-4 w-4 mr-1" /> Quick link
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant={provider.enabled ? 'default' : 'outline'}
                          disabled={providerSavingId === provider.id || (!canEnable && !provider.enabled)}
                          onClick={() => handleToggleProvider(provider)}
                        >
                          {providerSavingId === provider.id ? <Loader2 className="h-4 w-4 animate-spin" /> : provider.enabled ? 'Enabled' : 'Enable'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Org Properties (Lucha properties linked via assignments) ── */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <MapPin className="h-4 w-4 text-muted-foreground" />
              Properties
              <span className="text-xs font-normal text-muted-foreground ml-1">
                ({properties.filter(property => property.enabled).length} assigned)
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-4 flex items-start justify-between gap-4 rounded-lg border bg-muted/30 px-3 py-3">
              <div className="min-w-0">
                <Label htmlFor="auto-enable-hostfully" className="text-sm font-medium">Automatically enable all Hostfully properties</Label>
                <p className="text-xs text-muted-foreground mt-1">
                  Every active property synced from Hostfully is assigned to this organization so providers can select it.
                  Un-assign any property below to hide it from providers; that choice is kept on future syncs.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {autoEnableSaving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                <Switch
                  id="auto-enable-hostfully"
                  checked={org?.autoEnableHostfullyProperties ?? false}
                  disabled={autoEnableSaving || !org}
                  onCheckedChange={(checked) => void handleToggleAutoEnableHostfully(checked)}
                />
              </div>
            </div>
            {properties.length === 0 ? (
              <p className="text-sm text-muted-foreground py-2">
                No properties are available in the property directory.
              </p>
            ) : (
              <div className="divide-y">
                {properties.map(p => (
                  <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium flex items-center gap-2">
                        <span className="truncate">{p.name}</span>
                        {p.isHostfully && <Badge variant="outline" className="text-[10px] font-normal shrink-0">Hostfully</Badge>}
                        {!p.isActive && <Badge variant="outline" className="text-[10px] font-normal shrink-0 text-muted-foreground">Inactive</Badge>}
                      </p>
                      <p className="text-xs text-muted-foreground">{p.address}</p>
                    </div>
                    <div className="shrink-0 flex items-center gap-3">
                      <Button size="sm" variant={p.enabled ? 'default' : 'outline'}
                        disabled={propertySavingId === p.id || (!p.isActive && !p.enabled)} onClick={() => handleToggleProperty(p)}>
                        {propertySavingId === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : p.enabled ? 'Assigned' : 'Assign'}
                      </Button>
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/hostfully/reviews?propertyId=${encodeURIComponent(p.id)}`)}
                        className="text-xs text-secondary hover:underline"
                      >
                        Reviews
                      </button>
                      {p.mapLink && (
                        <a href={p.mapLink} target="_blank" rel="noopener noreferrer"
                          className="text-xs text-secondary flex items-center gap-1 hover:underline">
                          Map <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Org Assignments ── */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <CardTitle className="text-base flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-muted-foreground" />
                Assignments
                <span className="text-xs font-normal text-muted-foreground ml-1">({assignments.length})</span>
              </CardTitle>
              <Button size="sm" variant="outline" onClick={() => navigate('/admin/direct')}>
                <Plus className="h-4 w-4 mr-1.5" />
                New Assignment
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {assignments.length === 0 ? (
              <p className="text-sm text-muted-foreground py-2 text-center">No assignments yet.</p>
            ) : (
              <div className="divide-y">
                {assignments.map(a => (
                  <div key={a.id}
                    className="py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-muted/30 -mx-2 px-2 rounded transition-colors"
                    onClick={() => navigate(`/admin/direct/assignments/${a.id}`)}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap mb-0.5">
                        <span className="text-xs font-mono text-muted-foreground">{a.assignmentNumber}</span>
                        <span className={`inline-flex text-xs font-medium px-2 py-0.5 rounded-full ${
                          a.status === 'draft' ? 'bg-gray-100 text-gray-600'
                          : a.status === 'invited' ? 'bg-blue-100 text-blue-700'
                          : a.status === 'accepted' || a.status === 'in_progress' ? 'bg-green-100 text-green-700'
                          : a.status === 'admin_approved' || a.status === 'ready_for_invoice' ? 'bg-emerald-100 text-emerald-700'
                          : a.status === 'invoiced' ? 'bg-gray-100 text-gray-600'
                          : 'bg-orange-100 text-orange-700'
                        }`}>
                          {STATUS_LABELS[a.status] ?? a.status}
                        </span>
                        {a.priority && a.priority !== 'normal' && (
                          <span className="text-xs text-orange-600 capitalize">{a.priority}</span>
                        )}
                      </div>
                      <p className="text-sm font-medium truncate">{a.propertyName} — {a.title}</p>
                      {a.assignedProvider && (
                        <p className="text-xs text-muted-foreground mt-0.5">→ {a.assignedProvider.displayName}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {a.labourPrice != null && (
                        <span className="text-sm text-muted-foreground">{org.defaultCurrency} {a.labourPrice.toLocaleString()}</span>
                      )}
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

      </div>

      {/* ── Invite User Dialog ── */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Invite User to {org.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Full Name *</Label>
              <Input className="mt-1" value={inviteForm.name}
                onChange={e => setInviteForm(f => ({ ...f, name: e.target.value }))}
                placeholder="Jane Smith" />
            </div>
            <div>
              <Label>Email *</Label>
              <Input className="mt-1" type="email" value={inviteForm.email}
                onChange={e => setInviteForm(f => ({ ...f, email: e.target.value }))}
                placeholder="jane@example.com" />
            </div>
            <div>
              <Label>Phone <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input className="mt-1" value={inviteForm.phone}
                onChange={e => setInviteForm(f => ({ ...f, phone: e.target.value }))}
                placeholder="+297 000 0000" />
            </div>
            <div>
              <Label>Role</Label>
              <Select value={inviteForm.role} onValueChange={v => setInviteForm(f => ({ ...f, role: v }))}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="manager">Manager</SelectItem>
                  <SelectItem value="agent">Agent</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <input
                id="sendInvite"
                type="checkbox"
                className="h-4 w-4 rounded border-gray-300"
                checked={inviteForm.sendInvite}
                onChange={e => setInviteForm(f => ({ ...f, sendInvite: e.target.checked }))}
              />
              <label htmlFor="sendInvite" className="text-sm cursor-pointer select-none">
                Send invite email automatically
              </label>
            </div>
            {!inviteForm.sendInvite && (
              <p className="text-xs text-muted-foreground rounded-md bg-muted px-3 py-2">
                An invite link will be shown after saving — copy and share it manually.
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button onClick={handleInviteUser} disabled={inviteSaving}>
              {inviteSaving ? 'Sending…' : 'Send Invite'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Quick-log link dialog ── */}
      <Dialog open={!!quickLinkProvider} onOpenChange={open => { if (!open) setQuickLinkProvider(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Quick-log link · {quickLinkProvider?.companyName || quickLinkProvider?.displayName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              A personal link for this provider to log a finished {org?.name} job from their phone in one screen — no login.
              It creates, starts and submits the job for review in one go. Anyone with the link can log jobs as this provider, so share it privately and revoke it if it leaks.
            </p>
            {quickLinkBusy && !quickLink ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : quickLink?.url ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Input readOnly value={quickLink.url} className="font-mono text-xs" onFocus={e => e.currentTarget.select()} />
                  <Button
                    size="icon"
                    variant="outline"
                    onClick={() => { void navigator.clipboard.writeText(quickLink.url!); toast({ title: 'Copied to clipboard' }); }}
                    aria-label="Copy link"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
                {quickLink.expiresAt && (
                  <p className="text-xs text-muted-foreground">Valid until {new Date(quickLink.expiresAt).toLocaleDateString()}. Disabling the provider for this organization also disables the link.</p>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground rounded-md bg-muted px-3 py-2">No quick link has been issued yet.</p>
            )}
          </div>
          <DialogFooter className="gap-2">
            {quickLink?.url && (
              <Button variant="outline" onClick={() => void revokeQuickLink()} disabled={quickLinkBusy}>Revoke</Button>
            )}
            <Button onClick={() => void issueQuickLink()} disabled={quickLinkBusy}>
              {quickLinkBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : quickLink?.url ? 'Replace link' : 'Create link'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
