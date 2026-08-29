// PageHead uses React 19's native document metadata hoisting.
// <title>, <meta>, and <link> elements placed anywhere in the component tree are
// automatically moved to <document.head> by React 19 and deduplicated by attribute
// (name, property, rel) — no library required, no duplicate tags.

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
  const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  const robots = noIndex ? 'noindex, nofollow' : 'index, follow';

  return (
    <>
      <title>{fullTitle}</title>
      <meta name="robots" content={robots} />
      {description && <meta name="description" content={description} />}
      {canonical && <link rel="canonical" href={canonical} />}

      {/* Open Graph */}
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:type" content={ogType} />
      <meta property="og:locale" content="en_AW" />
      <meta property="og:locale:alternate" content="es_AW" />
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
