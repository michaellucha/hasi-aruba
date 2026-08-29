import fs from 'fs/promises';
import path from 'path';
import { ROUTES } from './prerender.mjs';
import { CRAWLER_CONTENT } from './crawler-content.mjs';

const ARTIFACT_DIR = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ARTIFACT_DIR, 'dist', 'public');
const SITE = 'https://hasiaruba.com';

const SOURCE_BY_PATH = {
  '/': 'src/pages/landing.tsx',
  '/how-it-works': 'src/pages/how-it-works.tsx',
  '/services': 'src/pages/services.tsx',
  '/providers': 'src/pages/providers.tsx',
  '/about': 'src/pages/about.tsx',
  '/contact': 'src/pages/contact.tsx',
  '/apply': 'src/pages/apply.tsx',
  '/terms': 'src/pages/terms.tsx',
  '/privacy': 'src/pages/privacy.tsx',
  '/maintenance-aruba': 'src/pages/seo/maintenance-aruba.tsx',
  '/handyman-aruba': 'src/pages/seo/handyman-aruba.tsx',
  '/ac-repair-aruba': 'src/pages/seo/ac-repair-aruba.tsx',
  '/services/plumbing': 'src/pages/services/plumbing.tsx',
  '/plumbing-aruba': 'src/pages/services/plumbing.tsx',
  '/electrical-services-aruba': 'src/pages/seo/electrical-services-aruba.tsx',
  '/property-maintenance-aruba': 'src/pages/seo/property-maintenance-aruba.tsx',
  '/vacation-rental-maintenance-aruba': 'src/pages/seo/vacation-rental-maintenance-aruba.tsx',
  '/hasi-direct': 'src/pages/seo/hasi-direct-public.tsx',
  '/for-providers': 'src/pages/seo/for-providers.tsx',
};

const PRIVATE_PREFIXES = [
  '/admin',
  '/api',
  '/account',
  '/org',
  '/provider/',
  '/request',
  '/my-requests',
  '/find-request',
  '/status',
  '/comparison',
  '/confirm',
  '/anti-bypass',
  '/review',
  '/proof',
  '/design-system',
];

