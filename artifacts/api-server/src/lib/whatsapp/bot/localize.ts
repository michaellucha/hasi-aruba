/**
 * Words that reach a customer from somewhere else than the bot's own texts, put in the reader's
 * language: the anonymous provider label of the comparison ("Provider A") and the provider's
 * "when can you start" answer ("Tomorrow, Mon 16 Nov", saved in the provider's language).
 */
import { fmtDate, t, type Lang } from "./messages";

const ARUBA = "America/Aruba";
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ARUBA }).format(d);
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.,]+/g, " ").replace(/\s+/g, " ").trim();

/** "Provider A" → "Proveedor A" for Spanish and Papiamento readers. A real name stays as it is. */
export function providerLabel(lang: Lang, name: string): string {
  const m = /^Provider ([A-Z])$/.exec(name.trim());
  return m && lang !== "en" ? `Proveedor ${m[1]}` : name;
}

const MONTHS: Record<string, number> = {
  jan: 0, ene: 0, feb: 1, mar: 2, apr: 3, abr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, ago: 7, sep: 8, sept: 8, set: 8,
  oct: 9, okt: 9, nov: 10, dec: 11, dic: 11, des: 11, maa: 2, mrt: 2,
};
const TODAY = ["today", "hoy", "awe"];
const TOMORROW = ["tomorrow", "manana", "manan"];
const WEEK = ["this week", "esta semana", "e siman aki"];

/**
 * The provider's start answer in the reader's language. The day buttons of the provider app and
 * of the bot are recognised ("Tomorrow, Mon 16 Nov", "Mañana, lun, 16 nov", "Today", "Esta
 * semana"); a dated one is shown as its date, with "today" or "tomorrow" only while that is still
 * true. Anything a provider typed themselves is left as written.
 */
export function whenLabel(lang: Lang, text: string | null | undefined, now = new Date()): string {
  const raw = (text ?? "").trim();
  if (!raw) return "";
  const s = plain(raw);
  if (TODAY.includes(s)) return t(lang, "prov.when_today");
  if (TOMORROW.includes(s)) return t(lang, "prov.when_tomorrow");
  if (WEEK.includes(s)) return t(lang, "prov.when_week");
  const m = /^(?:today|tomorrow|hoy|manana|awe|manan) (?:[a-z]{2,11} )?(\d{1,2}) ([a-z]{3,9})$/.exec(s);
  const month = m ? (MONTHS[m[2]] ?? MONTHS[m[2].slice(0, 3)]) : undefined;
  if (!m || month === undefined) return raw;
  const year = Number(dayOf(now).slice(0, 4));
  let d = new Date(Date.UTC(year, month, Number(m[1]), 16)); // noon in Aruba
  if (now.getTime() - d.getTime() > 180 * 86400e3) d = new Date(Date.UTC(year + 1, month, Number(m[1]), 16)); // a January date read in December
  const date = fmtDate(lang, d, { weekday: "short", day: "numeric", month: "short", timeZone: ARUBA });
  const day = dayOf(d);
  if (day === dayOf(now)) return `${t(lang, "prov.when_today")}, ${date}`;
  if (day === dayOf(new Date(now.getTime() + 86400e3))) return `${t(lang, "prov.when_tomorrow")}, ${date}`;
  return date;
}
