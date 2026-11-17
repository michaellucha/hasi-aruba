import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { InstallBanner } from '@/components/install-banner';
import { AgreementModal } from '@/components/provider/agreement-modal';
import { BandPill, CoastBand, CoastEmpty, LinkList, LinkRow, SectionLabel, WorkCard, WorkCardSkeleton, useFmt } from '@/components/provider/coast';
import { useGetProviderDashboardOverview, useGetMyProviderProfile } from '@workspace/api-client-react';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { useProviderWork } from '@/lib/provider-work';
import { Inbox, Receipt, Star, UserRound, AlertCircle, RefreshCw, Hourglass, PencilLine, CheckCircle2 } from 'lucide-react';

/** Today: what needs the provider now, what is going, and a glance at money. */
export default function ProviderDashboardPage() {
  const { data: overview } = useGetProviderDashboardOverview();
  const { data: profile, isLoading: profileLoading } = useGetMyProviderProfile();
  const { lang } = useI18n();
  const { tf, t, awg, date } = useFmt();
  const { token } = useAuth();
  const work = useProviderWork();
  const [agreementStatus, setAgreementStatus] = useState<{ accepted: boolean; needsUpdate: boolean } | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/me/agreement-status', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json())
      .then((data: { accepted: boolean; needsUpdate: boolean }) => setAgreementStatus(data))
      .catch(() => setAgreementStatus({ accepted: true, needsUpdate: false })); // fail-open: don't block on network error
  }, [token]);

  // Where the application stands (autonomy round, A7): under review, or changes Hasi asked for.
  const [application, setApplication] = useState<{ status: string; note: string | null } | null>(null);
  const [resubmit, setResubmit] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/me/application', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then((data: { status: string; note: string | null } | null) => setApplication(data))
      .catch(() => setApplication(null));
  }, [token]);
  const sendAgain = async () => {
    setResubmit('sending');
    try {
      const r = await fetch('/api/provider/me/application/resubmit', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(String(r.status));
      setResubmit('sent');
      setApplication(a => (a ? { ...a, status: 'application_submitted', note: null } : a));
    } catch {
      setResubmit('error');
    }
  };

  const name = profile?.displayName?.split(' ')[0] ?? '';
  const needs = work.items.filter(i => i.needsMe);
  const going = work.items.filter(i => !i.needsMe && (i.stage === 'booked' || i.stage === 'doing'));
  const unread = overview?.unreadChatMessages ?? 0;

  const title = work.isLoading
    ? ' '
    : needs.length === 1 ? t('pw.today.titleNeeds1')
    : needs.length > 1 ? tf('pw.today.titleNeedsN', { n: needs.length })
    : going.length === 1 ? t('pw.today.titleBusy1')
    : going.length > 1 ? tf('pw.today.titleBusy', { n: going.length })
    : t('pw.today.titleQuiet');

  const profileChecks = profile ? [!!profile.displayName, !!profile.bio, !!profile.whatsapp, !!profile.logoUrl] : [];
  const profilePct = profileChecks.length ? Math.round((profileChecks.filter(Boolean).length / profileChecks.length) * 100) : 100;

  return (
    <ProviderLayout>
      {agreementStatus?.needsUpdate && (
        <AgreementModal
          onAccept={() => { setAgreementStatus({ accepted: true, needsUpdate: false }); work.refetch(); }}
          lang={lang as 'en' | 'es'}
          token={token}
        />
      )}

      <CoastBand eyebrow={name ? tf('pw.today.hello', { name }) : t('pw.today.helloNoName')} title={title}>
        {!work.isLoading && needs.length > 0 && <BandPill href="/provider/jobs"><b className="text-hasi-warm-yellow">{needs.length}</b>{t('pw.today.pillNew')}</BandPill>}
        {!work.isLoading && going.length > 0 && <BandPill href="/provider/jobs?show=booked"><b className="text-hasi-warm-yellow">{going.length}</b>{t('pw.today.pillGoing')}</BandPill>}
        {unread > 0 && <BandPill href="/provider/messages"><b className="text-hasi-warm-yellow">{unread}</b>{t('pw.today.pillUnread')}</BandPill>}
      </CoastBand>

      <div className="relative -mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="min-w-0">
          {application?.status === 'application_submitted' && (
            <section aria-labelledby="app-review-h" className="mb-4 flex items-start gap-3 rounded-2xl bg-hasi-light-aqua px-4 py-4 text-sm text-hasi-navy">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-hasi-aqua-ink">
                {resubmit === 'sent' ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <Hourglass className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="app-review-h" className="font-display text-base font-semibold">{t('pw.app.reviewTitle')}</h2>
                <p className="mt-1 text-hasi-navy/80" role={resubmit === 'sent' ? 'status' : undefined}>{resubmit === 'sent' ? t('pw.app.resubmitted') : t('pw.app.reviewBody')}</p>
              </div>
            </section>
          )}
          {application?.status === 'pending_changes' && (
            <section aria-labelledby="app-changes-h" className="mb-4 rounded-2xl bg-hasi-amber-wash px-4 py-4 text-sm text-hasi-amber-ink">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white"><PencilLine className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <h2 id="app-changes-h" className="font-display text-base font-semibold text-hasi-navy">{t('pw.app.changesTitle')}</h2>
                  <p className="mt-1">{t('pw.app.changesBody')}</p>
                  {application.note && (
                    <p className="mt-2 whitespace-pre-line break-words rounded-xl bg-white/70 px-3 py-2 text-hasi-navy"><span className="font-semibold">{t('pw.app.changesNote')}:</span> {application.note}</p>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 sm:pl-[52px]">
                <button type="button" onClick={sendAgain} disabled={resubmit === 'sending'}
                  className="inline-flex min-h-11 items-center rounded-[14px] bg-hasi-navy px-5 font-display font-semibold text-white hover:bg-hasi-deep-blue focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise disabled:cursor-not-allowed disabled:opacity-60">
                  {resubmit === 'sending' ? t('pw.app.resubmitting') : t('pw.app.resubmit')}
                </button>
                <Link href="/provider/profile" className="inline-flex min-h-11 items-center rounded-[14px] bg-white px-4 font-semibold text-hasi-navy hover:bg-hasi-off-white focus-visible:outline-2 focus-visible:outline-hasi-turquoise">{t('pw.app.editProfile')}</Link>
                {resubmit === 'error' && <p role="alert" className="w-full text-red-800">{t('pw.app.resubmitError')}</p>}
              </div>
            </section>
          )}
          {work.agreementNeeded && !agreementStatus?.needsUpdate && (
            <p className="mb-4 flex items-start gap-2 rounded-2xl bg-hasi-amber-wash px-4 py-3 text-sm text-hasi-amber-ink">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('pw.jobs.agreement')}
            </p>
          )}
          {work.isError && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-3 text-sm shadow-[0_1px_0_var(--hasi-line)]">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <span className="flex-1">{t('pw.jobs.loadError')}</span>
              <button onClick={work.refetch} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 font-semibold text-hasi-navy hover:bg-hasi-sand focus-visible:outline-2 focus-visible:outline-hasi-turquoise">
                <RefreshCw className="h-4 w-4" aria-hidden="true" />{t('pw.jobs.retry')}
              </button>
            </div>
          )}

          {work.isLoading ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"><WorkCardSkeleton /><WorkCardSkeleton /></div>
          ) : needs.length === 0 && going.length === 0 ? (
            <CoastEmpty icon={Inbox} title={t('pw.today.quietTitle')} body={t('pw.today.quietBody')}
              action={<Link href="/provider/jobs" className="inline-flex min-h-11 items-center rounded-[14px] bg-hasi-navy px-5 font-display font-semibold text-white hover:bg-hasi-deep-blue focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise">{t('pw.today.seeAll')}</Link>} />
          ) : (
            <>
              {needs.length > 0 && (
                <section aria-labelledby="needs-h">
                  <h2 id="needs-h" className="sr-only">{t('pw.today.needsYou')}</h2>
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    {needs.slice(0, 6).map(item => <WorkCard key={item.key} item={item} />)}
                  </div>
                </section>
              )}
              {going.length > 0 && (
                <section aria-labelledby="going-h">
                  <SectionLabel count={going.length}><span id="going-h">{t('pw.today.going')}</span></SectionLabel>
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    {going.slice(0, 4).map(item => <WorkCard key={item.key} item={item} />)}
                  </div>
                </section>
              )}
              {(needs.length > 6 || going.length > 4) && (
                <Link href="/provider/jobs" className="mt-5 inline-flex min-h-11 items-center font-semibold text-hasi-aqua-ink underline-offset-4 hover:underline">{t('pw.today.seeAll')} →</Link>
              )}
            </>
          )}

          <div className="mt-6"><InstallBanner variant="provider" /></div>
        </div>

        <aside className="space-y-4 lg:pt-0">
          <LinkList>
            <LinkRow
              href="/provider/money"
              icon={Receipt}
              title={t('pw.today.owe')}
              hint={overview?.nextStatementDate ? tf('pw.today.nextBill', { date: date(overview.nextStatementDate) }) : undefined}
              value={overview ? awg(overview.pendingBalanceAwg) : undefined}
            />
            <LinkRow
              href="/provider/reviews"
              icon={Star}
              title={t('pw.today.rating')}
              hint={overview?.averageRating == null ? t('pw.today.noRating') : undefined}
              value={overview?.averageRating != null ? `${overview.averageRating.toFixed(1)} ★` : undefined}
            />
          </LinkList>

          {!profileLoading && profile && profilePct < 100 && (
            <div className="rounded-[22px_22px_22px_6px] bg-hasi-light-aqua p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-hasi-aqua-ink"><UserRound className="h-5 w-5" aria-hidden="true" /></span>
                <p className="flex-1 font-display font-semibold text-hasi-navy">{t('pw.today.profileTitle')}</p>
                <span className="font-display font-bold text-hasi-aqua-ink">{profilePct}%</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuenow={profilePct} aria-valuemin={0} aria-valuemax={100} aria-label={t('pw.today.profileTitle')}>
                <div className="h-full rounded-full bg-hasi-turquoise" style={{ width: `${profilePct}%` }} />
              </div>
              <p className="mt-3 text-sm text-hasi-navy/80">{t('pw.today.profileBody')}</p>
              <Link href="/provider/profile" className="mt-3 inline-flex min-h-11 items-center rounded-[14px] bg-white px-4 font-semibold text-hasi-navy hover:bg-hasi-off-white focus-visible:outline-2 focus-visible:outline-hasi-turquoise">{t('pw.today.profileCta')}</Link>
            </div>
          )}
        </aside>
      </div>
    </ProviderLayout>
  );
}
