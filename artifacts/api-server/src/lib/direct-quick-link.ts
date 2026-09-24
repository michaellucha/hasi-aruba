/**
 * Hasi Direct quick-log links.
 *
 * A quick link is a long-lived secret URL, issued by an admin for ONE provider and
 * ONE client organization, that opens a single-screen "log a finished job" page —
 * no portal login. Opening the link exchanges it for a short-lived, scope-restricted
 * provider JWT (scope "direct_quick", see lib/auth.ts) which can only create,
 * start and complete Direct assignments for that organization.
 *
 * Links live in the existing `secure_tokens` table (entityType "direct_quick_link",
 * entityId "<providerId>:<orgId>"). Revoking deletes the row; the short-lived JWTs
 * already minted from it expire on their own within QUICK_SESSION_TTL_SECONDS.
 */
import { randomInt } from "crypto";
import { and, eq } from "drizzle-orm";
import { db, secureTokensTable } from "@workspace/db";
import { generateId } from "./tokens";

export const QUICK_LINK_ENTITY_TYPE = "direct_quick_link";
export const QUICK_LINK_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const QUICK_SESSION_TTL_SECONDS = 12 * 60 * 60;

/** Unambiguous lowercase alphabet — no o/0, l/1/i, so a link can be read aloud. */
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 12; // ~59 bits of entropy

/**
 * "Coolair Solution and Cleaning services" → "coolair-solution".
 * Keeps whole words only, so a link never breaks mid-word.
 */
const SLUG_MAX_LENGTH = 18;

function nameSlug(name: string): string {
  const words = name.toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words.length === 0) return "";

  let slug = words[0].slice(0, SLUG_MAX_LENGTH);
  for (const word of words.slice(1)) {
    if (slug.length + 1 + word.length > SLUG_MAX_LENGTH) break;
    slug += `-${word}`;
  }
  return slug;
}

function randomCode(): string {
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** Readable but unguessable: "hilduard-croes-x7k2m9q4t8vb". */
function buildToken(nameHint: string): string {
  const slug = nameSlug(nameHint);
  return slug ? `${slug}-${randomCode()}` : randomCode();
}

export interface QuickLink {
  id: string;
  token: string;
  url: string;
  providerId: string;
  organizationId: string;
  createdAt: Date;
  expiresAt: Date | null;
}

function entityId(providerId: string, organizationId: string): string {
  return `${providerId}:${organizationId}`;
}

export function parseQuickLinkEntityId(value: string): { providerId: string; organizationId: string } | null {
  const idx = value.indexOf(":");
  if (idx <= 0 || idx === value.length - 1) return null;
  return { providerId: value.slice(0, idx), organizationId: value.slice(idx + 1) };
}

export function quickLinkUrl(token: string): string {
  const appUrl = (process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com").replace(/\/$/, "");
  return `${appUrl}/quick/${token}`;
}

function toQuickLink(row: typeof secureTokensTable.$inferSelect): QuickLink | null {
  const parsed = parseQuickLinkEntityId(row.entityId);
  if (!parsed) return null;
  return {
    id: row.id,
    token: row.token,
    url: quickLinkUrl(row.token),
    providerId: parsed.providerId,
    organizationId: parsed.organizationId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

export async function findQuickLink(providerId: string, organizationId: string): Promise<QuickLink | null> {
  const [row] = await db.select().from(secureTokensTable)
    .where(and(
      eq(secureTokensTable.entityType, QUICK_LINK_ENTITY_TYPE),
      eq(secureTokensTable.entityId, entityId(providerId, organizationId)),
    ))
    .limit(1);
  return row ? toQuickLink(row) : null;
}

/** Issue a fresh link, replacing any existing one for the same provider + organization. */
export async function issueQuickLink(providerId: string, organizationId: string, nameHint = ""): Promise<QuickLink> {
  const token = buildToken(nameHint);
  const row = await db.transaction(async (tx) => {
    await tx.delete(secureTokensTable).where(and(
      eq(secureTokensTable.entityType, QUICK_LINK_ENTITY_TYPE),
      eq(secureTokensTable.entityId, entityId(providerId, organizationId)),
    ));
    const [inserted] = await tx.insert(secureTokensTable).values({
      id: generateId(),
      token,
      entityType: QUICK_LINK_ENTITY_TYPE,
      entityId: entityId(providerId, organizationId),
      expiresAt: new Date(Date.now() + QUICK_LINK_TTL_MS),
    }).returning();
    return inserted;
  });
  return toQuickLink(row)!;
}

export async function revokeQuickLink(providerId: string, organizationId: string): Promise<boolean> {
  const deleted = await db.delete(secureTokensTable).where(and(
    eq(secureTokensTable.entityType, QUICK_LINK_ENTITY_TYPE),
    eq(secureTokensTable.entityId, entityId(providerId, organizationId)),
  )).returning({ id: secureTokensTable.id });
  return deleted.length > 0;
}

/** Resolve a raw link token to its provider + organization, or null if unknown/expired. */
export async function resolveQuickLinkToken(token: string): Promise<QuickLink | null> {
  // Cheap shape check only — the token is matched exactly against the stored row.
  // Accepts both the readable "<name>-<code>" form and older all-hex links.
  if (!/^[a-z0-9][a-z0-9-]{6,63}$/.test(token)) return null;
  const [row] = await db.select().from(secureTokensTable)
    .where(and(
      eq(secureTokensTable.token, token),
      eq(secureTokensTable.entityType, QUICK_LINK_ENTITY_TYPE),
    ))
    .limit(1);
  if (!row) return null;
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) return null;
  return toQuickLink(row);
}
