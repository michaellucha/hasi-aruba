import { useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { CoastEmpty, PageTitle, SectionLabel, WorkCard, WorkCardSkeleton, useFmt } from '@/components/provider/coast';
import { useProviderWork, type WorkItem } from '@/lib/provider-work';
import { Briefcase, Plus, AlertCircle, RefreshCw } from 'lucide-react';

type Filter = 'needs' | 'booked' | 'doing' | 'done' | 'all';
const FILTERS: Filter[] = ['needs', 'booked', 'doing', 'done', 'all'];

const EMPTY: Record<Filter, string> = {
  needs: 'pw.jobs.emptyNeeds', booked: 'pw.jobs.emptyBooked', doing: 'pw.jobs.emptyDoing', done: 'pw.jobs.emptyDone', all: 'pw.jobs.emptyAll',
};

function matches(item: WorkItem, f: Filter): boolean {
  if (item.stage === 'closed') return false;
  switch (f) {
    case 'needs': return item.needsMe || (item.stage === 'new');
    case 'booked': return item.stage === 'booked' && !item.needsMe;
    case 'doing': return item.stage === 'doing' && !item.needsMe;
    case 'done': return item.stage === 'done';
    default: return true;
  }
}

/** Jobs: Hasi Public invites and jobs and Hasi Direct jobs in one list, each tagged with its source. */
export default function ProviderJobsPage() {
  const { t, tf } = useFmt();
  const work = useProviderWork();
  const search = useSearch();
  const [, navigate] = useLocation();
  const asked = new URLSearchParams(search).get('show') as Filter | null;
  const filter: Filter = asked && FILTERS.includes(asked) ? asked : 'needs';
  const [showClosed, setShowClosed] = useState(false);

  const counts = Object.fromEntries(FILTERS.map(f => [f, work.items.filter(i => matches(i, f)).length])) as Record<Filter, number>;
  const shown = work.items.filter(i => matches(i, filter));
  const closed = work.items.filter(i => i.stage === 'closed');

  const setFilter = (f: Filter) => navigate(f === 'needs' ? '/provider/jobs' : `/provider/jobs?show=${f}`, { replace: true });

  return (
    <ProviderLayout>
      <PageTitle
        title={t('pw.jobs.title')}
        subtitle={t('pw.jobs.subtitle')}
        action={work.hasDirect ? (
          <Link href="/provider/direct/create" className="inline-flex min-h-11 items-center gap-1.5 rounded-[14px] bg-white px-4 text-sm font-semibold text-hasi-navy shadow-[0_1px_0_var(--hasi-line)] hover:bg-hasi-off-white focus-visible:outline-2 focus-visible:outline-hasi-turquoise">
            <Plus className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">{t('pw.jobs.newDirect')}</span><span className="sm:hidden">Direct</span>
          </Link>
        ) : undefined}
      />

      {/* Filter chips: toggle buttons in a labelled group; the pressed one is the filter in use */}
      <div role="group" aria-label={t('pw.jobs.filterLabel')} className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 [scrollbar-width:none]">
        {FILTERS.map(f => {
          const on = f === filter;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={on}
              onClick={() => setFilter(f)}
              className={[
                'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-[15px] font-semibold transition-[background-color,border-color,color] duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise',
                on ? 'border-hasi-navy bg-hasi-navy text-white' : 'border-hasi-line bg-white text-[#3E546A] hover:border-[#CFC6B5]',
              ].join(' ')}
            >
              {t(`pw.jobs.filter.${f}`)}
              {!work.isLoading && counts[f] > 0 && (
                <span className={`rounded-full px-1.5 text-[12px] ${on ? 'bg-white/20' : f === 'needs' ? 'bg-hasi-warm-yellow text-hasi-navy' : 'bg-hasi-sand'}`}>{counts[f]}</span>
              )}
            </button>
          );
        })}
      </div>

      {work.agreementNeeded && (
        <p className="mb-4 flex items-start gap-2 rounded-2xl bg-hasi-amber-wash px-4 py-3 text-sm text-hasi-amber-ink">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('pw.jobs.agreement')} <Link href="/provider/dashboard" className="font-semibold underline">{t('pw.tab.today')}</Link></span>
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

      <div aria-live="polite" aria-busy={work.isLoading}>
        {work.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2"><WorkCardSkeleton /><WorkCardSkeleton /><WorkCardSkeleton /></div>
        ) : shown.length === 0 ? (
          <CoastEmpty icon={Briefcase} title={t(EMPTY[filter])} body={t('pw.jobs.emptyBody')} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {shown.map(item => <WorkCard key={item.key} item={item} />)}
          </div>
        )}
      </div>

      {!work.isLoading && closed.length > 0 && (filter === 'all' || filter === 'done') && (
        <section className="mt-2">
          <SectionLabel count={closed.length}>{t('pw.jobs.closed')}</SectionLabel>
          {showClosed ? (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                {closed.map(item => <WorkCard key={item.key} item={item} showTrack={false} />)}
              </div>
              <button onClick={() => setShowClosed(false)} className="mt-3 min-h-11 font-semibold text-hasi-aqua-ink hover:underline">{t('pw.jobs.hideClosed')}</button>
            </>
          ) : (
            <button onClick={() => setShowClosed(true)} className="min-h-11 rounded-[14px] bg-white px-4 font-semibold text-hasi-navy shadow-[0_1px_0_var(--hasi-line)] hover:bg-hasi-off-white focus-visible:outline-2 focus-visible:outline-hasi-turquoise">
              {tf('pw.jobs.showClosed', { n: closed.length })}
            </button>
          )}
        </section>
      )}
    </ProviderLayout>
  );
}
