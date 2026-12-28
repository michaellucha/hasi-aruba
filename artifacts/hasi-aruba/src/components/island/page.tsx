import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Check, Plus } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { BTN_PRIMARY } from '@/components/customer/coast';
import { BandCoast } from './Coast';
import { homeCopy } from './home-copy';
import './island.css';

/**
 * The pieces every public page shares with the home page: the page shell, the navy band
 * with the wave edge and a corner of the coast, and the section, heading, step, question
 * and closing-band styles. Cards, fields and the two buttons come from
 * `components/customer/coast.tsx` (CARD, FIELD, LABEL, BODY, BTN_PRIMARY, BTN_QUIET);
 * `btn btn-yellow`, `btn btn-navy`, `btn btn-ghost`, `text-link` and `chips` come from
 * island.css. Each page keeps its own <PageHead>.
 */

// ── Layout ──────────────────────────────────────────────────────────────────
/** Full content width, the same 1248px column as the home page. */
export const WRAP = 'mx-auto w-full max-w-[1248px] px-5 min-[701px]:px-6';
/** A calmer column for pages that are mostly reading or one list. */
export const MID = 'mx-auto w-full max-w-[1040px] px-5 min-[701px]:px-6';
/** One column of text or a single form. */
export const NARROW = 'mx-auto w-full max-w-[780px] px-5 min-[701px]:px-6';
/** Vertical rhythm of a page section. */
export const SECTION = 'py-12 md:py-[72px]';
/** Put on the first block under a `lift` band: the cards rise into the navy. */
export const OVERLAP = 'relative z-[2] -mt-[84px] min-[701px]:-mt-[112px] min-[881px]:-mt-[124px]';

// ── Type ────────────────────────────────────────────────────────────────────
export const H2 = 'font-display text-[clamp(27px,3vw,42px)] font-bold leading-[1.08] tracking-[-0.032em] text-hasi-navy text-balance';
export const H3 = 'font-display text-[20px] font-[650] leading-[1.2] tracking-[-0.02em] text-hasi-navy';
/** The paragraph under a section heading. */
export const LEAD = 'text-[17px] leading-[1.55] text-[#3E546A] text-pretty';
/** Small label over a heading on a light background (the band has its own, `intro-label`). */
export const EYEBROW = 'flex items-center gap-2.5 text-[15px] font-[650] text-hasi-aqua-ink before:h-[3px] before:w-6 before:rounded-full before:bg-current';
/** The square a service or feature icon sits in. */
export const ICON_TILE = 'grid h-12 w-12 flex-none place-items-center rounded-[16px_16px_16px_5px] bg-hasi-light-aqua text-hasi-aqua-ink';
/** A soft panel on a white card (notes, grouped fields). */
export const PANEL = 'rounded-[16px_16px_16px_5px] bg-hasi-off-white p-4 sm:p-5';
/** A white pill that links to a related page. */
export const LINK_PILL = 'inline-flex min-h-11 items-center gap-2 rounded-[14px_14px_14px_5px] border border-hasi-line bg-white px-4 py-2 text-[15px] font-semibold text-hasi-navy transition-[background-color] duration-150 hover:bg-hasi-light-aqua';
/** Long legal or editorial text. */
export const PROSE = 'max-w-none text-[16px] leading-[1.65] text-[#3E546A] [&_h2]:mt-9 [&_h2]:mb-2 [&_h2]:font-display [&_h2]:text-[21px] [&_h2]:font-[650] [&_h2]:tracking-[-0.02em] [&_h2]:text-hasi-navy [&_h2:first-child]:mt-0 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_a]:font-semibold [&_a]:text-hasi-aqua-ink [&_a]:underline [&_a]:underline-offset-4 [&_strong]:text-hasi-navy';

// ── Shell ───────────────────────────────────────────────────────────────────
/** The public header and footer around a page, dressed the same way as the home page. */
export function PublicPage({ children, after }: { children: ReactNode; after?: ReactNode }) {
  const { lang } = useI18n();
  return (
    <div className="island-shell flex min-h-screen flex-col" lang={lang}>
      <Header />
      <main className="island-page flex-1">{children}</main>
      <Footer />
      {after}
    </div>
  );
}

/** The wave that ends a navy band. `to` is the colour of what comes next. */
export function Wave({ to = 'var(--sand)' }: { to?: string }) {
  return (
    <svg className="wave" aria-hidden="true" viewBox="0 0 1440 64" preserveAspectRatio="none">
      <path d="M0 33Q302 -7 681 27T1440 11V64H0Z" fill={to} />
    </svg>
  );
}

/** One or two words of the band title in yellow, underlined with the home page's brush stroke. */
export function Mark({ children }: { children: ReactNode }) {
  return (
    <span className="mark">
      {children}
      <svg aria-hidden="true" viewBox="0 0 310 24" preserveAspectRatio="none">
        <path d="M3 17Q134 -12 301 11Q313 15 297 16Q148 4 10 23Q-4 24 3 17Z" fill="#37d0c1" />
      </svg>
    </span>
  );
}

