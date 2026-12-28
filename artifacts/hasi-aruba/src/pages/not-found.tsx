import { Link } from 'wouter';
import { ArrowRight, ClipboardList, Search, Wrench } from 'lucide-react';
import { PageHead } from '@/components/PageHead';
import { useI18n } from '@/contexts/i18n-context';
import { CARD } from '@/components/customer/coast';
import { H3, ICON_TILE, MID, PageBand, PublicPage, SECTION } from '@/components/island/page';

const COPY = {
  en: {
    eyebrow: 'Error 404',
    else: 'Or go straight to',
    links: [
      { href: '/request', title: 'Request a service', text: 'Describe the job and get prices from local professionals.' },
      { href: '/services', title: 'Services', text: 'See everything Hasi can help with.' },
      { href: '/my-requests', title: 'Track a request', text: 'Check on a request you already sent.' },
    ],
  },
  es: {
    eyebrow: 'Error 404',
    else: 'O ve directo a',
    links: [
      { href: '/request', title: 'Solicitar un servicio', text: 'Describe el trabajo y recibe precios de profesionales locales.' },
      { href: '/services', title: 'Servicios', text: 'Mira todo en lo que Hasi puede ayudarte.' },
      { href: '/my-requests', title: 'Seguir una solicitud', text: 'Revisa una solicitud que ya enviaste.' },
    ],
  },
} as const;

const ICONS = [Wrench, Search, ClipboardList];

export default function NotFound() {
  const { t, lang } = useI18n();
  const c = COPY[lang];

  return (
    <PublicPage>
      <PageHead noIndex title="Page Not Found | Hasi Aruba" />
      <PageBand eyebrow={c.eyebrow} title={t('notFound.title')} lede={t('notFound.description')}>
        <div className="actions">
          <Link className="btn btn-yellow" href="/">
            {t('notFound.backHome')}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
        </div>
      </PageBand>

      <section className={SECTION}>
        <div className={MID}>
          <h2 className={H3}>{c.else}</h2>
          <ul className="m-0 mt-5 grid list-none gap-4 p-0 md:grid-cols-3">
            {c.links.map((item, i) => {
              const Icon = ICONS[i];
              return (
                <li key={item.href} className="flex">
                  <Link href={item.href} className={`${CARD} group flex w-full items-start gap-4 p-5 transition-shadow duration-200 hover:shadow-[0_1px_0_var(--hasi-line),0_14px_30px_rgba(6,43,79,0.12)]`}>
                    <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
                    <span className="min-w-0">
                      <span className="block font-display text-[18px] font-[650] leading-tight tracking-[-0.02em] text-hasi-navy">{item.title}</span>
                      <span className="mt-1 block text-[15px] leading-[1.5] text-[#3E546A]">{item.text}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </PublicPage>
  );
}
