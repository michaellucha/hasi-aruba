import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { CARD } from '@/components/customer/coast';
import {
  PublicPage, PageBand, RequestClose, SectionHead, WRAP, SECTION, H2, H3, LEAD, ICON_TILE,
} from '@/components/island/page';
import { ArrowRight, BadgeCheck, MapPin, Languages, Star } from 'lucide-react';

export default function AboutPage() {
  const { t } = useI18n();

  const values = [
    { icon: BadgeCheck, title: t('about.value1.title'), text: t('about.value1.text') },
    { icon: MapPin, title: t('about.value2.title'), text: t('about.value2.text') },
    { icon: Languages, title: t('about.value3.title'), text: t('about.value3.text') },
    { icon: Star, title: t('about.value4.title'), text: t('about.value4.text') },
  ];

  return (
    <PublicPage>
      <PageHead
        title="About Hasi Aruba | Maintenance Professionals in Aruba"
        description="Learn about Hasi Aruba — the platform connecting customers and property companies with local maintenance professionals in Aruba."
        canonical="https://hasiaruba.com/about"
      />
      <PageBand eyebrow={t('nav.about')} title={t('about.title')} lede={t('about.subtitle')}>
        <div className="actions">
          <Link className="btn btn-yellow" href="/request">
            {t('cta.requestService')}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
          <Link className="btn btn-ghost" href="/how-it-works">{t('nav.howItWorks')}</Link>
        </div>
      </PageBand>

      {/* Mission and story */}
      <section className={SECTION}>
        <div className={`${WRAP} grid items-start gap-8 md:grid-cols-[5fr_7fr] md:gap-12`}>
          {/* The mission is one sentence: set it as a statement, not as a half-empty card. */}
          <div className="md:pt-9">
            <h2 className={H2}>{t('about.mission.title')}</h2>
            <p className="mt-4 font-display text-[21px] font-[650] leading-[1.32] tracking-[-0.02em] text-hasi-navy text-pretty sm:text-[24px]">
              {t('about.mission.text')}
            </p>
          </div>
          <div className={`${CARD} p-6 sm:p-9`}>
            <h2 className={H2}>{t('about.story.title')}</h2>
            <p className={`${LEAD} mt-4`}>{t('about.story.text1')}</p>
            <p className={`${LEAD} mt-3`}>{t('about.story.text2')}</p>
          </div>
        </div>
      </section>

      {/* Values */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={WRAP}>
          <SectionHead title={t('about.values.title')} />
          <ul className="m-0 grid list-none gap-x-10 gap-y-8 p-0 sm:grid-cols-2 lg:grid-cols-4">
            {values.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
                <h3 className={`${H3} mt-4`}>{title}</h3>
                <p className="mt-1.5 text-[16px] leading-[1.55] text-[#3E546A]">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <RequestClose />
    </PublicPage>
  );
}
