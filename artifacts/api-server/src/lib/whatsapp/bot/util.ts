import { db, platformSettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

export async function publicUrl(): Promise<string> {
  const [s] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return (s?.url ?? "https://hasiaruba.com").replace(/\/+$/, "");
}

/** Added to a website link so it opens in the language the person uses on WhatsApp (the site has English and Spanish). */
export function langParam(lang: string): string {
  return lang === "es" ? "?lang=es" : lang === "en" ? "?lang=en" : "";
}

/** "150", "150.5", "AWG 1,250", "ƒ 99,50" → number; null when it is not a sensible amount. */
export function parseAwg(text: string): number | null {
  // "AWG 150", "Afl. 150", "ƒ150", "150 florins", "150 fl.", "150,-" (the Aruban way of writing a round amount)
  // A full stop at the end and a phone's auto-corrected dash ("150,–") are read as written.
  let s = text.trim().replace(/\s*\.$/, "").replace(/^(awg|afl\.?|ƒ|fl\.?)\s*/i, "").replace(/\s*(awg|florins?|fl\.?)$/i, "").replace(/[.,][-–—]$/, "").replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d+(,\d{1,2})$/.test(s)) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : null;
}

export function money(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
