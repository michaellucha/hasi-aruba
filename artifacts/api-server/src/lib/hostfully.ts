import { createHash, randomUUID } from "crypto";
import {
  db,
  hostfullyIntegrationTable,
  hostfullyPropertiesTable,
  hostfullyPropertyLinksTable,
  hostfullyReservationsTable,
  hostfullyReviewsTable,
  luchaPropertiesTable,
  directClientOrganizationsTable,
  directClientOrgPropertiesTable,
} from "@workspace/db";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { logger } from "./logger";

const DEFAULT_BASE_URL = "https://sandbox-api.hostfully.com";
const DEFAULT_TIMEOUT_MS = 15_000;
export const HOSTFULLY_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

type JsonRecord = Record<string, unknown>;

export interface HostfullyRuntimeConfig {
  configured: boolean;
  apiBaseUrl: string;
  agencyUid: string | null;
  webhookConfigured: boolean;
}

export interface HostfullyReservationInput {
  reservationUid?: string;
  status: string;
  arrivalDate: string | null;
  departureDate: string | null;
  arrivalAt?: Date | null;
  departureAt?: Date | null;
  isBlocked: boolean;
}

export type OperationalStatus =
  | "guest_in_house"
  | "check_in_today"
  | "check_out_today"
  | "turnover_today"
  | "vacant"
  | "blocked"
  | "unknown";

export interface OperationalContext {
  status: OperationalStatus;
  statusLabel: string;
  occupancy: "occupied" | "vacant" | "blocked" | "unknown";
  guestInHouse: boolean;
  checkInToday: boolean;
  checkOutToday: boolean;
  sameDayTurnover: boolean;
  serviceWindow: string | null;
  nextArrivalDate: string | null;
  nextDepartureDate: string | null;
  lastUpdatedAt: string | null;
  isStale: boolean;
  source: "hostfully" | "unmatched";
  contextVersion: string | null;
}

/** Guest presence for a window, using the same current operational state shown in the map. */
export function guestsStayingFromOperationalContext(
  context: Pick<OperationalContext, "source" | "isStale" | "occupancy"> | null | undefined,
  from: Date,
  to: Date,
  now = new Date(),
): boolean | null {
  if (!context || context.source !== "hostfully" || context.isStale || context.occupancy === "unknown") return null;
  const currentWindow = from.getTime() <= now.getTime() && now.getTime() < to.getTime();
  return currentWindow ? context.occupancy === "occupied" : null;
}

class HostfullyApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

function stringAt(record: JsonRecord, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function numberAt(record: JsonRecord, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function nestedRecord(record: JsonRecord, key: string): JsonRecord | null {
  const value = record[key];
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseInstant(value: string | null): Date | null {
  if (!value || !/[T ]\d{2}:\d{2}/.test(value)) return null;
  return parseDate(value);
}

function parseLocalDateTimeInTimezone(value: string | null, timezone: string): Date | null {
  if (!value) return null;
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/,
  );
  if (!match) return null;
  const desiredParts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? "0"),
    millisecond: Number((match[7] ?? "0").padEnd(3, "0")),
  };
  const desiredAsUtc = Date.UTC(
    desiredParts.year,
    desiredParts.month - 1,
    desiredParts.day,
    desiredParts.hour,
    desiredParts.minute,
    desiredParts.second,
    desiredParts.millisecond,
  );
  let candidate = desiredAsUtc;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(candidate))
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, Number(part.value)]),
    );
    const renderedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      desiredParts.millisecond,
    );
    const correction = desiredAsUtc - renderedAsUtc;
    candidate += correction;
    if (correction === 0) break;
  }
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function asDateOnly(value: string | null, timezone: string): string | null {
  if (!value) return null;
  const direct = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (direct) return direct[1];
  const parsed = parseDate(value);
  return parsed ? dateKey(parsed, timezone) : null;
}

