import {
  db,
  directAssignmentsTable,
  hostfullyPropertyLinksTable,
  hostfullyReviewsTable,
  luchaPropertiesTable,
} from "@workspace/db";
import { and, desc, eq, gte, inArray, isNull, isNotNull, lt, lte, or, sql } from "drizzle-orm";

export type HostfullyReviewFilter =
  | "all"
  | "5"
  | "4"
  | "3_or_lower"
  | "needs_attention"
  | "maintenance";

export type HostfullyReviewHandledFilter = "all" | "handled" | "unhandled";

export interface HostfullyReviewQueryOptions {
  allowedPropertyIds?: string[];
  propertyId?: string;
  filter?: HostfullyReviewFilter;
  source?: string;
  handled?: HostfullyReviewHandledFilter;
  dateFrom?: Date;
  dateToExclusive?: Date;
  limit?: number;
}

export function parseReviewDateBoundary(value: unknown, endOfDay = false): Date | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  if (parsed.toISOString().slice(0, 10) !== value) return undefined;
  if (endOfDay) parsed.setUTCDate(parsed.getUTCDate() + 1);
  return parsed;
}

export async function organizationPropertyIds(orgId: string): Promise<string[]> {
  const rows = await db.selectDistinct({ id: directAssignmentsTable.luchaPropertyId })
    .from(directAssignmentsTable)
    .where(and(
      eq(directAssignmentsTable.clientOrgId, orgId),
      sql`${directAssignmentsTable.luchaPropertyId} IS NOT NULL`,
    ));
  return rows.map((row) => row.id).filter((id): id is string => Boolean(id));
}

function filterCondition(filter: HostfullyReviewFilter) {
  if (filter === "5") return sql`${hostfullyReviewsTable.rating} >= 4.5`;
  if (filter === "4") return and(
    sql`${hostfullyReviewsTable.rating} >= 3.5`,
    sql`${hostfullyReviewsTable.rating} < 4.5`,
  );
  if (filter === "3_or_lower") return lte(hostfullyReviewsTable.rating, 3);
  if (filter === "maintenance") return eq(hostfullyReviewsTable.maintenanceMentioned, true);
  if (filter === "needs_attention") return and(
    isNull(hostfullyReviewsTable.handledAt),
    or(
      lte(hostfullyReviewsTable.rating, 3),
      eq(hostfullyReviewsTable.maintenanceMentioned, true),
    ),
  );
  return undefined;
}

export async function listSafeHostfullyReviews(options: HostfullyReviewQueryOptions) {
  const conditions = [];
  if (options.allowedPropertyIds) {
    if (options.allowedPropertyIds.length === 0) return [];
    conditions.push(inArray(hostfullyPropertyLinksTable.luchaPropertyId, options.allowedPropertyIds));
  }
  if (options.propertyId) conditions.push(eq(hostfullyPropertyLinksTable.luchaPropertyId, options.propertyId));
  if (options.source === "__missing__") {
    conditions.push(isNull(hostfullyReviewsTable.source));
  } else if (options.source) {
    conditions.push(eq(hostfullyReviewsTable.source, options.source));
  }
  if (options.handled === "handled") {
    conditions.push(isNotNull(hostfullyReviewsTable.handledAt));
  } else if (options.handled === "unhandled") {
    conditions.push(isNull(hostfullyReviewsTable.handledAt));
  }
  if (options.dateFrom) conditions.push(gte(hostfullyReviewsTable.reviewDate, options.dateFrom));
  if (options.dateToExclusive) conditions.push(lt(hostfullyReviewsTable.reviewDate, options.dateToExclusive));
  const selectedFilter = filterCondition(options.filter ?? "all");
  if (selectedFilter) conditions.push(selectedFilter);

  return db.select({
    id: hostfullyReviewsTable.id,
    propertyId: luchaPropertiesTable.id,
    propertyName: luchaPropertiesTable.name,
    rating: hostfullyReviewsTable.rating,
    reviewDate: hostfullyReviewsTable.reviewDate,
    reviewText: hostfullyReviewsTable.reviewText,
    source: hostfullyReviewsTable.source,
    responseText: hostfullyReviewsTable.responseText,
    maintenanceMentioned: hostfullyReviewsTable.maintenanceMentioned,
    suggestedCategoryId: hostfullyReviewsTable.suggestedCategoryId,
    handledAt: hostfullyReviewsTable.handledAt,
    handledByRole: hostfullyReviewsTable.handledByRole,
  })
    .from(hostfullyReviewsTable)
    .innerJoin(
      hostfullyPropertyLinksTable,
      eq(hostfullyReviewsTable.propertyUid, hostfullyPropertyLinksTable.hostfullyPropertyUid),
    )
    .innerJoin(
      luchaPropertiesTable,
      eq(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertiesTable.id),
    )
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(hostfullyReviewsTable.reviewDate))
    .limit(Math.min(5000, Math.max(1, options.limit ?? 100)));
}

export function summarizeSafeHostfullyReviews(
  reviews: Awaited<ReturnType<typeof listSafeHostfullyReviews>>,
) {
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const total = reviews.length;
  return {
    averageRating: total
      ? Number((reviews.reduce((sum, review) => sum + review.rating, 0) / total).toFixed(1))
      : null,
    total,
    new: reviews.filter((review) => review.reviewDate.getTime() >= weekAgo).length,
    lowRating: reviews.filter((review) => review.rating <= 3).length,
    needsAttention: reviews.filter((review) =>
      !review.handledAt && (review.rating <= 3 || review.maintenanceMentioned)).length,
    maintenanceMentioned: reviews.filter((review) => review.maintenanceMentioned).length,
    latestAt: reviews[0]?.reviewDate ?? null,
  };
}

export async function markHostfullyReviewHandled(options: {
  reviewId: string;
  allowedPropertyIds?: string[];
  handledBy: string;
  handledByRole: "admin" | "org_user";
}) {
  const authorizationConditions = [eq(hostfullyReviewsTable.id, options.reviewId)];
  if (options.allowedPropertyIds) {
    if (options.allowedPropertyIds.length === 0) return null;
    authorizationConditions.push(
      inArray(hostfullyPropertyLinksTable.luchaPropertyId, options.allowedPropertyIds),
    );
  }
  const [accessible] = await db.select({ id: hostfullyReviewsTable.id })
    .from(hostfullyReviewsTable)
    .leftJoin(
      hostfullyPropertyLinksTable,
      eq(hostfullyPropertyLinksTable.hostfullyPropertyUid, hostfullyReviewsTable.propertyUid),
    )
    .where(and(...authorizationConditions))
    .limit(1);
  if (!accessible) return null;
  const [updated] = await db.update(hostfullyReviewsTable).set({
    handledAt: new Date(),
    handledBy: options.handledBy,
    handledByRole: options.handledByRole,
  }).where(eq(hostfullyReviewsTable.id, options.reviewId)).returning({
    id: hostfullyReviewsTable.id,
    handledAt: hostfullyReviewsTable.handledAt,
    handledByRole: hostfullyReviewsTable.handledByRole,
  });
  return updated ?? null;
}