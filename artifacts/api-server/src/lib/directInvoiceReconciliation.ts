/**
 * Shared financial rules for Hasi Direct invoices.
 *
 * The approved job amount covers labour plus the completion-breakdown materials.
 * Material receipts are additional, evidenced costs. They are added exactly once
 * and are locked to the invoice when it is finalized.
 */

export const DIRECT_INVOICE_OPEN_STATUSES = [
  "draft",
  "finalizing",
  "finalized",
  "downloaded",
  "provider_marked_sent",
] as const;

export const DIRECT_INVOICE_TERMINAL_STATUSES = ["paid", "corrected"] as const;
/** Invoice statuses the organization may see (finalized and beyond; never draft/finalizing/cancelled). */
export const DIRECT_INVOICE_ORG_VISIBLE_STATUSES: string[] = ["finalized", "downloaded", "provider_marked_sent", "paid", "corrected"];
export const DIRECT_INVOICE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDirectInvoiceDateRange(
  fromDate: unknown,
  toDate: unknown,
): fromDate is string {
  return typeof fromDate === "string"
    && typeof toDate === "string"
    && DIRECT_INVOICE_DATE_PATTERN.test(fromDate)
    && DIRECT_INVOICE_DATE_PATTERN.test(toDate)
    && fromDate <= toDate;
}