function normalizeName(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function dateKey(value: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function isCancelled(status: string): boolean {
  return /cancel|declin|expired|deleted|archived/i.test(status);
}

export function calculateOperationalStatus(
  reservations: HostfullyReservationInput[],
  options: {
    now?: Date;
    timezone?: string;
    lastUpdatedAt?: Date | null;
    staleAfterMs?: number;
  } = {},
): OperationalContext {
  const now = options.now ?? new Date();
  const timezone = options.timezone ?? "America/Aruba";
  const today = dateKey(now, timezone);
  const active = reservations.filter((reservation) => !isCancelled(reservation.status));
  const normal = active.filter((reservation) => !reservation.isBlocked);
  const blocks = active.filter((reservation) => reservation.isBlocked);
  const hasIncompleteTiming = active.some((reservation) =>
    !(reservation.arrivalDate || reservation.arrivalAt)
    || !(reservation.departureDate || reservation.departureAt));
  const lastUpdated = options.lastUpdatedAt ?? null;
  if (hasIncompleteTiming) {
    return {
      status: "unknown",
      statusLabel: "Hostfully status unavailable",
      occupancy: "unknown",
      guestInHouse: false,
      checkInToday: false,
      checkOutToday: false,
      sameDayTurnover: false,
      serviceWindow: null,
      nextArrivalDate: null,
      nextDepartureDate: null,
      lastUpdatedAt: lastUpdated?.toISOString() ?? null,
      isStale: true,
      source: "hostfully",
      contextVersion: null,
    };
  }

  const isInDateRange = (reservation: HostfullyReservationInput) => {
    const arrival = reservation.arrivalDate ?? (reservation.arrivalAt ? dateKey(reservation.arrivalAt, timezone) : null);
    const departure = reservation.departureDate ?? (reservation.departureAt ? dateKey(reservation.departureAt, timezone) : null);
    if (reservation.arrivalAt && reservation.departureAt) {
      return reservation.arrivalAt.getTime() <= now.getTime()
        && reservation.departureAt.getTime() > now.getTime();
    }
    if (reservation.arrivalAt && reservation.arrivalAt.getTime() > now.getTime()) return false;
    if (reservation.departureAt && reservation.departureAt.getTime() <= now.getTime()) return false;
    // Date-only Hostfully data has no trustworthy intra-day boundary. Treat
    // both arrival and departure dates as occupied for access control so a
    // provider cannot bypass guest-present rules around check-in/out.
    return Boolean(arrival && departure && arrival <= today && departure >= today);
  };

  const arrivalsToday = normal.filter((reservation) =>
    (reservation.arrivalDate ?? (reservation.arrivalAt ? dateKey(reservation.arrivalAt, timezone) : null)) === today);
  const departuresToday = normal.filter((reservation) =>
    (reservation.departureDate ?? (reservation.departureAt ? dateKey(reservation.departureAt, timezone) : null)) === today);
  const guestInHouse = normal.some(isInDateRange);
  const blocked = blocks.some(isInDateRange);
  const sameDayTurnover = arrivalsToday.length > 0 && departuresToday.length > 0;

  let status: OperationalStatus;
  let statusLabel: string;
  let occupancy: OperationalContext["occupancy"];
  let serviceWindow: string | null = null;

  if (sameDayTurnover) {
    status = "turnover_today";
    statusLabel = "Checkout & New Check-in Today";
    occupancy = guestInHouse ? "occupied" : "vacant";
    serviceWindow = "Complete work between checkout and the next guest arrival.";
  } else if (departuresToday.length > 0) {
    status = "check_out_today";
    statusLabel = "Check-out Today";
    occupancy = guestInHouse ? "occupied" : "vacant";
    serviceWindow = "Schedule service after guest checkout.";
  } else if (arrivalsToday.length > 0) {
    status = "check_in_today";
    statusLabel = "Check-in Today";
    occupancy = guestInHouse ? "occupied" : "vacant";
    serviceWindow = "Complete disruptive work before guest check-in.";
  } else if (guestInHouse) {
    status = "guest_in_house";
    statusLabel = "Guest In House";
    occupancy = "occupied";
    serviceWindow = "Organizer authorization and guest-in-house conduct rules apply.";
  } else if (blocked) {
    status = "blocked";
    statusLabel = "Blocked";
    occupancy = "blocked";
  } else {
    status = "vacant";
    statusLabel = "Vacant";
    occupancy = "vacant";
  }

  const upcomingArrivals = normal
    .map((reservation) => reservation.arrivalDate)
    .filter((value): value is string => Boolean(value && value >= today))
    .sort();
  const upcomingDepartures = normal
    .map((reservation) => reservation.departureDate)
    .filter((value): value is string => Boolean(value && value >= today))
    .sort();
  const contextReservations = occupancy === "occupied"
    ? normal.filter((reservation) =>
        isInDateRange(reservation)
        || arrivalsToday.includes(reservation)
        || departuresToday.includes(reservation))
    : [];
  const contextVersion = contextReservations.length > 0
    ? createHash("sha256").update(JSON.stringify(
        contextReservations
          .map((reservation) => ({
            reservationUid: reservation.reservationUid ?? null,
            arrivalDate: reservation.arrivalDate,
            departureDate: reservation.departureDate,
            status: reservation.status,
          }))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      )).digest("hex")
    : null;

  return {
    status,
    statusLabel,
    occupancy,
    guestInHouse,
    checkInToday: arrivalsToday.length > 0,
    checkOutToday: departuresToday.length > 0,
    sameDayTurnover,
    serviceWindow,
    nextArrivalDate: upcomingArrivals[0] ?? null,
    nextDepartureDate: upcomingDepartures[0] ?? null,
    lastUpdatedAt: lastUpdated?.toISOString() ?? null,
    isStale: !lastUpdated || now.getTime() - lastUpdated.getTime() > (options.staleAfterMs ?? HOSTFULLY_STALE_AFTER_MS),
    source: "hostfully",
    contextVersion,
  };
}

export function getHostfullyRuntimeConfig(): HostfullyRuntimeConfig {
  const apiBaseUrl = (process.env.HOSTFULLY_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const agencyUid = process.env.HOSTFULLY_AGENCY_UID?.trim() || null;
  return {
    configured: Boolean(process.env.HOSTFULLY_API_KEY?.trim()),
    apiBaseUrl,
    agencyUid,
    webhookConfigured: Boolean(process.env.HOSTFULLY_WEBHOOK_SECRET?.trim()),
  };
}

async function apiGet(path: string, query: Record<string, string | undefined>): Promise<unknown> {
  const apiKey = process.env.HOSTFULLY_API_KEY?.trim();
  if (!apiKey) throw new HostfullyApiError("Hostfully API access is not configured", "NOT_CONFIGURED");
  const config = getHostfullyRuntimeConfig();
  const url = new URL(`${config.apiBaseUrl}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(query)) if (value) url.searchParams.set(key, value);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(process.env.HOSTFULLY_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS));
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "X-HOSTFULLY-APIKEY": apiKey,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const code = response.status === 429 ? "RATE_LIMITED" : `HTTP_${response.status}`;
      throw new HostfullyApiError(`Hostfully request failed with status ${response.status}`, code, response.status);
    }
    const body = await response.text();
    if (!body.trim()) {
      throw new HostfullyApiError(
        "Hostfully returned an empty response",
        "EMPTY_RESPONSE",
        response.status,
      );
    }
    try {
      return JSON.parse(body) as unknown;
    } catch {
      throw new HostfullyApiError(
        "Hostfully returned an unsupported response",
        "INVALID_RESPONSE",
        response.status,
      );
    }
  } catch (error) {
    if (error instanceof HostfullyApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new HostfullyApiError("Hostfully request timed out", "TIMEOUT");
    }
    throw new HostfullyApiError("Hostfully request failed", "NETWORK_ERROR");
  } finally {
    clearTimeout(timeout);
  }
}

function extractItems(payload: unknown): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter((item): item is JsonRecord => Boolean(item && typeof item === "object"));
  if (!payload || typeof payload !== "object") return [];
  const record = payload as JsonRecord;
  for (const key of ["data", "items", "results", "content", "properties", "leads", "reservations", "reviews"]) {
    const value = record[key];
    if (Array.isArray(value)) return value.filter((item): item is JsonRecord => Boolean(item && typeof item === "object"));
  }
  const embedded = nestedRecord(record, "_embedded");
  if (embedded) {
    const firstArray = Object.values(embedded).find(Array.isArray);
    if (Array.isArray(firstArray)) return firstArray.filter((item): item is JsonRecord => Boolean(item && typeof item === "object"));
  }
  return [];
}

function extractNextCursor(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as JsonRecord;
  const pagination = nestedRecord(record, "_paging")
    ?? nestedRecord(record, "pagination")
    ?? nestedRecord(record, "page");
  return stringAt(record, "nextCursor", "_cursor", "cursorNext")
    ?? (pagination ? stringAt(pagination, "_nextCursor", "nextCursor", "cursorNext") : null);
}

async function fetchAll(path: string, query: Record<string, string | undefined>): Promise<JsonRecord[]> {
  const all: JsonRecord[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const payload = await apiGet(path, { ...query, _limit: "100", _cursor: cursor ?? undefined });
    all.push(...extractItems(payload));
    const next = extractNextCursor(payload);
    if (!next || next === cursor) break;
    cursor = next;
  }
  return all;
}

function normalizeProperty(raw: JsonRecord) {
  const address = nestedRecord(raw, "address");
  const uid = stringAt(raw, "uid", "propertyUid", "property_uid", "id");
  const name = stringAt(raw, "name", "propertyName", "nickname");
  if (!uid || !name) return null;
  return {
    propertyUid: uid,
    name,
    address: stringAt(raw, "address", "address1", "street")
      ?? (address ? stringAt(address, "address", "address1", "street") : null),
    city: stringAt(raw, "city") ?? (address ? stringAt(address, "city") : null),
    country: stringAt(raw, "country") ?? (address ? stringAt(address, "country", "countryCode") : null),
    timezone: stringAt(raw, "timezone", "timeZone") ?? "America/Aruba",
    isActive: raw.isActive !== false && raw.active !== false && !/inactive|deleted/i.test(stringAt(raw, "status") ?? ""),
    raw,
  };
}

export function normalizeReservation(
  raw: JsonRecord,
  fallbackPropertyUid?: string,
  timezone = "America/Aruba",
) {
  const property = nestedRecord(raw, "property");
  const uid = stringAt(raw, "uid", "leadUid", "reservationUid", "bookingUid", "id");
  const propertyUid = stringAt(raw, "propertyUid", "property_uid")
    ?? (property ? stringAt(property, "uid", "propertyUid", "id") : null)
    ?? fallbackPropertyUid
    ?? null;
  if (!uid || !propertyUid) return null;
  const status = stringAt(raw, "status", "bookingStatus", "leadStatus", "type") ?? "unknown";
  const arrivalZoned = stringAt(raw, "checkInZonedDateTime");
  const departureZoned = stringAt(raw, "checkOutZonedDateTime");
  const arrivalLocal = stringAt(raw, "checkInLocalDateTime");
  const departureLocal = stringAt(raw, "checkOutLocalDateTime");
  const arrivalLegacy = stringAt(raw, "arrivalDate", "checkInDate", "checkIn", "arrival", "startDate");
  const departureLegacy = stringAt(raw, "departureDate", "checkOutDate", "checkOut", "departure", "endDate");
  const arrivalRaw = arrivalZoned ?? arrivalLocal ?? arrivalLegacy;
  const departureRaw = departureZoned ?? departureLocal ?? departureLegacy;
  const leadType = stringAt(raw, "type", "leadType", "bookingType") ?? "";
  return {
    reservationUid: uid,
    propertyUid,
    status,
    arrivalAt: arrivalZoned
      ? parseInstant(arrivalZoned)
      : arrivalLocal
        ? parseLocalDateTimeInTimezone(arrivalLocal, timezone)
        : parseInstant(arrivalLegacy),
    departureAt: departureZoned
      ? parseInstant(departureZoned)
      : departureLocal
        ? parseLocalDateTimeInTimezone(departureLocal, timezone)
        : parseInstant(departureLegacy),
    arrivalDate: asDateOnly(arrivalRaw, timezone),
    departureDate: asDateOnly(departureRaw, timezone),
    isBlocked: /block|hold|owner/i.test(`${status} ${leadType}`),
    guestCount: numberAt(raw, "guestCount", "numberOfGuests", "guests"),
    raw,
  };
}

const MAINTENANCE_CATEGORY_RULES: Array<{ categoryId: string; terms: RegExp }> = [
  { categoryId: "cat-003", terms: /\b(?:air\s*condition(?:ing)?|a\/?c|ac unit|refrigerat(?:or|ion)|not cool(?:ing)?)\b/i },
  { categoryId: "cat-001", terms: /\b(?:plumb(?:ing|er)|leak(?:ing)?|faucet|tap|toilet|drain|shower|water pressure|pipe)\b/i },
  { categoryId: "cat-002", terms: /\b(?:electric(?:al|ian)?|power|outlet|socket|light(?:ing)?|breaker|fuse|wiring)\b/i },
  { categoryId: "cat-012", terms: /\b(?:appliance|washer|dryer|dishwasher|oven|stove|microwave|fridge)\b/i },
];
const GENERAL_MAINTENANCE_TERMS = /\b(?:broken|repair|maintenance|damaged|not working|doesn'?t work|fix|mold|mould|door|window|lock|paint|ceiling|wall)\b/i;

export function detectReviewMaintenance(text: string | null): {
  maintenanceMentioned: boolean;
  suggestedCategoryId: string | null;
} {
  if (!text?.trim()) return { maintenanceMentioned: false, suggestedCategoryId: null };
  const matched = MAINTENANCE_CATEGORY_RULES.find((rule) => rule.terms.test(text));
  return {
    maintenanceMentioned: Boolean(matched || GENERAL_MAINTENANCE_TERMS.test(text)),
    suggestedCategoryId: matched?.categoryId ?? (GENERAL_MAINTENANCE_TERMS.test(text) ? "cat-000" : null),
  };
}

export function normalizeHostfullyReview(raw: JsonRecord) {
  const property = nestedRecord(raw, "property");
  const lead = nestedRecord(raw, "lead");
  const channel = nestedRecord(raw, "channel")
    ?? nestedRecord(raw, "platform")
    ?? nestedRecord(raw, "source");
  const uid = stringAt(raw, "uid", "reviewUid", "review_uid", "id");
  const propertyUid = stringAt(raw, "propertyUid", "property_uid")
    ?? (property ? stringAt(property, "uid", "propertyUid", "id") : null)
    ?? (lead ? stringAt(lead, "propertyUid", "property_uid") : null);
  const rating = numberAt(raw, "rating", "overallRating", "overall_rating", "score");
  const dateValue = stringAt(raw, "reviewDate", "review_date", "date", "submittedAt", "createdAt", "updatedAt");
  const reviewDate = parseDate(dateValue);
  if (!uid || !propertyUid || rating === null || rating < 0 || rating > 5 || !reviewDate) return null;
  const reviewText = stringAt(raw, "reviewText", "review_text", "content", "text", "comment", "comments", "publicReview");
  const response = nestedRecord(raw, "reviewResponse")
    ?? nestedRecord(raw, "response")
    ?? nestedRecord(raw, "reply");
  const responseText = stringAt(raw, "responseText", "response_text", "managerResponse", "replyText")
    ?? (response ? stringAt(response, "content", "text", "comment", "response") : null);
  const maintenance = detectReviewMaintenance(reviewText);
  const source = stringAt(raw, "source", "channel", "platform")
    ?? (channel ? stringAt(channel, "name", "type", "channel", "platform") : null);
  return {
    reviewUid: uid,
    propertyUid,
    rating,
    reviewDate,
    reviewText,
    source: source?.slice(0, 80) ?? null,
    responseText,
    ...maintenance,
  };
}

async function ensureIntegrationRow(): Promise<void> {
  const config = getHostfullyRuntimeConfig();
  await db.insert(hostfullyIntegrationTable).values({
    id: "singleton",
    agencyUid: config.agencyUid,
    apiBaseUrl: config.apiBaseUrl,
    syncStatus: config.configured ? "idle" : "not_configured",
    webhookStatus: config.webhookConfigured ? "configured" : "not_configured",
  }).onConflictDoUpdate({
    target: hostfullyIntegrationTable.id,
    set: {
      agencyUid: config.agencyUid,
      apiBaseUrl: config.apiBaseUrl,
      webhookStatus: config.webhookConfigured ? "configured" : "not_configured",
      updatedAt: new Date(),
    },
  });
}

// ─── Property directory import ────────────────────────────────────────────────
// Every active Hostfully property must end up as a Lucha directory entry so it
// can be assigned to organizations and selected by providers. Matching by name
// reuses an existing directory entry (active or not — an admin-deactivated entry
// stays hidden rather than being duplicated); anything else is imported.

export interface HostfullyImportCandidate {
  propertyUid: string;
  name: string;
  address: string | null;
  city: string | null;
  country: string | null;
  isActive: boolean;
}

export interface LocalPropertySummary {
  id: string;
  name: string;
}

export interface PropertyLinkSummary {
  luchaPropertyId: string;
  hostfullyPropertyUid: string;
}

export interface HostfullyImportPlan {
  link: Array<{ luchaPropertyId: string; hostfullyPropertyUid: string }>;
  create: Array<{ hostfullyPropertyUid: string; name: string; address: string }>;
}

export function hostfullyPropertyAddress(property: Pick<HostfullyImportCandidate, "name" | "address" | "city" | "country">): string {
  const parts = [property.address, property.city, property.country]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(", ") : property.name.trim();
}

export function planHostfullyPropertyImports(
  hostfullyProperties: HostfullyImportCandidate[],
  localProperties: LocalPropertySummary[],
  links: PropertyLinkSummary[],
): HostfullyImportPlan {
  const plan: HostfullyImportPlan = { link: [], create: [] };
  const linkedLucha = new Set(links.map((link) => link.luchaPropertyId));
  const linkedHostfully = new Set(links.map((link) => link.hostfullyPropertyUid));
  for (const hostfullyProperty of hostfullyProperties) {
    if (linkedHostfully.has(hostfullyProperty.propertyUid)) continue;
    const candidates = localProperties.filter((local) =>
      !linkedLucha.has(local.id) && normalizeName(local.name) === normalizeName(hostfullyProperty.name));
    if (candidates.length === 1) {
      plan.link.push({ luchaPropertyId: candidates[0].id, hostfullyPropertyUid: hostfullyProperty.propertyUid });
      linkedLucha.add(candidates[0].id);
      linkedHostfully.add(hostfullyProperty.propertyUid);
      continue;
    }
    // Ambiguous names are left for manual matching; inactive listings are never
    // imported so deleted Hostfully properties do not appear in the directory.
    if (candidates.length > 1 || !hostfullyProperty.isActive) continue;
    plan.create.push({
      hostfullyPropertyUid: hostfullyProperty.propertyUid,
      name: hostfullyProperty.name.trim(),
      address: hostfullyPropertyAddress(hostfullyProperty),
    });
    linkedHostfully.add(hostfullyProperty.propertyUid);
  }
  return plan;
}

type DbExecutor = Pick<typeof db, "select" | "insert">;

/**
 * Assigns every active, Hostfully-linked Lucha property to the given organizations
 * (or to every organization with auto-enable switched on). Existing relationship
 * rows are never modified, so a property an admin un-assigned stays un-assigned.
 */
export async function autoAssignHostfullyProperties(
  executor: DbExecutor = db,
  orgIds?: string[],
): Promise<number> {
  const orgRows = orgIds
    ? await executor.select({ id: directClientOrganizationsTable.id })
      .from(directClientOrganizationsTable)
      .where(and(
        inArray(directClientOrganizationsTable.id, orgIds),
        eq(directClientOrganizationsTable.autoEnableHostfullyProperties, true),
      ))
    : await executor.select({ id: directClientOrganizationsTable.id })
      .from(directClientOrganizationsTable)
      .where(and(
        eq(directClientOrganizationsTable.autoEnableHostfullyProperties, true),
        eq(directClientOrganizationsTable.isActive, true),
      ));
  if (orgRows.length === 0) return 0;

  const linkedProperties = await executor.select({ id: luchaPropertiesTable.id })
    .from(luchaPropertiesTable)
    .innerJoin(hostfullyPropertyLinksTable, eq(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertiesTable.id))
    .innerJoin(hostfullyPropertiesTable, eq(hostfullyPropertiesTable.propertyUid, hostfullyPropertyLinksTable.hostfullyPropertyUid))
    .where(and(
      eq(luchaPropertiesTable.isActive, true),
      eq(hostfullyPropertiesTable.isActive, true),
    ));
  if (linkedProperties.length === 0) return 0;

  let assigned = 0;
  for (const org of orgRows) {
    const inserted = await executor.insert(directClientOrgPropertiesTable).values(
      linkedProperties.map((property) => ({
        id: randomUUID(),
        clientOrgId: org.id,
        luchaPropertyId: property.id,
        enabled: true,
      })),
    ).onConflictDoNothing().returning({ id: directClientOrgPropertiesTable.id });
    assigned += inserted.length;
  }
  return assigned;
}

export async function syncHostfully(): Promise<{ properties: number; reservations: number; reviews: number; autoLinked: number; autoImported: number; autoAssigned: number }> {
  await ensureIntegrationRow();
  const config = getHostfullyRuntimeConfig();
  if (!config.configured) {
    await db.update(hostfullyIntegrationTable).set({
      syncStatus: "not_configured",
      lastSyncError: null,
      lastSyncErrorCode: null,
      lastSyncCompletedAt: new Date(),
    }).where(eq(hostfullyIntegrationTable.id, "singleton"));
    throw new HostfullyApiError("Hostfully API access is not configured", "NOT_CONFIGURED");
  }
  if (!config.agencyUid) {
    await db.update(hostfullyIntegrationTable).set({
      syncStatus: "not_configured",
      lastSyncError: "Hostfully Agency UID is not configured",
      lastSyncErrorCode: "AGENCY_UID_NOT_CONFIGURED",
      lastSyncCompletedAt: new Date(),
    }).where(eq(hostfullyIntegrationTable.id, "singleton"));
    throw new HostfullyApiError(
      "Hostfully Agency UID is not configured",
      "AGENCY_UID_NOT_CONFIGURED",
    );
  }

  const startedAt = new Date();
  await db.update(hostfullyIntegrationTable).set({
    syncStatus: "running",
    lastSyncStartedAt: startedAt,
    lastSyncError: null,
    lastSyncErrorCode: null,
  }).where(eq(hostfullyIntegrationTable.id, "singleton"));

  try {
    return await db.transaction(async (tx) => {
    // Serialize the complete fetch + promotion cycle across manual, webhook,
    // scheduler, and multi-process callers. Taking the lock before fetching
    // prevents an older generation from being published after a newer one.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('hasi-hostfully-sync'))`);
    const propertiesPath = process.env.HOSTFULLY_PROPERTIES_PATH ?? "/api/v3.3/properties";
    const leadsPath = process.env.HOSTFULLY_LEADS_PATH ?? "/api/v3.3/leads";
    const reviewsPath = process.env.HOSTFULLY_REVIEWS_PATH ?? "/api/v3.3/reviews";
    const rawProperties = await fetchAll(propertiesPath, { agencyUid: config.agencyUid ?? undefined });
    const properties = rawProperties.map(normalizeProperty).filter((value): value is NonNullable<typeof value> => Boolean(value));
    if (rawProperties.length > 0 && properties.length === 0) {
      throw new HostfullyApiError("Hostfully returned properties in an unsupported format", "INVALID_PROPERTY_RESPONSE");
    }
    if (properties.length === 0) {
      const [existingProperty] = await tx.select({ id: hostfullyPropertiesTable.id })
        .from(hostfullyPropertiesTable)
        .limit(1);
      if (existingProperty) {
        throw new HostfullyApiError("Hostfully returned an unexpectedly empty property set", "EMPTY_PROPERTY_SET");
      }
    }
    const reservationSets: Array<{
      propertyUid: string;
      reservations: Array<NonNullable<ReturnType<typeof normalizeReservation>>>;
    }> = [];
    for (const property of properties) {
      const rawReservations = await fetchAll(leadsPath, { propertyUid: property.propertyUid });
      const reservations = rawReservations
        .map((raw) => normalizeReservation(raw, property.propertyUid, property.timezone))
        .filter((value): value is NonNullable<typeof value> => Boolean(value));
      if (rawReservations.length > 0 && reservations.length === 0) {
        throw new HostfullyApiError(
          `Hostfully returned unsupported reservations for property ${property.propertyUid}`,
          "INVALID_RESERVATION_RESPONSE",
        );
      }
      if (reservations.length === 0) {
        const [existingReservation] = await tx.select({ id: hostfullyReservationsTable.id })
          .from(hostfullyReservationsTable)
          .where(eq(hostfullyReservationsTable.propertyUid, property.propertyUid))
          .limit(1);
        if (existingReservation) {
          throw new HostfullyApiError(
            `Hostfully returned an unexpectedly empty reservation set for property ${property.propertyUid}`,
            "EMPTY_RESERVATION_SET",
          );
        }
      }
      reservationSets.push({
        propertyUid: property.propertyUid,
        reservations,
      });
    }
    let reviews: Array<NonNullable<ReturnType<typeof normalizeHostfullyReview>>> = [];
    let reviewSyncError: string | null = null;
    try {
      const [reviewState] = await tx.select({
        lastReviewSyncAt: hostfullyIntegrationTable.lastReviewSyncAt,
      }).from(hostfullyIntegrationTable)
        .where(eq(hostfullyIntegrationTable.id, "singleton"))
        .limit(1);
      const updatedSince = reviewState?.lastReviewSyncAt
        ? new Date(reviewState.lastReviewSyncAt.getTime() - 24 * 60 * 60 * 1000).toISOString()
        : undefined;
      const reviewPages: JsonRecord[][] = [];
      for (let index = 0; index < properties.length; index += 4) {
        const propertyBatch = properties.slice(index, index + 4);
        reviewPages.push(...await Promise.all(propertyBatch.map((property) =>
          fetchAll(reviewsPath, {
            propertyUid: property.propertyUid,
            updatedSince,
          }))));
      }
      const rawReviews = reviewPages.flat();
      reviews = rawReviews
        .map(normalizeHostfullyReview)
        .filter((value): value is NonNullable<typeof value> => Boolean(value));
      if (rawReviews.length > 0 && reviews.length === 0) {
        throw new HostfullyApiError("Hostfully returned reviews in an unsupported format", "INVALID_REVIEW_RESPONSE");
      }
    } catch (error) {
      reviewSyncError = error instanceof Error ? error.message.slice(0, 500) : "Hostfully review sync failed";
      logger.warn("Hostfully review sync failed; preserving last-known-good reviews");
    }
    const now = new Date();
    const reservationCount = reservationSets.reduce((total, set) => total + set.reservations.length, 0);

    // Fetch and normalize the complete upstream generation before entering this
    // transaction. Any API or normalization failure therefore leaves the entire
    // last-known-good generation untouched.
      for (const property of properties) {
        const safeRaw = {
          propertyUid: property.propertyUid,
          name: property.name,
          address: property.address,
          city: property.city,
          country: property.country,
          timezone: property.timezone,
          isActive: property.isActive,
        };
        await tx.insert(hostfullyPropertiesTable).values({
          id: randomUUID(),
          propertyUid: property.propertyUid,
          name: property.name,
          address: property.address,
          city: property.city,
          country: property.country,
          timezone: property.timezone,
          isActive: property.isActive,
          rawJson: safeRaw,
          firstSeenAt: now,
          lastSeenAt: now,
        }).onConflictDoUpdate({
          target: hostfullyPropertiesTable.propertyUid,
          set: {
            name: property.name,
            address: property.address,
            city: property.city,
            country: property.country,
            timezone: property.timezone,
            isActive: property.isActive,
            rawJson: safeRaw,
            lastSeenAt: now,
            updatedAt: now,
          },
        });
      }
      const currentPropertyUids = properties.map((property) => property.propertyUid);
      if (currentPropertyUids.length > 0) {
        // A linked property omitted from an otherwise complete generation is
        // not assumed deleted, but it is immediately unavailable for safety
        // decisions until Hostfully returns it again.
        await tx.update(hostfullyPropertiesTable).set({
          isActive: false,
          updatedAt: now,
        }).where(notInArray(hostfullyPropertiesTable.propertyUid, currentPropertyUids));
      }

      for (const set of reservationSets) {
        for (const reservation of set.reservations) {
          const safeRaw = {
            reservationUid: reservation.reservationUid,
            propertyUid: reservation.propertyUid,
            status: reservation.status,
            arrivalDate: reservation.arrivalDate,
            departureDate: reservation.departureDate,
            isBlocked: reservation.isBlocked,
            guestCount: reservation.guestCount,
          };
          await tx.insert(hostfullyReservationsTable).values({
            id: randomUUID(),
            reservationUid: reservation.reservationUid,
            propertyUid: reservation.propertyUid,
            status: reservation.status,
            arrivalAt: reservation.arrivalAt,
            departureAt: reservation.departureAt,
            arrivalDate: reservation.arrivalDate,
            departureDate: reservation.departureDate,
            isBlocked: reservation.isBlocked,
            guestCount: reservation.guestCount,
            rawJson: safeRaw,
            firstSeenAt: now,
            lastSeenAt: now,
          }).onConflictDoUpdate({
            target: hostfullyReservationsTable.reservationUid,
            set: {
              propertyUid: reservation.propertyUid,
              status: reservation.status,
              arrivalAt: reservation.arrivalAt,
              departureAt: reservation.departureAt,
              arrivalDate: reservation.arrivalDate,
              departureDate: reservation.departureDate,
              isBlocked: reservation.isBlocked,
              guestCount: reservation.guestCount,
              rawJson: safeRaw,
              lastSeenAt: now,
              updatedAt: now,
            },
          });
        }
        const currentReservationUids = set.reservations.map((reservation) => reservation.reservationUid);
        await tx.delete(hostfullyReservationsTable).where(
          currentReservationUids.length > 0
            ? and(
                eq(hostfullyReservationsTable.propertyUid, set.propertyUid),
                notInArray(hostfullyReservationsTable.reservationUid, currentReservationUids),
              )
            : eq(hostfullyReservationsTable.propertyUid, set.propertyUid),
        );
      }
      for (const review of reviews) {
        await tx.insert(hostfullyReviewsTable).values({
          id: randomUUID(),
          reviewUid: review.reviewUid,
          propertyUid: review.propertyUid,
          rating: review.rating,
          reviewDate: review.reviewDate,
          reviewText: review.reviewText,
          source: review.source,
          responseText: review.responseText,
          maintenanceMentioned: review.maintenanceMentioned,
          suggestedCategoryId: review.suggestedCategoryId,
          firstSeenAt: now,
          lastSeenAt: now,
        }).onConflictDoUpdate({
          target: hostfullyReviewsTable.reviewUid,
          set: {
            propertyUid: review.propertyUid,
            rating: review.rating,
            reviewDate: review.reviewDate,
            reviewText: review.reviewText,
            source: review.source,
            responseText: review.responseText,
            maintenanceMentioned: review.maintenanceMentioned,
            suggestedCategoryId: review.suggestedCategoryId,
            lastSeenAt: now,
            updatedAt: now,
          },
        });
      }
    let autoLinked = 0;
    let autoImported = 0;
    let autoAssigned = 0;
    try {
      const [localProperties, links] = await Promise.all([
        tx.select({ id: luchaPropertiesTable.id, name: luchaPropertiesTable.name })
          .from(luchaPropertiesTable),
        tx.select().from(hostfullyPropertyLinksTable),
      ]);
      const plan = planHostfullyPropertyImports(properties, localProperties, links);
      for (const link of plan.link) {
        const inserted = await tx.insert(hostfullyPropertyLinksTable).values({
          id: randomUUID(),
          luchaPropertyId: link.luchaPropertyId,
          hostfullyPropertyUid: link.hostfullyPropertyUid,
          matchSource: "auto_name",
          confidence: 1,
          matchedBy: "system",
        }).onConflictDoNothing().returning({ id: hostfullyPropertyLinksTable.id });
        if (inserted.length > 0) autoLinked += 1;
      }
      for (const created of plan.create) {
        const luchaPropertyId = randomUUID();
        await tx.insert(luchaPropertiesTable).values({
          id: luchaPropertyId,
          name: created.name,
          address: created.address,
          isActive: true,
          createdBy: "hostfully-sync",
        });
        const inserted = await tx.insert(hostfullyPropertyLinksTable).values({
          id: randomUUID(),
          luchaPropertyId,
          hostfullyPropertyUid: created.hostfullyPropertyUid,
          matchSource: "auto_import",
          confidence: 1,
          matchedBy: "system",
        }).onConflictDoNothing().returning({ id: hostfullyPropertyLinksTable.id });
        if (inserted.length > 0) autoImported += 1;
      }
      autoAssigned = await autoAssignHostfullyProperties(tx);
    } catch (matchError) {
      // Matching is advisory. A temporary matching failure must not turn a
      // complete operational snapshot into a failed/partial synchronization.
      logger.warn({ err: matchError }, "Hostfully sync completed but automatic property matching was deferred");
    }

    await tx.update(hostfullyIntegrationTable).set({
      syncStatus: "healthy",
      lastSyncCompletedAt: now,
      lastSuccessfulSyncAt: now,
      lastSyncError: null,
      lastSyncErrorCode: null,
      reviewSyncStatus: reviewSyncError ? "error" : "healthy",
      lastReviewSyncAt: reviewSyncError ? undefined : now,
      lastReviewSyncError: reviewSyncError,
    }).where(eq(hostfullyIntegrationTable.id, "singleton"));
    logger.info({ propertyCount: properties.length, reservationCount, reviewCount: reviews.length, autoLinked, autoImported, autoAssigned }, "Hostfully sync completed");
    return { properties: properties.length, reservations: reservationCount, reviews: reviews.length, autoLinked, autoImported, autoAssigned };
    });
  } catch (error) {
    const code = error instanceof HostfullyApiError ? error.code : "UNKNOWN";
    const message = error instanceof Error ? error.message : "Hostfully sync failed";
    await db.update(hostfullyIntegrationTable).set({
      syncStatus: "error",
      lastSyncCompletedAt: new Date(),
      lastSyncError: message.slice(0, 500),
      lastSyncErrorCode: code,
    }).where(eq(hostfullyIntegrationTable.id, "singleton"));
    logger.warn({ code }, "Hostfully sync failed; continuing with last-known-good data");
    throw error;
  }
}