const SENSITIVE_DYNAMIC_ROUTES = {
  '/proof/:token': {
    sourcePath: 'src/pages/proof.tsx',
    routeComponent: 'ProofPage',
    contentComponent: 'ProofPageContent',
    headMarkup: '<ProofNoIndexHead />',
  },
  '/proof/invoice/:token': {
    sourcePath: 'src/pages/proof.tsx',
    routeComponent: 'InvoiceProofPage',
    contentComponent: 'InvoiceProofPageContent',
    headMarkup: '<ProofNoIndexHead invoice />',
  },
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function count(html, needle) {
  return html.split(needle).length - 1;
}

function routeOutputPath(routePath) {
  return routePath === '/'
    ? path.join(OUT_DIR, 'index.html')
    : path.join(OUT_DIR, routePath.slice(1), 'index.html');
}

function sitemapPath(url) {
  const parsed = new URL(url);
  return parsed.pathname;
}

async function validateRoute(route, appSource) {
  const sourcePath = SOURCE_BY_PATH[route.path];
  assert(sourcePath, `No source page registered for ${route.path}`);
  assert(CRAWLER_CONTENT[route.path], `No crawler body registered for ${route.path}`);
  assert(
    appSource.includes(`<Route path="${route.path}"`),
    `Router does not expose prerender route ${route.path}`,
  );

  const pageSource = await fs.readFile(path.join(ARTIFACT_DIR, sourcePath), 'utf8');
  assert(pageSource.includes(route.title), `${sourcePath} title differs from prerender metadata`);
  assert(pageSource.includes(route.description), `${sourcePath} description differs from prerender metadata`);
  assert(pageSource.includes(route.canonical), `${sourcePath} canonical differs from prerender metadata`);
  if (route.robots.startsWith('noindex')) {
    assert(pageSource.includes('noIndex'), `${sourcePath} must mark ${route.path} noindex`);
  }

  const html = await fs.readFile(routeOutputPath(route.path), 'utf8');
  const requiredUniqueTags = [
    '<title>',
    '<meta name="robots"',
    '<meta name="description"',
    '<link rel="canonical"',
    '<meta property="og:site_name"',
    '<meta property="og:title"',
    '<meta property="og:type"',
    '<meta property="og:locale"',
    '<meta property="og:locale:alternate"',
    '<meta property="og:description"',
    '<meta property="og:url"',
    '<meta name="twitter:card"',
    '<meta name="twitter:title"',
    '<meta name="twitter:url"',
    '<meta name="twitter:description"',
  ];
  for (const tag of requiredUniqueTags) {
    assert(count(html, tag) === 1, `${route.path} must contain exactly one ${tag}`);
  }

  assert(html.includes(`<title>${route.title}</title>`), `${route.path} has the wrong title`);
  assert(html.includes(`content="${route.robots}"`), `${route.path} has the wrong robots directive`);
  assert(html.includes(`href="${route.canonical}"`), `${route.path} has the wrong canonical`);
  assert(html.includes(`content="${route.canonical}"`), `${route.path} has the wrong social URL`);
  assert(html.includes('data-prerendered-content="true"'), `${route.path} has no prerendered body`);
  assert(html.includes('<main>') && html.includes('<h1>'), `${route.path} has no semantic main heading`);
  assert(
    html.includes(`<h1>${CRAWLER_CONTENT[route.path].h1}</h1>`),
    `${route.path} crawler heading differs from its content registry`,
  );

  const jsonLdScripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (route.schema) {
    assert(jsonLdScripts.length === 1, `${route.path} must contain one JSON-LD block`);
  }
  for (const [, json] of jsonLdScripts) {
    JSON.parse(json);
  }
}

async function validateSitemap() {
  const sitemap = await fs.readFile(path.join(ARTIFACT_DIR, 'public', 'sitemap.xml'), 'utf8');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const paths = urls.map(sitemapPath);
  const expected = ROUTES
    .filter((route) => route.robots === 'index, follow')
    .map((route) => new URL(route.canonical).pathname);

  assert(new Set(urls).size === urls.length, 'Sitemap contains duplicate URLs');
  assert(new Set(paths).size === paths.length, 'Sitemap contains duplicate canonical paths');
  assert(
    JSON.stringify([...paths].sort()) === JSON.stringify([...expected].sort()),
    `Sitemap and indexable prerender routes differ.\nExpected: ${expected.join(', ')}\nActual: ${paths.join(', ')}`,
  );
  for (const url of urls) {
    assert(url.startsWith(`${SITE}/`), `Sitemap URL is outside the canonical origin: ${url}`);
    const pathname = sitemapPath(url);
    assert(
      !PRIVATE_PREFIXES.some((prefix) => pathname.startsWith(prefix)),
      `Private or transactional path appears in sitemap: ${pathname}`,
    );
  }
}

async function validateRobots() {
  const robots = await fs.readFile(path.join(ARTIFACT_DIR, 'public', 'robots.txt'), 'utf8');
  const groups = robots.split(/(?=User-agent: )/).filter((group) => group.startsWith('User-agent:'));
  const agents = groups.map((group) => group.match(/^User-agent: (.+)$/m)?.[1]);
  assert(agents.includes('OAI-SearchBot'), 'robots.txt must explicitly allow OAI-SearchBot');
  assert(agents.includes('Googlebot') && agents.includes('Bingbot') && agents.includes('*'), 'robots.txt is missing a required crawler group');

  for (const group of groups) {
    const agent = group.match(/^User-agent: (.+)$/m)?.[1] ?? 'unknown';
    assert(group.includes('Allow: /'), `${agent} must be allowed to crawl public pages`);
    for (const prefix of PRIVATE_PREFIXES) {
      assert(group.includes(`Disallow: ${prefix}`), `${agent} does not block ${prefix}`);
    }
  }
  assert(robots.includes(`Sitemap: ${SITE}/sitemap.xml`), 'robots.txt has the wrong sitemap URL');
}

async function validateSensitiveRoutes(appSource) {
  for (const [routePath, contract] of Object.entries(SENSITIVE_DYNAMIC_ROUTES)) {
    assert(
      appSource.includes(`<Route path="${routePath}" component={${contract.routeComponent}} />`),
      `Sensitive route ${routePath} must use ${contract.routeComponent}`,
    );
    const pageSource = await fs.readFile(path.join(ARTIFACT_DIR, contract.sourcePath), 'utf8');
    assert(
      pageSource.includes('<PageHead') && pageSource.includes('noIndex'),
      `${contract.sourcePath} must define noindex page metadata for ${routePath}`,
    );

    const wrapperStart = contract.routeComponent === 'ProofPage'
      ? `export default function ${contract.routeComponent}()`
      : `export function ${contract.routeComponent}()`;
    const wrapperPattern = new RegExp(
      `${wrapperStart.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{\\s*return\\s*\\(\\s*<>\\s*${contract.headMarkup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*<${contract.contentComponent}\\s*/>\\s*</>\\s*\\);\\s*\\}`,
    );
    assert(
      wrapperPattern.test(pageSource),
      `${contract.routeComponent} must unconditionally render ${contract.headMarkup} before ${contract.contentComponent}`,
    );
  }
}

async function main() {
  assert(new Set(ROUTES.map((route) => route.path)).size === ROUTES.length, 'Prerender route paths must be unique');
  const indexableCanonicals = ROUTES
    .filter((route) => route.robots === 'index, follow')
    .map((route) => route.canonical);
  const indexableTitles = ROUTES
    .filter((route) => route.robots === 'index, follow')
    .map((route) => route.title);
  const indexableDescriptions = ROUTES
    .filter((route) => route.robots === 'index, follow')
    .map((route) => route.description);
  assert(new Set(indexableCanonicals).size === indexableCanonicals.length, 'Indexable routes must not share a canonical');
  assert(new Set(indexableTitles).size === indexableTitles.length, 'Indexable routes must not share a title');
  assert(new Set(indexableDescriptions).size === indexableDescriptions.length, 'Indexable routes must not share a description');

  const appSource = await fs.readFile(path.join(ARTIFACT_DIR, 'src', 'App.tsx'), 'utf8');
  await Promise.all(ROUTES.map((route) => validateRoute(route, appSource)));
  await Promise.all([validateSitemap(), validateRobots(), validateSensitiveRoutes(appSource)]);

  console.log(`SEO validation passed for ${ROUTES.length} prerendered routes.`);
}

main().catch((error) => {
  console.error(`SEO validation failed: ${error.message}`);
  process.exit(1);
});