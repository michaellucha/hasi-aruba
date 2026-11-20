/**
 * Occupancy of a case's home as Lucha sends it (from Hostfully, through Lucha; plan §7.3, contract
 * `Occupancy`). Hasi keeps only the latest snapshot on direct_cases.occupancy: stays (check-in/out,
 * never guest names or contacts), free windows, guests staying, as_of and feed status. Missing,
 * failed or old data never means "empty" (D1 freshness: 30 min for same-day visits, 6 h for later).
 * Wording everywhere: "guests are staying", never "a guest is inside".
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, directAssignmentsTable, directEntryApprovalsTable, type DirectCase } from "@workspace/db";
import { appendCaseEvent } from "./orgCases";
import { requireStaffAction } from "./orgStaffActions";
import { publishJobEvent } from "./chatService";
import { notifyAdmin } from "./notify";
import { getOperationalContexts, guestsStayingFromOperationalContext } from "./hostfully";

export interface Window { from: string; to: string }
export interface OccupancySnapshot {
  asOf: string;
  feedStatus: "ok" | "stale" | "error";
  guestsStaying?: boolean;
  stays?: { checkIn: string; checkOut: string }[];
  freeWindows?: Window[];
}

export interface GuestStatusResolution {
  /** True when the Hostfully operational context is linked and was used. */
  authoritative: boolean;
  /** null means Hasi cannot safely determine the status for this exact window. */
  guestsStaying: boolean | null;
}

/**
 * Resolve guest presence from the same Hostfully operational context used by the map and provider
 * job cards. A caller-supplied Lucha value is only used for homes without a Hostfully link.
 * For a future window the current operational context cannot prove the future stay, so we fail
 * closed without claiming that guests are present.
 */
export async function resolveGuestsStaying(
  luchaPropertyId: string | null | undefined,
  fallback: OccupancySnapshot | null | undefined,
  from: Date,
  to: Date,
  now = new Date(),
): Promise<GuestStatusResolution> {
  if (luchaPropertyId) {
    const context = (await getOperationalContexts([luchaPropertyId], now)).get(luchaPropertyId);
    if (context?.source === "hostfully") {
      return { authoritative: true, guestsStaying: guestsStayingFromOperationalContext(context, from, to, now) };
    }
  }
  return { authoritative: false, guestsStaying: guestsStayingDuring(fallback, from, to, now) };
}

/** Current occupancy projection for Lucha's case context, matching the map's source. */
export async function operationalOccupancySnapshot(
  luchaPropertyId: string | null | undefined,
  now = new Date(),
): Promise<OccupancySnapshot | null> {
  if (!luchaPropertyId) return null;
  const context = (await getOperationalContexts([luchaPropertyId], now)).get(luchaPropertyId);
  if (!context || context.source !== "hostfully") return null;
  return {
    asOf: context.lastUpdatedAt ?? now.toISOString(),
    feedStatus: context.isStale || context.occupancy === "unknown" ? "stale" : "ok",
    ...(context.isStale || context.occupancy === "unknown" ? {} : { guestsStaying: context.guestInHouse }),
  };
}

const FEEDS = ["ok", "stale", "error"] as const;
const isDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const MAX_ITEMS = 200;

/**
 * The contract's Occupancy, keeping only the known fields (anything else, such as a guest name, is
 * dropped). Returns null with a reason when it is not valid.
 */
export function sanitizeOccupancy(v: unknown): { ok: true; value: OccupancySnapshot } | { ok: false; message: string } {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || Array.isArray(o)) return { ok: false, message: "occupancy must be an object." };
  if (!isDate(o.asOf)) return { ok: false, message: "asOf must be a date-time." };
  if (!FEEDS.includes(o.feedStatus as never)) return { ok: false, message: "feedStatus must be ok, stale or error." };
  if (o.guestsStaying !== undefined && o.guestsStaying !== null && typeof o.guestsStaying !== "boolean") return { ok: false, message: "guestsStaying must be true or false." };
  const out: OccupancySnapshot = { asOf: new Date(o.asOf).toISOString(), feedStatus: o.feedStatus as OccupancySnapshot["feedStatus"] };
  if (typeof o.guestsStaying === "boolean") out.guestsStaying = o.guestsStaying;
  if (o.stays !== undefined && o.stays !== null) {
    if (!Array.isArray(o.stays) || o.stays.length > MAX_ITEMS) return { ok: false, message: `stays: a list of at most ${MAX_ITEMS}.` };
    const stays: { checkIn: string; checkOut: string }[] = [];
    for (const [i, s] of (o.stays as Record<string, unknown>[]).entries()) {
      if (!s || !isDate(s.checkIn) || !isDate(s.checkOut) || Date.parse(s.checkIn) >= Date.parse(s.checkOut)) {
        return { ok: false, message: `stays[${i}] needs checkIn before checkOut.` };
      }
      stays.push({ checkIn: new Date(s.checkIn).toISOString(), checkOut: new Date(s.checkOut).toISOString() });
    }
    out.stays = stays;
  }
  if (o.freeWindows !== undefined && o.freeWindows !== null) {
    if (!Array.isArray(o.freeWindows) || o.freeWindows.length > MAX_ITEMS) return { ok: false, message: `freeWindows: a list of at most ${MAX_ITEMS}.` };
    const wins: Window[] = [];
    for (const [i, w] of (o.freeWindows as Record<string, unknown>[]).entries()) {
      if (!w || !isDate(w.from) || !isDate(w.to) || Date.parse(w.from) >= Date.parse(w.to)) {
        return { ok: false, message: `freeWindows[${i}] needs from before to.` };
      }
      wins.push({ from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString() });
    }
    out.freeWindows = wins;
  }
  return { ok: true, value: out };
}