export async function getHostfullyHealth() {
  await ensureIntegrationRow();
  const [[integration], properties, links, reviewCountRows] = await Promise.all([
    db.select().from(hostfullyIntegrationTable).where(eq(hostfullyIntegrationTable.id, "singleton")).limit(1),
    db.select({ propertyUid: hostfullyPropertiesTable.propertyUid }).from(hostfullyPropertiesTable),
    db.select({ propertyUid: hostfullyPropertyLinksTable.hostfullyPropertyUid }).from(hostfullyPropertyLinksTable),
    db.select({ count: sql<number>`count(*)::int` }).from(hostfullyReviewsTable),
  ]);
  const linked = new Set(links.map((item) => item.propertyUid));
  const config = getHostfullyRuntimeConfig();
  const configurationError = !config.configured
    ? { code: "NOT_CONFIGURED", message: "Hostfully API access is not configured" }
    : !config.agencyUid
      ? { code: "AGENCY_UID_NOT_CONFIGURED", message: "Hostfully Agency UID is not configured" }
      : null;
  return {
    configured: config.configured,
    agencyUidConfigured: Boolean(config.agencyUid),
    webhookConfigured: config.webhookConfigured,
    environment: config.apiBaseUrl.includes("sandbox") ? "sandbox" : "production",
    syncStatus: configurationError ? "not_configured" : integration?.syncStatus ?? "not_configured",
    lastSyncStartedAt: integration?.lastSyncStartedAt ?? null,
    lastSyncCompletedAt: integration?.lastSyncCompletedAt ?? null,
    lastSuccessfulSyncAt: integration?.lastSuccessfulSyncAt ?? null,
    lastSyncError: configurationError?.message ?? integration?.lastSyncError ?? null,
    lastSyncErrorCode: configurationError?.code ?? integration?.lastSyncErrorCode ?? null,
    lastWebhookAt: integration?.lastWebhookAt ?? null,
    propertyCount: properties.length,
    linkedPropertyCount: properties.filter((item) => linked.has(item.propertyUid)).length,
    unmatchedPropertyCount: properties.filter((item) => !linked.has(item.propertyUid)).length,
    reviewCount: Number(reviewCountRows[0]?.count ?? 0),
    reviewSyncStatus: integration?.reviewSyncStatus ?? "not_synced",
    lastReviewSyncAt: integration?.lastReviewSyncAt ?? null,
    lastReviewSyncError: integration?.lastReviewSyncError ?? null,
  };
}