/**
 * The navy band at the top of a page.
 * - `slim`: a shorter band for forms and utility pages.
 * - `lift`: leaves room for the first card to rise into the band (pair with OVERLAP).
 * - `art`: the corner of the coast on wide screens (on by default).
 * - `to`: the colour of the section that follows (the wave takes it).
 */
export function PageBand({ eyebrow, title, lede, back, children, slim, lift, art = true, to }: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  back?: { href: string; label: string };
  children?: ReactNode;
  slim?: boolean;
  lift?: boolean;
  art?: boolean;
  to?: string;
}) {
  return (
    <section className={`band${slim ? ' band-slim' : ''}${lift ? ' band-lift' : ''}`}>
      <div className="wrap band-in">
        <div className="band-copy">
          {back && (
            <Link href={back.href} className="band-back">
              <span aria-hidden="true">←</span> {back.label}
            </Link>
          )}
          {eyebrow && <p className="intro-label">{eyebrow}</p>}
          <h1>{title}</h1>
          {lede && <p className="lede">{lede}</p>}
          {children}
        </div>
        {art && <BandCoast />}
      </div>
      <Wave to={to} />
    </section>
  );
}

/**
 * The named steps of a form, for the navy band. `at` is the current step (from 0); pass the
 * number of steps when all of them are finished, and the last one turns into the yellow tick.
 */
