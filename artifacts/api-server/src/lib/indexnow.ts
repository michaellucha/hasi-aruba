/**
 * IndexNow — notify Bing (and other participating engines) when public URLs
 * are published, updated, or removed.
 *
 * Only canonical hasiaruba.com URLs on the public allowlist are ever submitted.
 * Private routes (admin, provider portal, customer tokens, jobs, invoices,
 * quotes, chat, dashboards) are rejected before any outbound request is made.
 *
 * Spec: https://www.indexnow.org/documentation
 */

const CANONICAL_SITE = "https://hasiaruba.com";
const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/**
 * Path prefixes that are allowed for submission.
 * A path must START WITH one of these (or equal the root '/').
 */
const PUBLIC_PATH_PREFIXES: string[] = [
  "/",                              // homepage (exact match only via check below)
  "/how-it-works",
  "/services",
  "/providers",
  "/about",
  "/contact",
  "/apply",
  "/terms",
  "/privacy",
  "/maintenance-aruba",
  "/handyman-aruba",
  "/ac-repair-aruba",
  "/plumbing-aruba",
  "/electrical-services-aruba",
  "/property-maintenance-aruba",
  "/vacation-rental-maintenance-aruba",
  "/hasi-direct",
  "/for-providers",
];

/**
 * Path prefixes that are NEVER allowed, regardless of allowlist.
 * Private app routes — checked first.
 */
const PRIVATE_PATH_PREFIXES: string[] = [
  "/admin",
  "/provider",      // provider portal (/provider/*)
  "/customer",
  "/api",
  "/request",
  "/job",
  "/invoice",
  "/quote",
  "/chat",
  "/dashboard",
  "/token",
  "/confirm",
  "/status",
  "/find-request",
  "/my-requests",
  "/anti-bypass",
  "/comparison",
];

/** Returns true when the URL is safe to submit to IndexNow. */
export function isPublicIndexNowUrl(url: string): boolean {
  if (!url.startsWith(CANONICAL_SITE)) return false;
  const path = url.slice(CANONICAL_SITE.length) || "/";

  // Deny private routes first
  for (const priv of PRIVATE_PATH_PREFIXES) {
    if (path === priv || path.startsWith(priv + "/")) return false;
  }

  // Must match an allowed prefix
  for (const pub of PUBLIC_PATH_PREFIXES) {
    if (pub === "/") {
      if (path === "/") return true;
    } else {
      if (path === pub || path.startsWith(pub + "/")) return true;
    }
  }

  return false;
}

/**
 * Build the canonical public URL for a provider profile.
 * Prefers profileSlug (human-readable); falls back to internal ID.
 */
export function providerProfileUrl(provider: {
  id: string;
  profileSlug?: string | null;
}): string {
  const slug = provider.profileSlug?.trim() || provider.id;
  return `${CANONICAL_SITE}/providers/${slug}`;
}

/**
 * Submit one or more public URLs to IndexNow.
 * URLs that fail the allowlist check are silently dropped (not submitted).
 * Errors are logged but never throw — this is a non-fatal background action.
 */
export async function submitToIndexNow(urls: string[]): Promise<void> {
  const key = process.env.INDEXNOW_KEY;
  if (!key) {
    console.warn("[IndexNow] INDEXNOW_KEY is not set — skipping submission");
    return;
  }

  const safe = urls.filter(isPublicIndexNowUrl);
  if (safe.length === 0) {
    console.warn("[IndexNow] No public URLs to submit after allowlist check", {
      attempted: urls,
    });
    return;
  }

  try {
    const body = {
      host: "hasiaruba.com",
      key,
      keyLocation: `${CANONICAL_SITE}/${key}.txt`,
      urlList: safe,
    };

    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    });

    if (res.ok || res.status === 202) {
      console.info("[IndexNow] Submitted", safe.length, "URL(s):", safe, "→ HTTP", res.status);
    } else {
      const text = await res.text().catch(() => "");
      console.error("[IndexNow] Submission failed", res.status, text, { urls: safe });
    }
  } catch (err) {
    console.error("[IndexNow] Network error during submission", err, { urls: safe });
  }
}