export function getDirectInvoicePeriodBounds(
  periodStartDate: string | null | undefined,
  periodEndDate: string | null | undefined,
  billingPeriod: string | null | undefined,
): { fromDate: string | null; toDate: string | null } {
  if (periodStartDate && periodEndDate) return { fromDate: periodStartDate, toDate: periodEndDate };
  if (!billingPeriod || !/^\d{4}-\d{2}$/.test(billingPeriod)) {
    return { fromDate: null, toDate: null };
  }
  const [year, month] = billingPeriod.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${billingPeriod}-01`,
    toDate: `${billingPeriod}-${String(lastDay).padStart(2, "0")}`,
  };
}

export type DirectInvoiceMaterial = {
  label: string;
  amount: number;
};

export type DirectInvoiceReceiptInput = {
  label?: string | null;
  amount?: number | null;
  supplier?: string | null;
  description?: string | null;
  amountLocal?: number | null;
};

export type DirectInvoiceJobFinancials = {
  approvedAmount: number;
  breakdownMaterials: DirectInvoiceMaterial[];
  receiptItems: DirectInvoiceMaterial[];
  breakdownMaterialsAmount: number;
  receiptsAmount: number;
  labourAmount: number;
  materialsAmount: number;
  totalAmount: number;
};

function nonNegativeAmount(value: unknown): number {
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : 0;
}

export function parseDirectInvoiceBreakdown(raw: string | null | undefined): DirectInvoiceMaterial[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  return parsed.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as { label?: unknown; amount?: unknown };
    const amount = nonNegativeAmount(item.amount);
    const label = typeof item.label === "string" && item.label.trim()
      ? item.label.trim()
      : `Material ${index + 1}`;
    return [{ label, amount }];
  });
}

/**
 * Work lines: the provider's split of the labour amount into separate pieces of
 * work (e.g. "AC unit 1 — 75", "AC unit 2 — 75"). They only explain labour: they
 * add up to the submitted labour amount and are never added on top of it, so
 * fee, approval and invoice totals do not change.
 */
export type DirectWorkLine = { label: string; amount: number };

export const DIRECT_WORK_LINES_MAX = 30;
const WORK_LINE_LABEL_MAX = 200;

const roundCents = (value: number) => Math.round(value * 100) / 100;

/** Validate work lines from a completion submission against the labour amount. */
export function validateDirectWorkLines(
  input: unknown,
  labourAmount: number,
): { ok: true; lines: DirectWorkLine[] } | { ok: false; error: string } {
  if (input === undefined || input === null) return { ok: true, lines: [] };
  if (!Array.isArray(input)) return { ok: false, error: "Work lines must be a list" };
  if (input.length > DIRECT_WORK_LINES_MAX) {
    return { ok: false, error: `Add at most ${DIRECT_WORK_LINES_MAX} work lines` };
  }
  const lines: DirectWorkLine[] = [];
  for (const entry of input) {
    const item = (entry && typeof entry === "object" ? entry : {}) as { label?: unknown; amount?: unknown };
    const label = typeof item.label === "string" ? item.label.trim() : "";
    const amount = typeof item.amount === "number" ? item.amount : Number(item.amount);
    if (!label) return { ok: false, error: "Each work line needs a description" };
    if (label.length > WORK_LINE_LABEL_MAX) {
      return { ok: false, error: `Keep each work line under ${WORK_LINE_LABEL_MAX} characters` };
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, error: "Each work line needs a price above 0" };
    }
    lines.push({ label, amount: roundCents(amount) });
  }
  if (lines.length > 0) {
    const sum = roundCents(lines.reduce((total, line) => total + line.amount, 0));
    if (Math.abs(sum - roundCents(labourAmount)) > 0.005) {
      return { ok: false, error: "The work lines must add up to the labour amount" };
    }
  }
  return { ok: true, lines };
}

/** Read stored work lines; tolerant of bad data (returns []). */
export function parseDirectWorkLines(raw: string | null | undefined): DirectWorkLine[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap(entry => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as { label?: unknown; amount?: unknown };
    const label = typeof item.label === "string" ? item.label.trim() : "";
    const amount = nonNegativeAmount(item.amount);
    return label && amount > 0 ? [{ label, amount }] : [];
  });
}

/**
 * Work lines to print on an invoice row. Printed only when they still add up to
 * the labour the invoice bills (an agreed price or an admin override can differ
 * from what the provider split), so a printed invoice never contradicts itself.
 */
export function invoiceWorkLines(raw: string | null | undefined, labourAmount: number): DirectWorkLine[] | undefined {
  const lines = parseDirectWorkLines(raw);
  if (lines.length === 0) return undefined;
  const sum = roundCents(lines.reduce((total, line) => total + line.amount, 0));
  return Math.abs(sum - roundCents(labourAmount)) <= 0.005 ? lines : undefined;
}

export function calculateDirectInvoiceJobFinancials(input: {
  approvedAmount: number | null | undefined;
  completionBreakdownJson: string | null | undefined;
  receipts?: DirectInvoiceReceiptInput[];
}): DirectInvoiceJobFinancials {
  const approvedAmount = nonNegativeAmount(input.approvedAmount);
  // A completion breakdown only divides the already-approved work amount. Cap
  // each item in order so malformed/over-large input cannot inflate an invoice.
  let remainingApprovedAmount = approvedAmount;
  const breakdownMaterials = parseDirectInvoiceBreakdown(input.completionBreakdownJson)
    .map(item => {
      const amount = Math.min(item.amount, remainingApprovedAmount);
      remainingApprovedAmount -= amount;
      return { ...item, amount };
    })
    .filter(item => item.amount > 0);
  const receiptItems = (input.receipts ?? []).map((receipt, index) => ({
    label: receipt.label?.trim() || receipt.supplier?.trim() || receipt.description?.trim() || `Receipt ${index + 1}`,
    amount: nonNegativeAmount(receipt.amount ?? receipt.amountLocal),
  }));
  const breakdownMaterialsAmount = breakdownMaterials.reduce((total, item) => total + item.amount, 0);
  const receiptsAmount = receiptItems.reduce((total, item) => total + item.amount, 0);
  const labourAmount = Math.max(0, approvedAmount - breakdownMaterialsAmount);
  const materialsAmount = breakdownMaterialsAmount + receiptsAmount;

  return {
    approvedAmount,
    breakdownMaterials,
    receiptItems,
    breakdownMaterialsAmount,
    receiptsAmount,
    labourAmount,
    materialsAmount,
    totalAmount: labourAmount + materialsAmount,
  };
}

export function sumDirectInvoiceFinancials(items: DirectInvoiceJobFinancials[]) {
  return items.reduce((totals, item) => ({
    approvedAmount: totals.approvedAmount + item.approvedAmount,
    labourAmount: totals.labourAmount + item.labourAmount,
    breakdownMaterialsAmount: totals.breakdownMaterialsAmount + item.breakdownMaterialsAmount,
    receiptsAmount: totals.receiptsAmount + item.receiptsAmount,
    materialsAmount: totals.materialsAmount + item.materialsAmount,
    totalAmount: totals.totalAmount + item.totalAmount,
  }), {
    approvedAmount: 0,
    labourAmount: 0,
    breakdownMaterialsAmount: 0,
    receiptsAmount: 0,
    materialsAmount: 0,
    totalAmount: 0,
  });
}