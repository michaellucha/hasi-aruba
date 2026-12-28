import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { useGetRequestStatus } from '@workspace/api-client-react';
import { ArrowRight, CircleAlert, ClipboardList, Clock, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { es as esLocale } from 'date-fns/locale';
import { getSavedRequests, type SavedRequest } from '@/hooks/useRequestHistory';
import { BTN_PRIMARY, BTN_QUIET, CARD } from '@/components/customer/coast';
import { ICON_TILE, NARROW, OVERLAP, PageBand, PublicPage } from '@/components/island/page';

const NUMBER = 'font-display text-[21px] font-bold leading-[1.15] tracking-[-0.02em] text-hasi-navy';
const PILL = 'inline-flex min-h-8 items-center rounded-full px-3 text-[14px] font-semibold leading-tight';

// ── Single request card — fetches live status per token ──────────────────────
function RequestCard({ saved, lang, t }: { saved: SavedRequest; lang: string; t: (k: string) => string }) {
  const { data, isLoading, isError } = useGetRequestStatus(saved.statusToken);

  if (isLoading) {
    return (
      <li role="status" className={`${CARD} flex min-h-[92px] items-center gap-3 p-5 text-[15px] text-[#3E546A]`}>
        <Loader2 aria-hidden="true" className="h-5 w-5 flex-none animate-spin text-hasi-aqua-ink motion-reduce:animate-none" />
        <span>{saved.requestNumber} · {t('common.loading')}</span>
      </li>
    );
  }

  if (isError || !data) {
    return (
      <li className="flex flex-wrap items-center justify-between gap-3 rounded-[22px_22px_22px_6px] border-2 border-dashed border-[#C9D3DC] p-5">
        <div className="flex min-w-0 items-center gap-3">
          <CircleAlert aria-hidden="true" className="h-5 w-5 flex-none text-[#3E546A]" />
          <p className={NUMBER}>{saved.requestNumber}</p>
        </div>
        <span className={`${PILL} bg-hasi-sand text-[#3E546A] shadow-[inset_0_0_0_1px_var(--hasi-line)]`}>{t('myRequests.expired')}</span>
      </li>
    );
  }

  const statusLabel = lang === 'es' && data.statusLabelEs ? data.statusLabelEs : data.statusLabel;
  const sent = lang === 'es'
    ? format(new Date(saved.submittedAt), "d 'de' MMM 'de' yyyy", { locale: esLocale })
    : format(new Date(saved.submittedAt), 'MMM d, yyyy');

  return (
    <li className={`${CARD} flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-5 sm:p-6`}>
      <div className="min-w-0 flex-1 basis-[240px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className={NUMBER}>{saved.requestNumber}</p>
          <span className={`${PILL} bg-hasi-light-aqua text-hasi-aqua-ink`}>{statusLabel}</span>
        </div>
        {data.title && <p className="mt-1.5 truncate text-[16px] text-[#3E546A]">{data.title}</p>}
        <p className="mt-1.5 flex items-center gap-1.5 text-[14px] text-[#3E546A]">
          <Clock aria-hidden="true" className="h-4 w-4 flex-none" />
          {t('myRequests.submitted')} {sent}
        </p>
      </div>
      <Link href={`/status/${saved.statusToken}`} className={`${BTN_PRIMARY} sm:w-auto sm:min-w-[170px]`}>
        {t('myRequests.trackStatus')}
        <ArrowRight aria-hidden="true" className="h-5 w-5" />
      </Link>
    </li>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function MyRequestsPage() {
  const { t, lang } = useI18n();
  const [saved, setSaved] = useState<SavedRequest[]>([]);

  useEffect(() => {
    setSaved(getSavedRequests());
  }, []);

  return (
    <PublicPage>
      <PageHead noIndex title="My Requests | Hasi Aruba" />
      <PageBand slim lift title={t('myRequests.title')} lede={t('myRequests.subtitle')} />

      <div className={`${NARROW} ${OVERLAP} pb-14 md:pb-20`}>
        {saved.length === 0 ? (
          <div className={`${CARD} p-7 text-center sm:p-12`}>
            <span className={`${ICON_TILE} mx-auto h-16 w-16`}>
              <ClipboardList aria-hidden="true" className="h-8 w-8" />
            </span>
            <h2 className="mt-5 font-display text-[23px] font-bold leading-[1.15] tracking-[-0.025em] text-hasi-navy">{t('myRequests.empty')}</h2>
            <p className="mx-auto mt-2 max-w-[36ch] text-[16px] leading-[1.55] text-[#3E546A]">{t('myRequests.emptyHint')}</p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Link href="/request" className={`${BTN_PRIMARY} sm:w-auto sm:px-7`}>
                {t('cta.requestService')}
                <ArrowRight aria-hidden="true" className="h-5 w-5" />
              </Link>
              <Link href="/find-request" className={`${BTN_QUIET} min-h-[52px] px-5`}>{t('lostLink')}</Link>
            </div>
          </div>
        ) : (
          <>
            <ul className="m-0 grid list-none gap-3.5 p-0">
              {saved.map((req) => (
                <RequestCard key={req.requestNumber} saved={req} lang={lang} t={t} />
              ))}
            </ul>
            <p className="mt-5 text-center">
              <Link href="/find-request" className="text-link">{t('lostLink')}</Link>
            </p>
          </>
        )}
      </div>
    </PublicPage>
  );
}
