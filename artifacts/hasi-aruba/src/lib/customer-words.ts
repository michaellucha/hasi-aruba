/**
 * Words a customer reads that do not come from the site's own texts, put in the page's language:
 * the anonymous provider label ("Provider A") and the provider's "when can you start" answer
 * ("Tomorrow, Mon 16 Nov", saved in the provider's language). Same rules as the WhatsApp bot
 * (api-server/src/lib/whatsapp/bot/localize.ts).
 */
const ARUBA = 'America/Aruba';
const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ARUBA }).format(d);
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[.,]+/g, ' ').replace(/\s+/g, ' ').trim();

export function providerLabel(lang: string, name: string): string {
  const m = /^Provider ([A-Z])$/.exec(name.trim());
  return m && lang === 'es' ? `Proveedor ${m[1]}` : name;
}

const MONTHS: Record<string, number> = {
  jan: 0, ene: 0, feb: 1, mar: 2, apr: 3, abr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, ago: 7, sep: 8, sept: 8, set: 8,
  oct: 9, okt: 9, nov: 10, dec: 11, dic: 11, des: 11, maa: 2, mrt: 2,
};
const WORDS = {
  today: { match: ['today', 'hoy', 'awe'], en: 'Today', es: 'Hoy' },
  tomorrow: { match: ['tomorrow', 'manana', 'manan'], en: 'Tomorrow', es: 'Mañana' },
  week: { match: ['this week', 'esta semana', 'e siman aki'], en: 'This week', es: 'Esta semana' },
};

export function whenLabel(lang: string, text: string | null | undefined, now = new Date()): string {
  const raw = (text ?? '').trim();
  if (!raw) return '';
  const l = lang === 'es' ? 'es' : 'en';
  const s = plain(raw);
  for (const w of Object.values(WORDS)) if (w.match.includes(s)) return w[l];
  const m = /^(?:today|tomorrow|hoy|manana|awe|manan) (?:[a-z]{2,11} )?(\d{1,2}) ([a-z]{3,9})$/.exec(s);
  const month = m ? (MONTHS[m[2]] ?? MONTHS[m[2].slice(0, 3)]) : undefined;
  if (!m || month === undefined) return raw;
  const year = Number(dayOf(now).slice(0, 4));
  let d = new Date(Date.UTC(year, month, Number(m[1]), 16)); // noon in Aruba
  if (now.getTime() - d.getTime() > 180 * 86400e3) d = new Date(Date.UTC(year + 1, month, Number(m[1]), 16));
  const date = d.toLocaleDateString(l === 'es' ? 'es' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: ARUBA });
  const day = dayOf(d);
  if (day === dayOf(now)) return `${WORDS.today[l]}, ${date}`;
  if (day === dayOf(new Date(now.getTime() + 86400e3))) return `${WORDS.tomorrow[l]}, ${date}`;
  return date;
}
