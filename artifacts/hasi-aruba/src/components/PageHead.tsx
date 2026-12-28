import { useI18n } from '@/contexts/i18n-context';
import spanish from '@/lib/seo-es.json';

const SITE_NAME = 'Hasi Aruba';

interface PageHeadProps {
  /**
   * Page title. Appended with "| Hasi Aruba" unless the suffix is already present.
   */
  title: string;
  description?: string;
  /** Full canonical URL, e.g. "https://hasiaruba.com/about" */
  canonical?: string;
  /** When true, renders noindex, nofollow for private/app pages. */
  noIndex?: boolean;
  /** Optional Open Graph image URL. Omitted when not provided. */
  ogImage?: string;
  /** Open Graph type. Defaults to "website". */
  ogType?: string;
}

/**
 * PageHead — per-route SEO metadata component.
 *
 * Usage on public pages:
 *   <PageHead
 *     title="Find a Handyman in Aruba"
 *     description="Submit a request and receive responses from local professionals."
 *     canonical="https://hasiaruba.com/handyman-aruba"
 *   />
 *
 * Usage on private/portal pages:
 *   <PageHead noIndex title="Provider Dashboard" />
 */
export function PageHead({
  title,
  description,
  canonical,
  noIndex = false,
  ogImage,
  ogType = 'website',
}: PageHeadProps) {
  const { lang } = useI18n();
  const english = canonical;
  const key = english && new URL(english).pathname;
  const copy = key && Object.hasOwn(spanish, key) ? spanish[key as keyof typeof spanish] : undefined;
  const es = copy && english ? english + '?lang=es' : undefined;
  if (lang === 'es' && copy) {
    title = copy.title;
    description = copy.description;
    canonical = es;
  }
  const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  const robots = noIndex ? 'noindex, nofollow' : 'index, follow';

  return (
    <>
      <title>{fullTitle}</title>
      <meta name="robots" content={robots} />
      {description && <meta name="description" content={description} />}
      {canonical && <link rel="canonical" href={canonical} />}
      {es && <link rel="alternate" hrefLang="en" href={english} />}
      {es && <link rel="alternate" hrefLang="es" href={es} />}

      {/* Open Graph */}
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:type" content={ogType} />
      <meta property="og:locale" content={lang === 'es' && copy ? 'es_AW' : 'en_AW'} />
      <meta property="og:locale:alternate" content={lang === 'es' && copy ? 'en_AW' : 'es_AW'} />
      {description && <meta property="og:description" content={description} />}
      {canonical && <meta property="og:url" content={canonical} />}
      {ogImage && <meta property="og:image" content={ogImage} />}

      {/* Twitter / X */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      {canonical && <meta name="twitter:url" content={canonical} />}
      {description && <meta name="twitter:description" content={description} />}
      {ogImage && <meta name="twitter:image" content={ogImage} />}
    </>
  );
}
