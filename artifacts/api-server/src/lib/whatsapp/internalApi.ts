/**
 * The WhatsApp bot uses Hasi's own HTTP endpoints (the same ones the website calls), over the
 * loopback interface. That way every validation, fee rule, email, notification and audit entry
 * stays exactly as it is for the website: WhatsApp is only another way in.
 */
import { signToken } from "../auth";
import { whatsappFetch } from "./cloudApi";

let baseOverride: string | null = null;

/** Tests point the bot at a server started on a random port. */
export function setInternalApiBase(url: string | null): void { baseOverride = url; }

function base(): string {
  if (baseOverride) return baseOverride;
  const port = process.env["PORT"];
  if (!port) throw new Error("PORT is not set; the WhatsApp bot cannot reach the API");
  return `http://127.0.0.1:${port}`;
}

export type ApiResult<T = Record<string, unknown>> = { ok: boolean; status: number; data: T };

export async function callApi<T = Record<string, unknown>>(
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  opts: { body?: unknown; bearer?: string; guestToken?: string } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { "x-hasi-channel": "whatsapp" };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.bearer) headers["authorization"] = `Bearer ${opts.bearer}`;
  if (opts.guestToken) headers["x-guest-token"] = opts.guestToken;
  const r = await whatsappFetch()(`${base()}/api${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(30e3),
  });
  const data = (await r.json().catch(() => ({}))) as T;
  return { ok: r.ok, status: r.status, data };
}

/** A 10-minute provider session for one bot action, shaped like the provider portal's login token. */
export function providerBearer(p: { accountId: string; email: string; providerId: string }): string {
  return signToken({ sub: p.accountId, role: "provider", email: p.email, providerId: p.providerId }, 600);
}

/** Upload one photo or video the way the website does, and return its server-issued upload token id. */
export async function uploadRequestMedia(bytes: Buffer, mimeType: string, name: string): Promise<string | null> {
  const slot = await callApi<{ uploadURL?: string; uploadTokenId?: string; error?: string }>("POST", "/storage/uploads/request-url", {
    body: { name, size: bytes.length, contentType: mimeType },
  });
  if (!slot.ok || !slot.data.uploadURL || !slot.data.uploadTokenId) return null;
  const put = await whatsappFetch()(slot.data.uploadURL, {
    method: "PUT",
    headers: { "content-type": mimeType },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(60e3),
  });
  return put.ok ? slot.data.uploadTokenId : null;
}