export async function getOperationalContexts(
  luchaPropertyIds: string[],
  now = new Date(),
): Promise<Map<string, OperationalContext>> {
  const result = new Map<string, OperationalContext>();
  if (luchaPropertyIds.length === 0) return result;
  const [links, integrationRows] = await Promise.all([
    db.select({
      luchaPropertyId: hostfullyPropertyLinksTable.luchaPropertyId,
      propertyUid: hostfullyPropertyLinksTable.hostfullyPropertyUid,
      timezone: hostfullyPropertiesTable.timezone,
      isActive: hostfullyPropertiesTable.isActive,
      propertyLastSeenAt: hostfullyPropertiesTable.lastSeenAt,
    })
      .from(hostfullyPropertyLinksTable)
      .innerJoin(hostfullyPropertiesTable, eq(hostfullyPropertyLinksTable.hostfullyPropertyUid, hostfullyPropertiesTable.propertyUid))
      .where(inArray(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertyIds)),
    db.select({ lastSuccessfulSyncAt: hostfullyIntegrationTable.lastSuccessfulSyncAt })
      .from(hostfullyIntegrationTable)
      .where(eq(hostfullyIntegrationTable.id, "singleton"))
      .limit(1),
  ]);
  const propertyUids = links.map((link) => link.propertyUid);
  const reservations = propertyUids.length > 0
    ? await db.select().from(hostfullyReservationsTable).where(inArray(hostfullyReservationsTable.propertyUid, propertyUids))
    : [];
  const lastSuccessfulSyncAt = integrationRows[0]?.lastSuccessfulSyncAt ?? null;

  for (const link of links) {
    if (!isHostfullyPropertyCurrentGeneration(
      link.isActive,
      link.propertyLastSeenAt,
      lastSuccessfulSyncAt,
    )) {
      result.set(link.luchaPropertyId, {
        status: "unknown",
        statusLabel: "Hostfully status unavailable",
        occupancy: "unknown",
        guestInHouse: false,
        checkInToday: false,
        checkOutToday: false,
        sameDayTurnover: false,
        serviceWindow: null,
        nextArrivalDate: null,
        nextDepartureDate: null,
        lastUpdatedAt: link.propertyLastSeenAt.toISOString(),
        isStale: true,
        source: "hostfully",
        contextVersion: null,
      });
      continue;
    }
    const propertyReservations = reservations
      .filter((reservation) => reservation.propertyUid === link.propertyUid)
      .map((reservation) => ({
        reservationUid: reservation.reservationUid,
        status: reservation.status,
        arrivalDate: reservation.arrivalDate,
        departureDate: reservation.departureDate,
        arrivalAt: reservation.arrivalAt,
        departureAt: reservation.departureAt,
        isBlocked: reservation.isBlocked,
      }));
    result.set(link.luchaPropertyId, calculateOperationalStatus(propertyReservations, {
      now,
      timezone: link.timezone,
      lastUpdatedAt: link.propertyLastSeenAt,
    }));
  }

  for (const luchaPropertyId of luchaPropertyIds) {
    if (!result.has(luchaPropertyId)) {
      result.set(luchaPropertyId, {
        status: "unknown",
        statusLabel: "Not linked to Hostfully",
        occupancy: "unknown",
        guestInHouse: false,
        checkInToday: false,
        checkOutToday: false,
        sameDayTurnover: false,
        serviceWindow: null,
        nextArrivalDate: null,
        nextDepartureDate: null,
        lastUpdatedAt: lastSuccessfulSyncAt?.toISOString() ?? null,
        isStale: true,
        source: "unmatched",
        contextVersion: null,
      });
    }
  }
  return result;
}

