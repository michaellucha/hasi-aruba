/**
 * Date ranges for the provider Money page period selector, on Aruba's calendar.
 *
 * The server runs in UTC, so a month or year computed with the server's own
 * clock turns over at 20:00 Aruba time: from 8 PM on the last day of a month
 * "this month" already meant the next month, and jobs from earlier that month
 * dropped off the list. Aruba is UTC-4 all year (no daylight saving), so an
 * Aruba midnight is 04:00 UTC.
 */
const ARUBA_OFFSET_HOURS = 4;

/** "Now" on Aruba's calendar, read with the getUTC* methods (same as lib/directReminders arubaNow). */
const arubaNow = (at: number) => new Date(at - ARUBA_OFFSET_HOURS * 3600e3);

/** Start of an Aruba calendar month (month is 0-indexed, may overflow like Date.UTC). */
function arubaMonthStart(year: number, month: number): Date {
  return new Date(Date.UTC(year, month, 1, ARUBA_OFFSET_HOURS));
}

/** Inclusive range covering whole Aruba months [fromMonth, toMonthExclusive). */
function arubaMonths(year: number, fromMonth: number, toMonthExclusive: number): { rangeStart: Date; rangeEnd: Date } {
  return {
    rangeStart: arubaMonthStart(year, fromMonth),
    rangeEnd: new Date(arubaMonthStart(year, toMonthExclusive).getTime() - 1),
  };
}

export function providerEarningsRange(
  period: string,
  options: { year?: string; month?: string; now?: number } = {},
): { rangeStart: Date | null; rangeEnd: Date | null } {
  const at = options.now ?? Date.now();
  const aruba = arubaNow(at);
  const currentYear = aruba.getUTCFullYear();
  const currentMonth = aruba.getUTCMonth(); // 0-indexed

  switch (period) {
    case "this_month":
      return arubaMonths(currentYear, currentMonth, currentMonth + 1);
    case "last_month":
      return arubaMonths(currentYear, currentMonth - 1, currentMonth);
    case "last_3_months":
      return { rangeStart: new Date(at - 90 * 24 * 60 * 60 * 1000), rangeEnd: new Date(at) };
    case "this_year":
      return arubaMonths(currentYear, 0, 12);
    case "last_year":
      return arubaMonths(currentYear - 1, 0, 12);
    case "custom": {
      const y = options.year ? parseInt(options.year, 10) : currentYear;
      const m = options.month ? parseInt(options.month, 10) - 1 : currentMonth; // 0-indexed
      if (!Number.isFinite(y) || !Number.isFinite(m)) return { rangeStart: null, rangeEnd: null };
      return arubaMonths(y, m, m + 1);
    }
    case "all_time":
    default:
      return { rangeStart: null, rangeEnd: null };
  }
}
