import { type Request, type Response, type NextFunction } from "express";
import { createHmac } from "crypto";

const JWT_SECRET = process.env.JWT_SECRET ?? process.env.SESSION_SECRET ?? "hasi-dev-secret-change-in-production";

// Simple JWT implementation without external deps
function base64urlEncode(str: string): string {
  return Buffer.from(str).toString("base64url");
}

function base64urlDecode(str: string): string {
  return Buffer.from(str, "base64url").toString("utf8");
}

export interface JwtPayload {
  sub: string; // userId or accountId
  role: "admin" | "staff" | "provider" | "customer";
  email: string;
  providerId?: string;
  iat: number;
  exp: number;
}

export function signToken(payload: Omit<JwtPayload, "iat" | "exp">, expiresInSeconds = 7 * 24 * 3600): string {
  const header = base64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64urlEncode(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSeconds }));
  const sig = createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
    if (sig !== expectedSig) return null;
    const payload = JSON.parse(base64urlDecode(body)) as JwtPayload;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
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
export function requireAuth(...roles: Array<"admin" | "staff" | "provider" | "customer">) {
  return (req: Request, res: Response, next: NextFunction): void => {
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
    if (roles.length > 0 && !roles.includes(payload.role)) {
      res.status(403).json({ error: "Insufficient permissions" });
      return;
    }
    (req as AuthenticatedRequest).auth = payload;
    next();
  };
}

export interface AuthenticatedRequest extends Request {
  auth: JwtPayload;
}
