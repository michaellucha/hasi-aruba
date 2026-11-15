/**
 * Who may use an upload token. Tokens from the generic upload routes have no issuer; tokens from
 * portal-specific routes record who asked for them (e.g. a provider's Direct upload). A token issued
 * to someone else is never this caller's file.
 */
export type TokenIssuer = { issuerType: string | null; issuerId: string | null };
export type Caller = { type: "provider" | "org_user" | "admin"; id: string };

export function tokenUsableBy(token: TokenIssuer, caller: Caller): boolean {
  if (!token.issuerType) return true;
  return token.issuerType === caller.type && token.issuerId === caller.id;
}

/** Fresh = not yet used and not expired. */
export function tokenFresh(token: { usedAt: Date | null; expiresAt: Date }, now = new Date()): boolean {
  return !token.usedAt && token.expiresAt > now;
}
