---
name: Prerendered SEO consistency
description: Keep crawler-facing static metadata aligned with client routes and sitemap entries.
---

For public Hasi landing pages, update the prerender route metadata whenever changing client-side `PageHead` metadata or a canonical URL. Legacy compatibility paths should be non-indexable and canonicalize to the current public route.

**Why:** Crawlers can receive the prerendered HTML before the SPA runs, so a client-only canonical change can leave an old route indexed with conflicting metadata.

**How to apply:** When adding or moving a public SEO page, verify the page component, sitemap, and prerender output agree on its canonical URL, robots policy, structured data, and social image. Build the web artifact and inspect the emitted HTML heads for both the new and any legacy paths.