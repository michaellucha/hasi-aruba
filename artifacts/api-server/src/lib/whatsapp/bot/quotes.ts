/**
 * Quotes for the customer on WhatsApp. Reads the same comparison data as the website
 * (GET /api/requests/comparison/:token, providers anonymous until chosen) and chooses through
 * POST /comparison/:token/select (quotes) or /accept-inspection (inspection offers).
 */
import { db, customerRequestsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { sendButtons, sendList, sendText } from "../cloudApi";
import { callApi } from "../internalApi";
import { normalizeWaId } from "../config";
import { ownsRequest, type Contact } from "./contacts";
import { t, type Lang } from "./messages";
import { money, publicUrl } from "./util";

type Option = {
  responseId: string; providerName: string; responseType: string;
  totalClientPrice: number | null; inspectionType: string | null; inspectionFee: number | null;
  earliestAvailability: string | null; estimatedDuration: string | null; whatsIncluded: string | null;
  providerNotes: string | null; inspectionNotes: string | null; averageRating: number | null; reviewCount: number;
  completedJobs: number; lineItems: Array<{ type?: string; description?: string; amountAwg?: number }>;
  badges: Record<string, boolean | null | undefined>;
};
type Comparison = { requestNumber: string; isPublished: boolean; options: Option[]; requestStatus: string; selectedProvider: { providerName: string } | null };

/** The request, only when it belongs to this WhatsApp number. */
export async function ownRequest(c: Contact, requestId: string) {
  const [r] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId)).limit(1);
  if (!r || !(await ownsRequest(c.waId, r.id))) return null;
  return r;
}

async function comparison(token: string): Promise<Comparison | null> {
  const res = await callApi<Comparison>("GET", `/requests/comparison/${encodeURIComponent(token)}`);
  return res.ok ? res.data : null;
}

const choosable = (o: Option) => o.responseType === "quote" || o.responseType === "inspection";

function feeLabel(lang: Lang, o: Option): string {
  if (o.inspectionType === "free" || !o.inspectionFee) return t(lang, "quotes.free");
  return `AWG ${money(Number(o.inspectionFee))}${o.inspectionType === "deducted" ? (lang === "es" ? " (se descuenta)" : " (deducted)") : ""}`;
}

function ratingLabel(lang: Lang, o: Option): string {
  return o.averageRating ? `★${o.averageRating} (${o.reviewCount})` : t(lang, "quotes.no_rating");
}

function badges(lang: Lang, o: Option): string {
  const b: string[] = [];
  if (o.badges["identityVerified"]) b.push(lang === "es" ? "ID verificada" : "ID verified");
  if (o.badges["businessRegVerified"]) b.push(lang === "es" ? "empresa registrada" : "registered business");
  if (o.badges["hasiPreferred"]) b.push("Hasi Preferred");
  // No verification badges: show the track record (the rating line already says "new on Hasi").
  return b.length ? b.join(" · ") : `${o.completedJobs} ${lang === "es" ? "trabajos hechos" : "jobs done"}`;
}

/** Send the list of options for one request (or say there are none yet). */
export async function sendQuotes(c: Contact, requestId: string): Promise<void> {
  const req = await ownRequest(c, requestId);
  if (!req) return;
  const lang = c.language;
  const cmp = req.comparisonToken ? await comparison(req.comparisonToken) : null;
  const options = (cmp?.options ?? []).filter(choosable);
  if (!cmp?.isPublished || options.length === 0) {
    return void sendText(c.waId, t(lang, "quotes.none", { requestNumber: req.requestNumber }));
  }
  if (cmp.selectedProvider) {
    return void sendText(c.waId, t(lang, "quotes.already_chosen", { requestNumber: req.requestNumber }));
  }
  await sendList(c.waId, t(lang, "quotes.ready", { requestNumber: req.requestNumber, count: options.length }), t(lang, "quotes.button"), [{
    rows: options.slice(0, 10).map((o) => ({
      id: `cq:${requestId}:${o.responseId}`,
      title: `${o.providerName} · ${o.responseType === "quote" ? t(lang, "quotes.row_quote", { price: money(Number(o.totalClientPrice ?? 0)) }) : t(lang, "quotes.row_inspection", { fee: feeLabel(lang, o) })}`,
      description: t(lang, "quotes.row_desc", { when: o.earliestAvailability ?? "—", rating: ratingLabel(lang, o), jobs: o.completedJobs }),
    })),
  }], { header: "Hasi Aruba" });
}

