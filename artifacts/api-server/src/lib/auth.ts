import { type Request, type Response, type NextFunction } from "express";
import { createHmac } from "crypto";
import { db, orgAccountsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const JWT_SECRET = process.env.JWT_SECRET ?? process.env.SESSION_SECRET ?? "hasi-dev-secret-change-in-production";

// Simple JWT implementation without external deps
function base64urlEncode(str: string): string {
  return Buffer.from(str).toString("base64url");
}

function base64urlDecode(str: string): string {
  return Buffer.from(str, "base64url").toString("utf8");
}

/**
 * Restricted token scopes. A scoped token authenticates as its role but may only
 * call the endpoints allow-listed for that scope (see SCOPE_ALLOWLIST).
 *  - direct_quick: minted from a provider's Hasi Direct quick-log link; lets the
 *    provider log a finished job (create → start → complete) for ONE organization
 *    without a full portal session.
 */
export type TokenScope = "direct_quick";

export interface JwtPayload {
  sub: string; // userId or accountId
  role: "admin" | "staff" | "provider" | "customer" | "org_user";
  email: string;
  providerId?: string;
  orgId?: string;
  orgRole?: string; // 'manager' | 'agent'
  scope?: TokenScope;
  iat: number;
  exp: number;
}

const SCOPE_ALLOWLIST: Record<TokenScope, Array<{ method: string; pattern: RegExp }>> = {
  direct_quick: [
    { method: "GET", pattern: /^\/provider\/direct\/quick\/context$/ },
    { method: "GET", pattern: /^\/provider\/direct\/properties(\/search)?$/ },
    { method: "POST", pattern: /^\/provider\/direct\/uploads\/request-url$/ },
    { method: "POST", pattern: /^\/provider\/direct\/receipts\/upload-url$/ },
    { method: "POST", pattern: /^\/provider\/direct\/assignments\/create$/ },
    { method: "POST", pattern: /^\/provider\/direct\/assignments\/[^/]+\/(start|complete)$/ },
  ],
};

export function isScopeAllowed(scope: TokenScope, req: Request): boolean {
  const path = (req.originalUrl ?? req.url).split("?")[0].replace(/^\/api(?=\/)/, "");
  return (SCOPE_ALLOWLIST[scope] ?? []).some(rule => rule.method === req.method && rule.pattern.test(path));
}

export function signToken(payload: Omit<JwtPayload, "iat" | "exp">, expiresInSeconds = 7 * 24 * 3600): string {
  const header = base64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64urlEncode(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSeconds }));
  const sig = createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

/**
 * Verify a session JWT. Scoped (restricted) tokens are rejected unless the caller
 * opts in with `allowScoped` — only requireAuth does, since it also enforces the
 * scope's endpoint allow-list. Every other caller therefore only ever sees full sessions.
 */
export function verifyToken(token: string, options: { allowScoped?: boolean } = {}): JwtPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
    if (sig !== expectedSig) return null;
    const payload = JSON.parse(base64urlDecode(body)) as JwtPayload;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.scope && !options.allowScoped) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return null;
}

// Middleware factories
export function requireAuth(...roles: Array<"admin" | "staff" | "provider" | "customer" | "org_user">) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const payload = verifyToken(token, { allowScoped: true });
    if (!payload) {
      res.status(401).json({ error: "Invalid or expired token" });
      return;
    }
    if (roles.length > 0 && !roles.includes(payload.role)) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    if (payload.scope && !isScopeAllowed(payload.scope, req)) {
      res.status(403).json({ error: "This link only allows logging finished Hasi Direct jobs. Sign in to the provider portal for anything else." });
      return;
    }
    (req as AuthenticatedRequest).auth = payload;
    next();
  };
}

export interface AuthenticatedRequest extends Request {
  auth: JwtPayload;
}

/**
 * Middleware that requires a valid org_user JWT AND rechecks the account's
 * current state in the database on every request. This ensures that:
 *   - Deactivated accounts (isActive=false) are rejected immediately, even
 *     if a valid JWT was issued before deactivation.
 *   - The token's orgId still matches the account's current org binding.
 *
 * Optionally restricts to a specific orgRole ('manager' | 'agent').
 * Stores the verified payload in req.auth.
 */
export function requireOrgAuth(orgRole?: "manager" | "agent") {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const payload = verifyToken(token);
    if (!payload) {
      res.status(401).json({ error: "Invalid or expired token" });
      return;
    }
    if (payload.role !== "org_user") {
      res.status(403).json({ error: "Org user authentication required" });
      return;
    }
    if (orgRole && payload.orgRole !== orgRole) {
      res.status(403).json({ error: "Insufficient org permissions" });
      return;
    }

    // Recheck current account state — JWT alone is not sufficient because
    // admins can deactivate accounts or change org membership at any time.
    const [account] = await db
      .select({
        isActive: orgAccountsTable.isActive,
        orgId: orgAccountsTable.orgId,
        role: orgAccountsTable.role,
      })
      .from(orgAccountsTable)
      .where(eq(orgAccountsTable.id, payload.sub))
      .limit(1);

    if (!account) {
      res.status(401).json({ error: "Account not found" });
      return;
    }
    if (!account.isActive) {
      res.status(403).json({ error: "Account has been deactivated" });
      return;
    }
    // Verify the token's orgId still matches the account's current org binding
    if (account.orgId !== payload.orgId) {
      res.status(403).json({ error: "Org membership has changed — please log in again" });
      return;
    }
    // Verify the role restriction against current DB role (not just token claim)
    if (orgRole && account.role !== orgRole) {
      res.status(403).json({ error: "Insufficient org permissions" });
      return;
    }

    (req as AuthenticatedRequest).auth = payload;
    next();
  };
}
