import { useState, useEffect } from 'react';
import { useParams } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import {
  Mail, Loader2, AlertCircle, Calendar,
  DollarSign, CheckCircle2, Clock,
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface InviteRequest {
  requestNumber: string;
  title: string;
  description: string;
  categoryId: string;
  areaId: string;
  preferredDate?: string | null;
  isFlexibleDate?: boolean;
  isUrgent?: boolean;
  hasAccess?: boolean;
  inspectionAccepted?: boolean;
  budgetAwg?: number | null;
}

interface InviteDetail {
  id: string;
  inviteToken: string;
  status: string;
  expiresAt: string | null;
  sentAt: string | null;
  requestId: string;
  requestNumber?: string;
  categoryName?: string;
  areaName?: string;
  description?: string;
  request?: InviteRequest | null;
}

// ─── Token-specific invite card ───────────────────────────────────────────────

function TokenInviteCard({ invite }: { invite: InviteDetail }) {
  const req = invite.request;
  const expired = invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false;
  const responded = invite.status === 'responded';

  return (
    <Card className={`border-2 ${expired || responded ? 'border-border' : 'border-primary/40 shadow-md'}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="font-mono text-sm text-muted-foreground">{req?.requestNumber}</span>
              {req?.isUrgent && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200">
                  <AlertCircle className="h-3 w-3" /> Urgent
                </span>
              )}
            </div>
            <CardTitle className="text-xl">{req?.title ?? 'Service Request'}</CardTitle>
          </div>
          <div className="shrink-0">
            {expired ? (
              <Badge variant="secondary" className="bg-red-50 text-red-700 border-red-200">Expired</Badge>
            ) : responded ? (
              <Badge variant="secondary" className="bg-green-50 text-green-700 border-green-200">Responded</Badge>
            ) : (
              <Badge variant="secondary" className="bg-primary/10 text-primary border-primary/20">Pending your response</Badge>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {req?.description && (
          <p className="text-sm text-muted-foreground leading-relaxed">{req.description}</p>
        )}

        <div className="grid grid-cols-2 gap-3 text-sm">
          {req?.preferredDate && (
            <div className="flex items-start gap-2">
              <Calendar className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
              <span>{req.preferredDate}{req.isFlexibleDate ? ' (flexible)' : ''}</span>
            </div>
          )}
          {req?.budgetAwg && (
            <div className="flex items-start gap-2">
              <DollarSign className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
              <span>AWG {req.budgetAwg}</span>
            </div>
          )}
          {req?.inspectionAccepted !== undefined && (
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
              <span>Inspection: {req.inspectionAccepted ? 'accepted' : 'not accepted'}</span>
            </div>
          )}
          {invite.expiresAt && !expired && (
            <div className="flex items-start gap-2">
              <Clock className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
              <span>Expires {new Date(invite.expiresAt).toLocaleDateString()}</span>
            </div>
          )}
        </div>

        {!expired && !responded && (
          <div className="pt-2 border-t">
            <p className="text-sm text-muted-foreground">
              Ready to respond? Contact the admin — response submission will be available here soon.
            </p>
          </div>
        )}

        {responded && (
          <div className="pt-2 border-t">
            <p className="text-sm text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              You've already responded to this invite.
            </p>
          </div>
        )}

        {expired && (
          <div className="pt-2 border-t">
            <p className="text-sm text-destructive/80 flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4" />
              This invite has expired and is no longer open for response.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Invite list item ─────────────────────────────────────────────────────────

function InviteListItem({ invite }: { invite: InviteDetail }) {
  const expired = invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false;
  return (
    <Card className={expired ? 'opacity-60' : ''}>
      <CardContent className="p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-sm">{invite.requestNumber ?? 'Request'}</p>
          <p className="text-xs text-muted-foreground truncate">{invite.description ?? ''}</p>
        </div>
        <span className={`text-xs px-1.5 py-0.5 rounded-full border font-medium ${
            invite.status === 'responded' ? 'bg-green-50 text-green-700 border-green-200' :
            expired ? 'bg-red-50 text-red-700 border-red-200' :
            'bg-yellow-50 text-yellow-700 border-yellow-200'
          }`}>
            {expired ? 'expired' : invite.status}
          </span>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderInvitesPage() {
  const { token: routeToken } = useParams<{ token: string }>();
  const { token: authToken } = useAuth();

  const [invites, setInvites] = useState<InviteDetail[]>([]);
  const [tokenInvite, setTokenInvite] = useState<InviteDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [tokenLoading, setTokenLoading] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  // Fetch the full invite list
  useEffect(() => {
    if (!authToken) return;
    setLoading(true);
    fetch('/api/provider/invites', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(r => r.ok ? r.json() : [])
      .then(setInvites)
      .catch(() => setInvites([]))
      .finally(() => setLoading(false));
  }, [authToken]);

  // If a token is in the URL, fetch that specific invite detail
  useEffect(() => {
    if (!routeToken || !authToken) return;
    setTokenLoading(true);
    setTokenError(null);
    fetch(`/api/provider/invites/${routeToken}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(r => {
        if (!r.ok) throw new Error(r.status === 404 ? 'Invite not found or does not belong to your account.' : 'Failed to load invite.');
        return r.json();
      })
      .then(setTokenInvite)
      .catch(e => setTokenError(e.message))
      .finally(() => setTokenLoading(false));
  }, [routeToken, authToken]);

  // The other invites to show in the list (exclude the highlighted one)
  const otherInvites = routeToken
    ? invites.filter(i => i.inviteToken !== routeToken)
    : invites;

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Invites</h1>

        {/* Token-specific invite (from email link) */}
        {routeToken && (
          <div>
            {tokenLoading ? (
              <Card className="animate-pulse">
                <CardContent className="p-8 flex items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </CardContent>
              </Card>
            ) : tokenError ? (
              <Card className="border-destructive/40">
                <CardContent className="p-6 flex items-start gap-3">
                  <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-destructive text-sm">Could not load invite</p>
                    <p className="text-sm text-muted-foreground mt-0.5">{tokenError}</p>
                  </div>
                </CardContent>
              </Card>
            ) : tokenInvite ? (
              <TokenInviteCard invite={tokenInvite} />
            ) : null}
          </div>
        )}

        {/* Remaining invites list */}
        {loading ? (
          <Card className="animate-pulse">
            <CardContent className="p-12">
              <div className="h-4 bg-muted rounded w-1/2 mb-3"></div>
              <div className="h-4 bg-muted rounded w-3/4"></div>
            </CardContent>
          </Card>
        ) : otherInvites.length > 0 ? (
          <div className="space-y-3">
            {routeToken && (
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                Other Invites
              </p>
            )}
            {otherInvites.map(inv => (
              <InviteListItem key={inv.id} invite={inv} />
            ))}
          </div>
        ) : !routeToken ? (
          <EmptyState
            icon={Mail}
            title="No invites yet"
            description="New service request invites will appear here"
          />
        ) : null}
      </div>
    </ProviderLayout>
  );
}