async function findOption(c: Contact, requestId: string, responseId: string) {
  const req = await ownRequest(c, requestId);
  if (!req?.comparisonToken) return null;
  const cmp = await comparison(req.comparisonToken);
  const o = cmp?.options.find((x) => x.responseId === responseId && choosable(x));
  return o && cmp ? { req, cmp, o } : null;
}

/** Handle quote taps: cq:list:<req>, cq:<req>:<resp>, cs:<req>:<resp>, cy:<req>:<resp>. */
export async function handleQuoteTap(c: Contact, rid: string): Promise<boolean> {
  const lang = c.language;
  let m = /^cq:list:([A-Za-z0-9_-]+)$/.exec(rid);
  if (m) { await sendQuotes(c, m[1]); return true; }

  m = /^(cq|cs|cy):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/.exec(rid);
  if (!m) return false;
  const found = await findOption(c, m[2], m[3]);
  if (!found) { await sendText(c.waId, t(lang, "job.not_yours")); return true; }
  const { req, cmp, o } = found;
  const link = `${await publicUrl()}/comparison/${req.comparisonToken}`;
  if (cmp.selectedProvider) { await sendText(c.waId, t(lang, "quotes.already_chosen", { requestNumber: req.requestNumber })); return true; }

  const what = o.responseType === "quote" ? `AWG ${money(Number(o.totalClientPrice ?? 0))}` : t(lang, "quotes.row_inspection", { fee: feeLabel(lang, o) });

  if (m[1] === "cq") {
    const lines = (o.lineItems ?? []).map((li) => `• ${li.description ?? li.type ?? ""}: AWG ${money(Number(li.amountAwg ?? 0))}`).join("\n");
    const body = o.responseType === "quote"
      ? t(lang, "quotes.detail_quote", {
          provider: o.providerName, badges: badges(lang, o), price: money(Number(o.totalClientPrice ?? 0)), lines,
          when: o.earliestAvailability ?? "—", duration: o.estimatedDuration ? ` · ${o.estimatedDuration}` : "",
          included: o.whatsIncluded ? `✔ ${o.whatsIncluded}\n` : "", notes: o.providerNotes ? `“${o.providerNotes.slice(0, 300)}”\n` : "",
          rating: ratingLabel(lang, o),
        })
      : t(lang, "quotes.detail_inspection", {
          provider: o.providerName, badges: badges(lang, o), fee: feeLabel(lang, o),
          notes: o.inspectionNotes ? `“${o.inspectionNotes.slice(0, 300)}”\n` : "", rating: ratingLabel(lang, o),
        });
    await sendButtons(c.waId, body, [
      { id: `cs:${req.id}:${o.responseId}`, title: t(lang, o.responseType === "quote" ? "quotes.btn_choose" : "quotes.btn_accept_inspection") },
      { id: `cq:list:${req.id}`, title: t(lang, "quotes.btn_others") },
    ]);
    return true;
  }

  if (m[1] === "cs") {
    await sendButtons(c.waId, t(lang, "quotes.confirm", { provider: o.providerName, what }), [
      { id: `cy:${req.id}:${o.responseId}`, title: t(lang, "quotes.btn_yes") },
      { id: `cq:list:${req.id}`, title: t(lang, "quotes.btn_back") },
    ]);
    return true;
  }

  // cy: choose for real, through the website's own endpoint.
  const path = o.responseType === "quote" ? "select" : "accept-inspection";
  const res = await callApi<{ error?: string }>("POST", `/requests/comparison/${encodeURIComponent(req.comparisonToken!)}/${path}`, { body: { responseId: o.responseId } });
  if (res.status === 409) { await sendText(c.waId, t(lang, "quotes.already_chosen", { requestNumber: req.requestNumber })); return true; }
  if (!res.ok) { await sendText(c.waId, t(lang, "quotes.failed", { reason: res.data.error ?? `HTTP ${res.status}`, link })); return true; }
  const after = await comparison(req.comparisonToken!);
  const provider = after?.selectedProvider?.providerName ?? after?.options.find((x) => x.responseId === o.responseId)?.providerName ?? o.providerName;
  await sendText(c.waId, t(lang, o.responseType === "quote" ? "quotes.chosen" : "quotes.inspection_booked", { provider, requestNumber: req.requestNumber }));
  return true;
}