export function Stepper({ steps, at, label }: { steps: string[]; at: number; label: string }) {
  return (
    <ol
      aria-label={label}
      className="m-0 mt-6 grid max-w-[460px] list-none p-0"
      style={{ gridTemplateColumns: `repeat(${steps.length - 1}, minmax(0, 1fr)) auto` }}
    >
      {steps.map((name, i) => {
        const done = i < at;
        const now = i === at;
        const last = i === steps.length - 1;
        return (
          <li key={name} aria-current={now ? 'step' : undefined} className="min-w-0">
            <div className="flex items-center">
              <span
                aria-hidden="true"
                className={`grid h-8 w-8 flex-none place-items-center rounded-full font-display text-[15px] font-semibold ${
                  done && last ? 'bg-hasi-warm-yellow text-hasi-navy'
                    : done ? 'bg-hasi-turquoise text-hasi-navy'
                    : now ? 'bg-hasi-warm-yellow text-hasi-navy'
                    : 'border-2 border-white/30 text-white/75'
                }`}
              >
                {done ? <Check strokeWidth={3} className="h-4 w-4" /> : i + 1}
              </span>
              {!last && <i aria-hidden="true" className={`mx-2 h-[3px] flex-1 rounded-full ${done ? 'bg-hasi-turquoise' : 'bg-white/20'}`} />}
            </div>
            <p className={`mt-2 pr-2 text-[14px] font-semibold leading-tight sm:text-[15px] ${now || (done && last) ? 'text-white' : done ? 'text-[#9FD8D8]' : 'text-white/75'}`}>
              {name}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

// ── Sections ────────────────────────────────────────────────────────────────
/** Eyebrow, heading and an optional line under it, with an optional link on the right. */
export function SectionHead({ eyebrow, title, lede, action, className = '' }: {
  eyebrow?: ReactNode; title: ReactNode; lede?: ReactNode; action?: ReactNode; className?: string;
}) {
  return (
    <div className={`mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 md:mb-10 ${className}`}>
      <div className="min-w-0 max-w-[46rem]">
        {eyebrow && <p className={`${EYEBROW} mb-3`}>{eyebrow}</p>}
        <h2 className={H2}>{title}</h2>
        {lede && <p className={`${LEAD} mt-3`}>{lede}</p>}
      </div>
      {action}
    </div>
  );
}

/** Where a row of steps turns from a column into a row: three fit a tablet, four need a laptop. */
const STEP_ROW = {
  md: {
    list: 'md:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]',
    item: 'md:pb-0 md:pl-0 md:pr-8',
    line: 'md:bottom-auto md:left-11 md:right-0 md:top-[21px] md:h-[3px] md:w-auto',
    dot: 'md:static md:h-11 md:w-11 md:text-[22px]',
    title: 'md:pt-0 md:mt-[22px] md:text-[23px]',
    text: 'md:mt-2.5 md:max-w-[34ch] md:text-[17px]',
  },
  lg: {
    list: 'lg:[grid-template-columns:repeat(var(--n),minmax(0,1fr))]',
    item: 'lg:pb-0 lg:pl-0 lg:pr-8',
    line: 'lg:bottom-auto lg:left-11 lg:right-0 lg:top-[21px] lg:h-[3px] lg:w-auto',
    dot: 'lg:static lg:h-11 lg:w-11 lg:text-[22px]',
    title: 'lg:pt-0 lg:mt-[22px] lg:text-[23px]',
    text: 'lg:mt-2.5 lg:max-w-[34ch] lg:text-[17px]',
  },
} as const;

/**
 * Numbered steps joined by the turquoise line, as on the home page; the last one is the
 * yellow tick. Across on wide screens (`row`, up to four) or always down the page (`column`).
 */
export function Steps({ items, layout = 'row', check = true }: {
  items: { title: ReactNode; text: ReactNode }[]; layout?: 'row' | 'column'; check?: boolean;
}) {
  const row = layout === 'row' ? STEP_ROW[items.length > 3 ? 'lg' : 'md'] : null;
  return (
    <ol className={`m-0 grid list-none p-0 ${row?.list ?? ''}`} style={{ '--n': items.length } as CSSProperties}>
      {items.map((step, i) => {
        const last = i === items.length - 1;
        const tick = last && check;
        return (
          <li key={i} className={`relative pl-[53px] ${last ? '' : 'pb-7'} ${row?.item ?? ''}`}>
            {!last && (
              <i aria-hidden="true" className={`absolute bottom-0 left-4 top-[34px] w-[3px] bg-hasi-turquoise ${row?.line ?? ''}`} />
            )}
            <span
              aria-hidden="true"
              className={`absolute left-0 top-0 grid h-[35px] w-[35px] place-items-center rounded-full font-display text-[17px] font-semibold ${row?.dot ?? ''} ${tick ? 'bg-hasi-warm-yellow text-hasi-navy' : 'bg-[#066b70] text-hasi-off-white'}`}
            >
              {tick ? <Check strokeWidth={3} className="h-5 w-5" /> : i + 1}
            </span>
            <h3 className={`${H3} pt-1 ${row?.title ?? ''}`}>{step.title}</h3>
            <p className={`mt-1.5 text-[15px] leading-[1.54] text-[#3E546A] ${row ? row.text : 'max-w-[62ch] sm:text-[16px]'}`}>{step.text}</p>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Questions that open in place. Every answer stays in the page for search engines.
 * An item's `id` gives it the test ids `faq-item-<id>` and `button-faq-<id>`.
 */
export function Faq({ items }: { items: { q: string; a: ReactNode; id?: string }[] }) {
  return (
    <div className="border-t border-[#d5d2c5]">
      {items.map((item) => (
        <details key={item.q} className="group border-b border-[#d5d2c5]" data-testid={item.id && `faq-item-${item.id}`}>
          <summary
            className="flex min-h-[64px] cursor-pointer list-none items-center justify-between gap-4 py-3 font-display text-[18px] font-semibold leading-snug text-hasi-navy"
            data-testid={item.id && `button-faq-${item.id}`}
          >
            <span>{item.q}</span>
            <Plus aria-hidden="true" className="h-5 w-5 flex-none text-hasi-aqua-ink transition-transform duration-150 group-open:rotate-45" />
          </summary>
          <div className="max-w-[68ch] pb-6 pr-9 text-[16px] leading-[1.6] text-[#3E546A]">{item.a}</div>
        </details>
      ))}
    </div>
  );
}

/** A list of short points with the aqua tick. `onNavy` for a navy card. */
export function CheckList({ items, onNavy, className = '' }: { items: ReactNode[]; onNavy?: boolean; className?: string }) {
  return (
    <ul className={`m-0 grid list-none gap-3 p-0 ${className}`}>
      {items.map((item, i) => (
        <li key={i} className={`flex items-start gap-3 text-[16px] leading-[1.5] ${onNavy ? 'text-[#d6e8f4]' : 'text-[#3E546A]'}`}>
          <span aria-hidden="true" className={`mt-0.5 grid h-[22px] w-[22px] flex-none place-items-center rounded-full ${onNavy ? 'bg-white/15 text-[#78eee0]' : 'bg-hasi-light-aqua text-hasi-aqua-ink'}`}>
            <Check strokeWidth={3} className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Quiet pills for places or tags on a light background. */
export function Pills({ items, className = '' }: { items: ReactNode[]; className?: string }) {
  return (
    <ul className={`m-0 flex list-none flex-wrap gap-2 p-0 ${className}`}>
      {items.map((item, i) => (
        <li key={i} className="inline-flex min-h-9 items-center rounded-[12px_12px_12px_4px] border border-hasi-line bg-white px-3.5 text-[15px] font-medium text-hasi-navy">
          {item}
        </li>
      ))}
    </ul>
  );
}

/** The yellow band that closes a page with one question and one button, as on the home page. */
export function CloseBand({ title, note, cta, href = '/request', testId }: {
  title: ReactNode; note?: ReactNode; cta: ReactNode; href?: string; testId?: string;
}) {
  return (
    <section className="close">
      <div className="wrap">
        <div className="min-w-0">
          <h2 className={H2}>{title}</h2>
          {note && <p className="mt-2 max-w-[44rem] text-[17px] leading-[1.5] text-hasi-navy/85">{note}</p>}
        </div>
        <Link className={`${BTN_PRIMARY} flex-none`} href={href} data-testid={testId}>
          {cta}
          <ArrowRight aria-hidden="true" className="h-5 w-5" />
        </Link>
      </div>
    </section>
  );
}

/** The closing band most pages end on: the home page's own question and button, into the request form. */
export function RequestClose({ note }: { note?: ReactNode }) {
  const { lang } = useI18n();
  return <CloseBand title={homeCopy[lang].question} note={note} cta={homeCopy[lang].prices} />;
}
