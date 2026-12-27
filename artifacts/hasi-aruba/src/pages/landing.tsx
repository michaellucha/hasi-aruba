import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories, useGetRecentReviews } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { AppInstallBar } from '@/components/app-install-bar';
import { BTN_PRIMARY } from '@/components/customer/coast';
import { categoryDescription } from '@/lib/service-categories';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ShieldCheck,
  Star,
  Wrench,
  Droplet,
  Zap,
  Snowflake,
  Refrigerator,
  TreePalm,
  Sparkles,
  Bug,
  House,
  type LucideIcon,
} from 'lucide-react';
import { IslandHero } from '@/components/island/IslandHero';
import { homeCopy, type HomeCopy } from '@/components/island/home-copy';
import '@/components/island/island.css';

const ORG_SCHEMA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://hasiaruba.com/#organization',
      name: 'Hasi Aruba',
      url: 'https://hasiaruba.com/',
      description:
        'Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba.',
      areaServed: { '@type': 'Place', name: 'Aruba' },
      contactPoint: {
        '@type': 'ContactPoint',
        contactType: 'customer support',
        url: 'https://hasiaruba.com/contact',
      },
    },
    {
      '@type': 'WebSite',
      '@id': 'https://hasiaruba.com/#website',
      name: 'Hasi Aruba',
      url: 'https://hasiaruba.com/',
      inLanguage: ['en-AW', 'es-AW'],
      publisher: { '@id': 'https://hasiaruba.com/#organization' },
    },
  ],
};

const guides = [
  '/maintenance-aruba',
  '/handyman-aruba',
  '/ac-repair-aruba',
  '/services/plumbing',
  '/electrical-services-aruba',
  '/property-maintenance-aruba',
  '/vacation-rental-maintenance-aruba',
  '/hasi-direct',
];

// Short grid labels. The API still controls which categories are available and in what order.
const tiles: Record<string, { en: string; es: string; Icon: LucideIcon }> = {
  'cat-000': { en: 'Handyman', es: 'Reparaciones', Icon: Wrench },
  'cat-001': { en: 'Plumbing', es: 'Plomería', Icon: Droplet },
  'cat-002': { en: 'Electrical', es: 'Electricidad', Icon: Zap },
  'cat-003': { en: 'AC service', es: 'Aire acondicionado', Icon: Snowflake },
  'cat-012': { en: 'Appliances', es: 'Aparatos', Icon: Refrigerator },
  'cat-009': { en: 'Pool & garden', es: 'Piscina y jardín', Icon: TreePalm },
  'cat-010': { en: 'Cleaning', es: 'Limpieza', Icon: Sparkles },
  'cat-016': { en: 'Pest control', es: 'Control de plagas', Icon: Bug },
  'cat-015': { en: 'Roofing', es: 'Techos', Icon: House },
};