export const FRESH_SAME_DAY_MS = 30 * 60_000;
export const FRESH_LATER_MS = 6 * 60 * 60_000;
const arubaDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** D1: the snapshot can be trusted for a visit starting at `at` (feed ok and recent enough). */
export function occupancyFresh(occ: OccupancySnapshot | null | undefined, at: Date, now = new Date()): boolean {
  if (!occ || occ.feedStatus !== "ok" || !isDate(occ.asOf)) return false;
  const age = now.getTime() - Date.parse(occ.asOf);
  return age <= (arubaDay(at) === arubaDay(now) ? FRESH_SAME_DAY_MS : FRESH_LATER_MS);
}

const overlaps = (aFrom: number, aTo: number, bFrom: number, bTo: number) => aFrom < bTo && bFrom < aTo;

/** Stays overlapping [from, to). */
export function staysDuring(occ: OccupancySnapshot | null | undefined, from: Date, to: Date) {
  return (occ?.stays ?? []).filter((s) => overlaps(Date.parse(s.checkIn), Date.parse(s.checkOut), from.getTime(), to.getTime()));
}

/**
 * Are guests staying during [from, to)? true / false, or null when Hasi cannot tell (no snapshot,
 * feed not ok, too old, or no stays listed for a time other than now). Callers treat null as "not empty".
 */
export function guestsStayingDuring(occ: OccupancySnapshot | null | undefined, from: Date, to: Date, now = new Date()): boolean | null {
  if (!occupancyFresh(occ, from, now)) return null;
  if (staysDuring(occ, from, to).length > 0) return true;
  const coversNow = from.getTime() <= now.getTime() && now.getTime() < to.getTime();
  if (occ!.guestsStaying === true && coversNow) return true;
  if (occ!.stays) return false;
  return coversNow && occ!.guestsStaying === false ? false : null;
}

/** "Nov 17, 10:00 AM – 12:00 PM" in Aruba time. */
export function formatWindow(from: Date, to: Date): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/Aruba", month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat("en-US", { timeZone: "America/Aruba", hour: "numeric", minute: "2-digit" });
  return arubaDay(from) === arubaDay(to)
    ? `${day.format(from)}, ${time.format(from)} – ${time.format(to)} (Aruba time)`
    : `${day.format(from)}, ${time.format(from)} – ${day.format(to)}, ${time.format(to)} (Aruba time)`;
}

/** appointment_datetime is a datetime-local value (Aruba time, UTC−4 all year) or a full ISO time. */
export function appointmentInstant(v: string | null | undefined): Date | null {
  if (!v) return null;
  const s = v.trim();
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? `${s}:00-04:00` : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s) ? `${s}-04:00` : null;
  if (!withZone) return null;
  const d = new Date(withZone);
  return Number.isNaN(d.getTime()) ? null : d;
}

const SCHEDULED_WINDOW_MS = 2 * 3600_000;
const OPEN_VISIT = ["invited", "accepted", "in_progress", "changes_requested", "completion_rejected"];

/**
 * After a new snapshot: every open visit of the case is rechecked. A scheduled visit time that falls
 * in a stay without an entry approval for guests staying, or an approved entry window (approved for
 * an empty home) that now overlaps a stay, is an `occupancy.conflict` (once per visit, window and
 * stay). Lucha gets the event, Hasi admins a bell, and the provider (once confirmed) a line in the
 * job chat that guests are staying and entry needs Lucha's approval. Returns the new conflicts.
 */
