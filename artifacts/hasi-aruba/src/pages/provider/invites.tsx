import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { Mail, AlertCircle, Clock, ChevronRight, MapPin, Tag, Star } from 'lucide-react';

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
  isEarlyAccess: boolean;
  earlyAccessExpiresAt: string | null;
}

// ─── Invite list item ─────────────────────────────────────────────────────────

function InviteCard({ invite }: { invite: Invite }) {
  const { t } = useI18n();
  const expired = invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false;
  const responded = invite.status === 'responded';
  const pending = !expired && !responded;

  // Urgency: expiring within 24h
  const expiresIn = invite.expiresAt ? new Date(invite.expiresAt).getTime() - Date.now() : Infinity;
  const expiringSoon = expiresIn > 0 && expiresIn < 24 * 60 * 60 * 1000;

  // Early-access countdown (minutes remaining in the exclusive window)
  const earlyAccessMs = invite.earlyAccessExpiresAt ? new Date(invite.earlyAccessExpiresAt).getTime() - Date.now() : -1;
  const earlyAccessActive = invite.isEarlyAccess && earlyAccessMs > 0;
  const earlyAccessMinutes = earlyAccessActive ? Math.ceil(earlyAccessMs / 60000) : 0;

  return (
    <Link href={`/provider/invites/${invite.inviteToken}`}>
      <Card
        className={[
          'cursor-pointer transition-all group',
          expired ? 'opacity-60' : '',
          pending && expiringSoon
            ? 'border-amber-300 hover:border-amber-400 hover:shadow-sm'
            : pending
            ? 'border-secondary/30 hover:border-secondary/60 hover:shadow-sm'
            : responded
            ? 'hover:border-green-300 hover:shadow-sm'
            : 'hover:border-border hover:shadow-sm',
        ].join(' ')}
      >
        <CardContent className="p-4">
          <div className="flex items-start gap-3">
            {/* Icon */}
            <div
              className={[
                'h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                pending && expiringSoon
                  ? 'bg-amber-100 text-amber-700'
                  : pending
                  ? 'bg-secondary/15 text-secondary'
                  : responded
                  ? 'bg-green-50 text-green-700'
                  : 'bg-red-50 text-red-600',
              ].join(' ')}
            >
              {pending ? (
                expiringSoon ? <Clock className="h-4 w-4" /> : <Mail className="h-4 w-4" />
              ) : responded ? (
                <Mail className="h-4 w-4" />
              ) : (
                <AlertCircle className="h-4 w-4" />
              )}
            </div>

            {/* Content */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                {invite.requestNumber && (
                  <span className="font-mono text-[11px] text-muted-foreground">{invite.requestNumber}</span>
                )}
                {/* Early access badge */}
                {invite.isEarlyAccess && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-300">
                    <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500" />
                    {earlyAccessActive ? `Early access · ${earlyAccessMinutes}m left` : 'Early access'}
                  </span>
                )}
                {/* Status badge */}
                {expired ? (
                  <span className="inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                    {t('invite.statusExpiredBadge')}
                  </span>
                ) : responded ? (
                  <span className="inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200">
                    {t('invite.responded')}
                  </span>
                ) : expiringSoon ? (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                    <Clock className="h-2.5 w-2.5" /> {t('invite.expiringSoon')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#EAF9F7] text-secondary border border-secondary/30">
                    <AlertCircle className="h-2.5 w-2.5" /> {t('invite.pending')}
                  </span>
                )}
              </div>

              <p className="font-semibold text-sm leading-snug mb-1.5">
                {invite.title ?? t('invite.defaultTitle')}
              </p>

              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {invite.categoryName && (
                  <span className="flex items-center gap-1">
                    <Tag className="h-3 w-3" /> {invite.categoryName}
                  </span>
                )}
                {invite.areaName && (
                  <span className="flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {invite.areaName}
                  </span>
                )}
                {invite.expiresAt && !expired && !responded && (
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {t('invite.deadline')} {new Date(invite.expiresAt).toLocaleDateString()}
                  </span>
                )}
              </div>
            </div>

            {/* Arrow */}
            <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-2.5 group-hover:text-foreground transition-colors" />
          </div>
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

  const pending = invites.filter(i => {
    const expired = i.expiresAt ? new Date(i.expiresAt) < new Date() : false;
    return !expired && i.status !== 'responded';
  });
  const responded = invites.filter(i => i.status === 'responded');
  const expired = invites.filter(i => {
    const exp = i.expiresAt ? new Date(i.expiresAt) < new Date() : false;
    return exp && i.status !== 'responded';
  });

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.invites')}</h1>
            <p className="text-sm text-muted-foreground mt-1">{t('invites.subtitle')}</p>
          </div>
          {!loading && pending.length > 0 && (
            <div className="shrink-0 h-8 min-w-[2rem] rounded-full bg-secondary text-white text-sm font-bold flex items-center justify-center px-2.5">
              {pending.length}
            </div>
          )}
        </div>

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-4">
                  <div className="flex gap-3">
                    <div className="h-9 w-9 rounded-xl bg-muted shrink-0" />
                    <div className="flex-1">
                      <div className="h-3 bg-muted rounded w-24 mb-2" />
                      <div className="h-4 bg-muted rounded w-1/2 mb-2" />
                      <div className="h-3 bg-muted rounded w-1/3" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : invites.length > 0 ? (
          <div className="space-y-6">
            {pending.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t('invites.section.pending')} · {pending.length}
                </h2>
                <div className="space-y-2">
                  {pending.map(inv => <InviteCard key={inv.id} invite={inv} />)}
                </div>
              </div>
            )}
            {responded.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t('invites.section.responded')} · {responded.length}
                </h2>
                <div className="space-y-2">
                  {responded.map(inv => <InviteCard key={inv.id} invite={inv} />)}
                </div>
              </div>
            )}
            {expired.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t('invites.section.expired')} · {expired.length}
                </h2>
                <div className="space-y-2">
                  {expired.map(inv => <InviteCard key={inv.id} invite={inv} />)}
                </div>
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            icon={Mail}
            title={t('ds.empty.noInvites')}
            description={t('ds.empty.noInvitesDesc')}
          />
        )}
      </div>
    </ProviderLayout>
  );
}
