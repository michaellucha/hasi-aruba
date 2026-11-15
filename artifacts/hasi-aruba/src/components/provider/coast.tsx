/**
 * Coastline: the provider app's shared pieces (approved direction B, Nov 2026).
 * Navy band with a wave edge, warm sand page, white cards with one "island" corner,
 * a turquoise job track, and a source tag that tells Hasi Public from Hasi Direct.
 */
import { ReactNode } from 'react';
import { Link } from 'wouter';
import { format } from 'date-fns';
import { es as esLocale } from 'date-fns/locale';
import { ChevronRight, MapPin, Building2, CalendarDays, AlertTriangle, Clock, CheckCircle2, type LucideIcon } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import { fill, type WorkItem, type WorkSource, type WorkStage } from '@/lib/provider-work';

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function useFmt() {
  const { lang, t } = useI18n();
  const locale = lang === 'es' ? esLocale : undefined;
  const date = (iso: string | null | undefined, withTime = false) => {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    if (Number.isNaN(d.getTime())) return '';
    const hasTime = withTime && iso.length > 10 && (d.getHours() !== 0 || d.getMinutes() !== 0);
    return format(d, hasTime ? (lang === 'es' ? "EEE d MMM, HH:mm" : 'EEE d MMM, HH:mm') : (lang === 'es' ? 'EEE d MMM' : 'EEE d MMM'), { locale });
  };
  const awg = (n: number | null | undefined) =>
    n == null ? '' : `AWG ${n.toLocaleString(lang === 'es' ? 'es' : 'en', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const tf = (key: string, vars?: Record<string, string | number>) => fill(t(key), vars);
  return { date, awg, tf, t, lang };
}

// ─── Band ────────────────────────────────────────────────────────────────────

/** The navy band at the top of Today (and other hub pages), with a wave edge. Bleeds to the page edges. */
export function CoastBand({ eyebrow, title, children }: { eyebrow?: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <section className="relative -mx-4 -mt-4 sm:-mx-6 sm:-mt-6 lg:-mx-10 lg:-mt-8 bg-hasi-navy text-white px-5 sm:px-8 lg:px-10 pt-6 pb-14 lg:pb-16">
      <div className="max-w-5xl">
        {eyebrow && <p className="text-[15px] font-medium text-[#9FD8D8]">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-[26px] leading-[1.15] sm:text-3xl lg:text-4xl font-bold text-balance">{title}</h1>
        {children && <div className="mt-4 flex flex-wrap gap-2">{children}</div>}
      </div>
      <svg aria-hidden="true" className="absolute inset-x-0 -bottom-px h-8 w-full text-hasi-sand" viewBox="0 0 360 34" preserveAspectRatio="none">
        <path d="M0 34 L0 18 C60 2 120 2 180 14 C240 26 300 28 360 10 L360 34 Z" fill="currentColor" />
      </svg>
    </section>
  );
}

export function BandPill({ children, href }: { children: ReactNode; href?: string }) {
  const cls = 'inline-flex min-h-9 items-center gap-1.5 rounded-full bg-white/12 px-3.5 text-sm font-medium text-white transition-[background-color,border-color,color]';
  return href
    ? <Link href={href} className={`${cls} hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-warm-yellow`}>{children}</Link>
    : <span className={cls}>{children}</span>;
}

/** Plain page heading for list pages (Jobs, Money, Me). */
export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-5">
      <div className="min-w-0">
        <h1 className="font-display text-[28px] sm:text-3xl font-bold leading-tight text-hasi-navy">{title}</h1>
        {subtitle && <p className="mt-1 text-[15px] text-muted-foreground">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SectionLabel({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h2 className="mt-7 mb-3 flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.08em] text-hasi-amber-ink">
      {children}
      {count != null && <span className="rounded-full bg-hasi-amber-wash px-2 py-0.5 text-[12px] tracking-normal">{count}</span>}
    </h2>
  );
}

// ─── Source tag and track ────────────────────────────────────────────────────

export function SourceTag({ source, company }: { source: WorkSource; company?: string | null }) {
  const { t } = useI18n();
  return source === 'public'
    ? <span className="inline-flex items-center rounded-full bg-hasi-light-aqua px-2.5 py-1 text-xs font-bold text-hasi-aqua-ink">{t('pw.source.public')}</span>
    : <span className="inline-flex items-center rounded-full bg-hasi-amber-wash px-2.5 py-1 text-xs font-bold text-hasi-amber-ink">{t('pw.source.direct')}{company ? ` · ${company}` : ''}</span>;
}

const STAGES: WorkStage[] = ['new', 'booked', 'doing', 'done'];

/** Price/Accept → Booked → Doing → Done. Customers see the same track on their status page later. */
export function JobTrack({ source, stage }: { source: WorkSource; stage: WorkStage }) {
  const { t } = useI18n();
  if (stage === 'closed') return null;
  const at = STAGES.indexOf(stage);
  const labels = [source === 'direct' ? t('pw.stage.accept') : t('pw.stage.price'), t('pw.stage.booked'), t('pw.stage.doing'), t('pw.stage.done')];
  return (
    <div className="mt-4" role="img" aria-label={fill(t('pw.track.label'), { stage: labels[at] })}>
      <div className="flex items-center">
        {STAGES.map((s, i) => (
          <div key={s} className={`flex items-center ${i < STAGES.length - 1 ? 'flex-1' : ''}`}>
            <span
              className={[
                'block shrink-0 rounded-full',
                i < at || (i === at && stage === 'done') ? 'h-3 w-3 bg-hasi-turquoise'
                  : i === at ? 'h-4 w-4 border-[3px] border-hasi-turquoise bg-white'
                  : 'h-3 w-3 bg-[#D7E2EA]',
              ].join(' ')}
            />
            {i < STAGES.length - 1 && <span className={`h-[3px] flex-1 ${i < at ? 'bg-hasi-turquoise' : 'bg-[#D7E2EA]'}`} />}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground" aria-hidden="true">
        {labels.map((l, i) => <span key={l} className={i === at ? 'font-bold text-hasi-navy' : ''}>{l}</span>)}
      </div>
    </div>
  );
}

// ─── Work card ───────────────────────────────────────────────────────────────

const TONE: Record<WorkItem['tone'], { cls: string; icon: LucideIcon | null }> = {
  action: { cls: 'text-hasi-navy font-semibold', icon: null },
  waiting: { cls: 'text-muted-foreground', icon: Clock },
  neutral: { cls: 'text-muted-foreground', icon: null },
  problem: { cls: 'text-red-700 font-semibold', icon: AlertTriangle },
  done: { cls: 'text-hasi-aqua-ink', icon: CheckCircle2 },
};

/**
 * One job. The whole card is one link (a big touch target), its main action reads as a button.
 * Closed items render quieter, without a track or button.
 */
export function WorkCard({ item, showTrack = true }: { item: WorkItem; showTrack?: boolean }) {
  const { date, awg, tf, t } = useFmt();
  const tone = TONE[item.tone];
  const ToneIcon = tone.icon;
  const statusVars = item.statusVars?.date ? { ...item.statusVars, date: date(item.statusVars.date) } : item.statusVars;
  const closed = item.stage === 'closed';
  const primary = item.needsMe;
  const title = item.title || item.reference || '—';

  return (
    <Link
      href={item.href}
      className={[
        'group block rounded-[22px_22px_22px_6px] bg-white p-4 sm:p-5 transition-[box-shadow,transform] duration-200',
        'shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.07)] hover:shadow-[0_1px_0_var(--hasi-line),0_10px_26px_rgba(6,43,79,0.12)]',
        'focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise active:scale-[0.99] motion-reduce:transform-none',
        closed ? 'opacity-75' : '',
      ].join(' ')}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SourceTag source={item.source} company={item.company} />
        {item.urgent && !closed && (
          <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700">{t('pw.urgent')}</span>
        )}
        {item.reference && <span className="ml-auto font-mono text-[11px] text-muted-foreground">{item.reference}</span>}
      </div>

      <h3 className="mt-2.5 font-display text-lg font-semibold leading-snug text-hasi-navy break-words">{title}</h3>

      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        {item.place && <span className="inline-flex items-center gap-1 min-w-0"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{item.place}</span></span>}
        {item.source === 'direct' && item.company && !item.place && <span className="inline-flex items-center gap-1"><Building2 className="h-3.5 w-3.5" aria-hidden="true" />{item.company}</span>}
        {item.when && item.stage !== 'new' && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />{date(item.when, true)}</span>}
        {item.amountAwg != null && <span className="font-semibold text-hasi-navy">{awg(item.amountAwg)}</span>}
      </div>

      {/* A plain stage name ("Booked", "Doing") would only repeat the track, so it is left out. */}
      {(!item.statusKey.startsWith('pw.stage.') || !showTrack) && (
        <p className={`mt-2 flex items-center gap-1.5 text-sm ${tone.cls}`}>
          {ToneIcon && <ToneIcon className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {tf(item.statusKey, statusVars)}
        </p>
      )}

      {showTrack && <JobTrack source={item.source} stage={item.stage} />}

      {!closed && (
        <span
          className={[
            'mt-4 flex h-12 items-center justify-center gap-1 rounded-[14px] px-4 font-display text-base font-semibold transition-[background-color,border-color,color]',
            primary ? 'bg-hasi-navy text-white group-hover:bg-hasi-deep-blue' : 'bg-hasi-sand text-hasi-navy group-hover:bg-[#EDE5D6]',
          ].join(' ')}
        >
          {t(item.actionKey)}
          {!primary && <ChevronRight className="h-4 w-4" aria-hidden="true" />}
        </span>
      )}
    </Link>
  );
}

export function WorkCardSkeleton() {
  return (
    <div className="rounded-[22px_22px_22px_6px] bg-white p-5 shadow-[0_1px_0_var(--hasi-line)]" aria-hidden="true">
      <div className="h-5 w-24 rounded-full bg-muted animate-pulse motion-reduce:animate-none" />
      <div className="mt-3 h-5 w-3/4 rounded bg-muted animate-pulse motion-reduce:animate-none" />
      <div className="mt-2 h-4 w-1/2 rounded bg-muted animate-pulse motion-reduce:animate-none" />
      <div className="mt-5 h-12 rounded-[14px] bg-muted animate-pulse motion-reduce:animate-none" />
    </div>
  );
}

// ─── Lists of links (Money, Me) ──────────────────────────────────────────────

export function LinkList({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-[22px_22px_22px_6px] bg-white shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.06)] divide-y divide-hasi-line">{children}</div>;
}

export function LinkRow({ href, icon: Icon, title, hint, value, onClick, external }: {
  href?: string; icon: LucideIcon; title: string; hint?: string; value?: ReactNode; onClick?: () => void; external?: boolean;
}) {
  const inner = (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-hasi-light-aqua text-hasi-aqua-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-hasi-navy">{title}</span>
        {hint && <span className="block text-sm text-muted-foreground">{hint}</span>}
      </span>
      {value != null && <span className="shrink-0 text-right font-display font-semibold text-hasi-navy">{value}</span>}
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
    </>
  );
  const cls = 'group flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left transition-[background-color,border-color,color] hover:bg-hasi-off-white focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-hasi-turquoise';
  if (href && external) return <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>;
  if (href) return <Link href={href} className={cls}>{inner}</Link>;
  return <button type="button" onClick={onClick} className={cls}>{inner}</button>;
}

/** A quiet message when a list is empty. */
export function CoastEmpty({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="rounded-[22px_22px_22px_6px] border border-dashed border-[#D9D1C2] bg-white/60 px-6 py-10 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-hasi-light-aqua text-hasi-aqua-ink"><Icon className="h-6 w-6" aria-hidden="true" /></span>
      <p className="mt-3 font-display text-lg font-semibold text-hasi-navy">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-sm text-[15px] text-muted-foreground">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