export function webhookEventId(payload: JsonRecord, headerId?: string): string {
  return headerId?.trim()
    || createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function guestInHouseAuthorizationAction(contextVersion: string): string {
  return `guest_in_house_authorized:${contextVersion}`;
}

export function isHostfullyPropertyCurrentGeneration(
  isActive: boolean,
  propertyLastSeenAt: Date,
  lastSuccessfulSyncAt: Date | null,
): boolean {
  return isActive
    && (!lastSuccessfulSyncAt || propertyLastSeenAt.getTime() >= lastSuccessfulSyncAt.getTime());
}

let scheduledSyncRunning = false;

/** Starts a lightweight reconciliation loop after startup migrations succeed. */
export function startHostfullySyncJob(): void {
  const config = getHostfullyRuntimeConfig();
  if (!config.configured || !config.agencyUid) {
    logger.info("Hostfully sync job disabled: integration is not configured");
    return;
  }
  const intervalMs = Math.max(
    5 * 60 * 1000,
    Number(process.env.HOSTFULLY_SYNC_INTERVAL_MS ?? 30 * 60 * 1000),
  );
  const run = async () => {
    if (scheduledSyncRunning) return;
    scheduledSyncRunning = true;
    try {
      await syncHostfully();
    } catch {
      // syncHostfully records a redacted health error and preserves cached data.
    } finally {
      scheduledSyncRunning = false;
    }
  };
  const initial = setTimeout(() => void run(), 10_000);
  const interval = setInterval(() => void run(), intervalMs);
  initial.unref();
  interval.unref();
  logger.info({ intervalMs }, "Hostfully reconciliation job started");
}
