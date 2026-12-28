import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import '@/components/island/island.css';

/**
 * Coastline pieces shared by the customer pages (the status link and the account area):
 * the sand page with the public header and footer, the navy band with the wave edge,
 * the white card with one "island" corner, and the two button styles.
 */

export const CARD = 'rounded-[22px_22px_22px_6px] bg-white shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.07)]';
export const BTN_PRIMARY = 'inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-hasi-navy px-5 font-display text-base font-semibold text-white transition-[background-color] duration-150 hover:bg-hasi-deep-blue focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise disabled:opacity-60';
export const BTN_QUIET = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] bg-hasi-sand px-4 text-[15px] font-semibold text-hasi-navy transition-[background-color] duration-150 hover:bg-[#EDE5D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise disabled:opacity-60';
// ── Form controls ───────────────────────────────────────────────────────────
// Everything you type in or pick has the same slate edge, so each box shows at a glance:
// 3.9:1 on the white card, 3.4:1 on a sand panel. Hover darkens the edge, focus turns it
// aqua with a ring, a mistake turns it red and a locked field goes sand.
/** The edge of a control: a field, a dropdown, a tile you pick. */
export const EDGE = 'border-[1.5px] border-[#6F8296]';
/** Text field on a white card. */
export const FIELD = `block h-12 w-full rounded-[12px] ${EDGE} bg-white px-3.5 text-base text-hasi-navy placeholder:text-[#62758A] transition-[border-color,background-color] duration-150 hover:border-hasi-navy focus-visible:border-hasi-aqua-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-aqua-ink aria-[invalid=true]:border-[#B42318] aria-[invalid=true]:bg-[#FFF7F6] disabled:cursor-not-allowed disabled:border-[#B5C0CA] disabled:bg-hasi-sand disabled:text-[#5C7084]`;
/** The phone field (country picker + number) in the same clothes as FIELD. */
export const PHONE = `h-12 rounded-[12px] ${EDGE} bg-white text-base text-hasi-navy shadow-none transition-[border-color] duration-150 hover:border-hasi-navy focus-within:border-hasi-aqua-ink focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-hasi-aqua-ink focus-within:ring-0 [&>button]:rounded-l-[10px] [&>button]:border-r-[1.5px] [&>button]:border-[#6F8296] [&>button]:bg-hasi-sand [&>button]:px-3 [&_input]:placeholder:text-[#62758A]`;
/** A block inside a form card that belongs to the answer above it: sand, so its white fields stand out. */
export const SUBFORM = 'rounded-[16px_16px_16px_5px] border border-[#DDD3C0] bg-hasi-sand p-4 sm:p-5';
export const LABEL = 'block text-sm font-semibold text-hasi-navy';
export const BODY = 'text-[15px] text-[#3E546A]';

export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

// ── Status → the four steps a customer cares about ──────────────────────────
// 0 Sent · 1 Prices · 2 Work · 3 Done. `done` = that step is finished too.
export const STEP_OF: Record<string, { at: number; done?: boolean }> = {
  received: { at: 1 }, request_received: { at: 1 }, under_review: { at: 1 }, providers_contacted: { at: 1 },
  responses_received: { at: 1 }, looking_for_more_providers: { at: 1 }, options_available: { at: 1 },
  provider_selected: { at: 2 }, inspection_scheduled: { at: 2 }, inspection_completed: { at: 2 }, work_in_progress: { at: 2 },
  completion_pending: { at: 3 }, completion_awaiting_confirmation: { at: 3 },
  completed: { at: 3, done: true },
};
export const STEP_KEYS = ['cs.track.sent', 'cs.track.prices', 'cs.track.work', 'cs.track.done'];

/**
 * Sand page with the public header and footer.
 * `signedOut` (sign in, register) gives the header and footer the public pages' look and
 * 44px tap targets; `contents` keeps the wrapper out of the layout. Signed-in pages leave it off.
 */
export function CustomerShell({ title, signedOut, children }: { title: string; signedOut?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-hasi-sand">
      <PageHead noIndex title={title} />
      {signedOut ? <div className="island-shell contents"><Header /></div> : <Header />}
      {children}
      {signedOut ? <div className="island-shell contents"><Footer /></div> : <Footer />}
    </div>
  );
}

/** The navy band with the wave edge. The cards below overlap it (`-mt-8`). */
export function CustomerBand({ eyebrow, title, back, children }: {
  eyebrow?: ReactNode; title: ReactNode; back?: { href: string; label: string }; children?: ReactNode;
}) {
  return (
    <section className="relative bg-hasi-navy pb-16 pt-8 text-white sm:pt-10">
      <div className="mx-auto max-w-2xl px-5 sm:px-6">
        {back && (
          <Link href={back.href} className="-ml-1 mb-2 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-[15px] font-medium text-[#9FD8D8] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-warm-yellow">
            <span aria-hidden="true">←</span> {back.label}
          </Link>
        )}
        {eyebrow && <p className="text-[15px] font-medium text-[#9FD8D8] break-words">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-[28px] font-bold leading-[1.15] text-balance break-words sm:text-4xl">{title}</h1>
        {children}
      </div>
      <svg aria-hidden="true" className="absolute inset-x-0 -bottom-px h-8 w-full text-hasi-sand" viewBox="0 0 360 34" preserveAspectRatio="none">
        <path d="M0 34 L0 18 C60 2 120 2 180 14 C240 26 300 28 360 10 L360 34 Z" fill="currentColor" />
      </svg>
    </section>
  );
}

/** A pill link on the band (Messages, Profile). */
export function BandLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="relative inline-flex min-h-11 items-center gap-2 rounded-full bg-white/12 px-4 text-[15px] font-semibold text-white transition-[background-color] duration-150 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-warm-yellow">
      {children}
    </Link>
  );
}

/** The four steps as a short line on a white card: finished and current steps turquoise. */
export function MiniTrack({ at, done, label }: { at: number; done: boolean; label: string }) {
  return (
    <div>
      <div className="flex gap-1" aria-hidden="true">
        {STEP_KEYS.map((k, i) => (
          <span key={k} className={`h-1.5 flex-1 rounded-full ${i <= at || done ? 'bg-hasi-turquoise' : 'bg-[#E3E9EE]'}`} />
        ))}
      </div>
      <p className="mt-1.5 text-sm text-[#3E546A]">{label}</p>
    </div>
  );
}

/** Google's mark, for "Continue with Google". */
export function GoogleMark() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}