export async function recheckOccupancy(c: DirectCase, occ: OccupancySnapshot, now = new Date()): Promise<number> {
  const visits = await db.select().from(directAssignmentsTable)
    .where(and(eq(directAssignmentsTable.caseId, c.id), inArray(directAssignmentsTable.status, OPEN_VISIT)));
  if (visits.length === 0) return 0;
  const approvals = await db.select().from(directEntryApprovalsTable)
    .where(and(inArray(directEntryApprovalsTable.assignmentId, visits.map((v) => v.id)), isNull(directEntryApprovalsTable.endedAt)));
  let count = 0;
  for (const v of visits) {
    // A linked Hostfully context is the source used by the map. Do not create guest-present
    // conflicts or provider notices from a contradictory Lucha snapshot for a vacant/unknown home.
    const currentResolution = await resolveGuestsStaying(v.luchaPropertyId, occ, now, new Date(now.getTime() + 60_000), now);
    const useIncomingOccupancy = !currentResolution.authoritative || currentResolution.guestsStaying === true;
    const mine = approvals.filter((a) => a.assignmentId === v.id && a.windowTo.getTime() > now.getTime());
    const conflicts: { kind: string; ref: string; stay: { checkIn: string; checkOut: string }; window: Window; detail: string; provider: string }[] = [];
    for (const ap of mine.filter((a) => !a.guestsStaying)) {
      for (const stay of useIncomingOccupancy ? staysDuring(occ, ap.windowFrom, ap.windowTo) : []) {
        conflicts.push({
          kind: "approved_window", ref: ap.id, stay, window: { from: ap.windowFrom.toISOString(), to: ap.windowTo.toISOString() },
          detail: `Guests are staying during the entry window approved for an empty home (${formatWindow(ap.windowFrom, ap.windowTo)}).`,
          provider: "Guests are staying at this home during your approved entry time. Wait for Hasi's confirmation before you enter.",
        });
      }
    }
    const at = appointmentInstant(v.appointmentDatetime);
    if (at && at.getTime() > now.getTime() - 12 * 3600_000) {
      const covered = mine.some((a) => a.guestsStaying && a.windowFrom.getTime() <= at.getTime() && at.getTime() < a.windowTo.getTime());
      if (!covered) {
        for (const stay of useIncomingOccupancy ? staysDuring(occ, at, new Date(at.getTime() + 60_000)) : []) {
          conflicts.push({
            // Hasi keeps only the appointment time; the window asked for is that time plus two hours.
            kind: "scheduled_time", ref: at.toISOString(), stay, window: { from: at.toISOString(), to: new Date(at.getTime() + SCHEDULED_WINDOW_MS).toISOString() },
            detail: "Guests are staying at the scheduled visit time and entry is not approved for it.",
            provider: "Guests are staying at this home at your visit time. Entry needs Lucha's approval for that time; Hasi will confirm before you go.",
          });
        }
      }
    }
    for (const k of conflicts) {
      const key = `${v.id}:${k.kind}:${k.ref}:${k.stay.checkIn}|${k.stay.checkOut}`;
      const added = await appendCaseEvent(c.id, {
        type: "occupancy.conflict", data: { visitId: v.id, detail: k.detail }, uniqueKey: `occupancy.conflict:${key}`,
      });
      if (!added) continue;
      count++;
      // Staff decision needed: entry for that visit and window, with guests staying (a staff action
      // for the property manager; resolved when an entry approval covers the window).
      const { action } = await requireStaffAction(c, {
        kind: "entry_approval", subjectKey: `entry:${key}`, visitId: v.id, now,
        data: { text: `${k.detail} Approve entry for this time (guests staying) or arrange another time.`, window: k.window, guestsStaying: true },
      });
      await appendCaseEvent(c.id, {
        type: "entry_approval.needed", data: { visitId: v.id, window: k.window, guestsStaying: true, staffActionId: action.id, dueAt: action.dueAt.toISOString() },
        uniqueKey: `entry_approval.needed:${key}`,
      });
      notifyAdmin({
        eventKey: `org-api:occupancy-conflict:${key}`,
        title: v.status === "in_progress" ? "Guests staying while the provider is working" : "Occupancy conflict",
        body: `${v.assignmentNumber}: ${k.detail}`,
        linkPath: `/admin/direct/assignments/${v.id}`,
      }).catch(() => {});
      publishJobEvent({
        directAssignmentId: v.id, side: "provider", eventKey: `lucha_guests_staying:${key}`, body: k.provider, notificationLevel: "normal",
      }).catch(() => {});
    }
    // Told up front: guests are staying now and no entry is approved yet for this visit.
    if (conflicts.length === 0 && currentResolution.guestsStaying === true && mine.length === 0 && v.status === "accepted") {
      publishJobEvent({
        directAssignmentId: v.id, side: "provider", eventKey: `lucha_guests_staying:${v.id}:now:${arubaDay(now)}`,
        body: "Guests are staying at this home. Entry needs Lucha's approval for your visit time; Hasi will confirm it with you.",
        notificationLevel: "normal",
      }).catch(() => {});
    }
  }
  return count;
}