function Services() {
  const { lang } = useI18n();
  const copy = homeCopy[lang];
  const { data, isLoading, isError, refetch } = useListCategories();
  return (
    <section id="services">
      <div className="wrap">
        <div className="section-head">
          <h2>{copy.services}</h2>
          <Link className="text-link" href="/services">
            {copy.all}
            <ArrowUpRight />
          </Link>
        </div>
        {isLoading ? (
          <p role="status">{copy.loading}</p>
        ) : data?.length ? (
          <div className="services">
            {data.map((category) => {
              const tile = tiles[category.id];
              const Icon = tile?.Icon ?? Wrench;
              return (
                <Link
                  key={category.id}
                  href={'/request?category=' + encodeURIComponent(category.id)}
                  title={categoryDescription(category.id, lang)}
                >
                  <span>
                    <Icon />
                  </span>
                  {tile?.[lang] ?? ((lang === 'es' && category.nameEs) || category.name)}
                  <ArrowUpRight />
                </Link>
              );
            })}
          </div>
        ) : (
          <div>
            {copy.unavailable}{' '}
            <Link className="text-link" href="/request">
              {copy.request}
            </Link>{' '}
            {isError && (
              <button className="text-link" onClick={() => void refetch()}>
                {copy.retry}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Reviews() {
  const { lang, t } = useI18n();
  const { data } = useGetRecentReviews();
  if (!data?.reviews?.length) return null;
  return (
    <section className="reviews wrap">
      <h2>{homeCopy[lang].reviews}</h2>
      {data.reviews.map((review) => (
        <figure key={review.id}>
          <div>
            <Star fill="currentColor" />
            {review.overallRating}/5
            {review.providerSlug ? (
              <Link className="text-link" href={'/providers/' + review.providerSlug}>
                {review.providerName}
              </Link>
            ) : (
              review.providerName
            )}
          </div>
          {review.reviewText && <blockquote>{review.reviewText}</blockquote>}
          <figcaption>
            {review.reviewType === 'admin_direct'
              ? t('providerProfile.verifiedManagedAssignment')
              : review.reviewerFirstName}{' '}
            {review.createdAt &&
              new Date(review.createdAt).toLocaleDateString(lang, { month: 'short', year: 'numeric' })}
          </figcaption>
        </figure>
      ))}
    </section>
  );
}

function HowItWorks({ copy }: { copy: HomeCopy }) {
  return (
    <section id="steps">
      <div className="wrap">
        <div className="section-head">
          <h2>{copy.process}</h2>
          <Link className="text-link" href="/my-requests">
            {copy.track}
            <ArrowRight />
          </Link>
        </div>
        <ol>
          {copy.steps.map(([name, text], i) => (
            <li key={name}>
              <span aria-hidden="true">{i === 3 ? <Check /> : i + 1}</span>
              <h3>{name}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
        <aside>
          <ShieldCheck />
          <p>
            <strong>{copy.trust}</strong> {copy.trustBody}
          </p>
          <Link className="text-link" href="/providers">
            {copy.providers}
            <ArrowRight />
          </Link>
        </aside>
      </div>
    </section>
  );
}

export default function LandingPage() {
  const { lang } = useI18n();
  const copy = homeCopy[lang];
  return (
    <div className="island-shell" lang={lang}>
      <PageHead
        title="Hasi Aruba | Maintenance Professionals in Aruba"
        description="Submit a maintenance request and receive options from local professionals for handyman work, AC service, plumbing, electrical work, property maintenance, and more."
        canonical="https://hasiaruba.com/"
      />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ORG_SCHEMA) }} />

      <Header />
      <main className="island-home">
        <IslandHero copy={copy} />
        <Services />
        <HowItWorks copy={copy} />
        <Reviews />
        <section className="audience">
          <div className="wrap">
            <div className="pair">
              <article>
                <h2>{copy.home}</h2>
                <p>{copy.homeText}</p>
                <Link className="text-link" href="/request">
                  {copy.request}
                  <ArrowRight />
                </Link>
                <img className="town" alt="" width="550" height="190" loading="lazy" src="/island/home.svg" />
              </article>
              <article>
                <h2>{copy.company}</h2>
                <p>{copy.companyText}</p>
                <Link className="text-link" href="/hasi-direct">
                  {copy.direct}
                  <ArrowRight />
                </Link>
                <img
                  className="town"
                  alt=""
                  width="550"
                  height="190"
                  loading="lazy"
                  src="/island/direct.svg"
                />
              </article>
            </div>
          </div>
        </section>
        <section className="close">
          <div className="wrap">
            <h2>{copy.question}</h2>
            <Link className={BTN_PRIMARY} href="/request">
              {copy.prices}
              <ArrowRight />
            </Link>
          </div>
        </section>
        <div className="wrap resources">
          <div className="join">
            <h3>{copy.join}</h3>
            <Link className="text-link" href="/apply">
              {copy.apply}
              <ArrowRight />
            </Link>
          </div>
          <nav aria-label={copy.resources}>
            {guides.map((href, i) => (
              <Link key={href} href={href}>
                {copy.guides[i]}
              </Link>
            ))}
          </nav>
          <a href="https://www.openstreetmap.org/copyright">{copy.credit} · ODbL</a>
        </div>
      </main>
      <Footer />
      <AppInstallBar />
    </div>
  );
}
