import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { Mail, AlertCircle } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Invite {
  id: string;
  inviteToken: string;
  status: string;
  expiresAt: string | null;
  sentAt: string | null;
  requestNumber: string | null;
  title: string | null;
  categoryName: string | null;
  areaName: string | null;
  description: string | null;
}

// ─── Invite list item ─────────────────────────────────────────────────────────

function InviteCard({ invite }: { invite: Invite }) {
  const { t } = useI18n();
  const expired = invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false;
  const responded = invite.status === 'responded';

  return (
    <Link href={`/provider/invites/${invite.inviteToken}`}>
      <Card className={`cursor-pointer hover:border-primary/50 hover:shadow-sm transition-all ${
        expired ? 'opacity-60' : ''
      }`}>
        <CardContent className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
              {invite.requestNumber && (
                <span className="font-mono text-xs text-muted-foreground">{invite.requestNumber}</span>
              )}
              {!expired && !responded && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                  {t('invite.pending')}
                </span>
              )}
            </div>
            <p className="font-medium text-sm truncate">{invite.title ?? 'Service Request'}</p>
            <p className="text-xs text-muted-foreground truncate">
              {[invite.categoryName, invite.areaName].filter(Boolean).join(' · ')}
            </p>
          </div>
          <span className={`text-xs px-2 py-0.5 rounded-full border font-medium shrink-0 ${
            responded ? 'bg-green-50 text-green-700 border-green-200' :
            expired ? 'bg-red-50 text-red-700 border-red-200' :
            'bg-yellow-50 text-yellow-700 border-yellow-200'
          }`}>
            {expired ? 'Expired' : responded ? t('invite.responded') : 'Pending'}
          </span>
        </CardContent>
      </Card>
    </Link>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderInvitesPage() {
  const { token: authToken } = useAuth();
  const { t } = useI18n();
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!authToken) return;
    fetch('/api/provider/invites', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(r => r.ok ? r.json() : [])
      .then(setInvites)
      .catch(() => setInvites([]))
      .finally(() => setLoading(false));
  }, [authToken]);

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">{t('provider.invites')}</h1>

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-4">
                  <div className="h-3 bg-muted rounded w-24 mb-2"></div>
                  <div className="h-4 bg-muted rounded w-1/2 mb-1"></div>
                  <div className="h-3 bg-muted rounded w-1/3"></div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : invites.length > 0 ? (
          <div className="space-y-3">
            {invites.map(inv => <InviteCard key={inv.id} invite={inv} />)}
          </div>
        ) : (
          <EmptyState
            icon={Mail}
            title={t('responses.empty')}
            description="New service request invites will appear here"
          />
        )}
      </div>
    </ProviderLayout>
  );
}
