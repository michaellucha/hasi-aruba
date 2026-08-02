/**
 * Hasi Direct — PDF generators.
 *
 * generateInvoicePdf  → provider-branded invoice with no Hasi branding.
 * generateProofOfWorkPdf → per-job completion evidence with embedded photos.
 *
 * Both return a Buffer you can upload to object storage.
 */
import PDFDocument from "pdfkit";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InvoiceLineItem {
  assignmentNumber: string;
  propertyName: string;
  completionDate: string;
  description: string;
  amount: number;
}

export interface InvoicePdfData {
  // Provider
  legalName: string;
  kvkOrPersoonsnummer?: string; // display as-is (pre-formatted by caller)
  businessAddress?: string;
  invoiceEmail?: string;
  invoicePhone?: string;
  accountHolderName?: string;
  bankName?: string;
  bankAccountNumber?: string; // full (not masked) for use in finalized invoice
  paymentInstructions?: string;
  invoiceNotes?: string;
  // Invoice metadata
  invoiceNumber: string;
  invoiceDate: string;
  billingPeriod?: string;
  currency: string;
  language: string;
  // Client org
  clientOrgName: string;
  clientOrgAddress?: string;
  clientFinanceEmail: string;
  // Financials
  lineItems: InvoiceLineItem[];
  subtotal: number;
  taxAmount: number;
  taxDescription?: string;
  totalAmount: number;
}

export interface ProofJobData {
  assignmentNumber: string;
  propertyName: string;
  completionDate: string;
  description: string;
  breakdownItems: { label: string; amount: number }[];
  completionPhotoBuffers: { buffer: Buffer; mimeType: string }[];
}

export interface ProofOfWorkPdfData {
  providerName: string;
  clientOrgName: string;
  invoiceNumber: string;
  invoiceDate: string;
  currency: string;
  jobs: ProofJobData[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatAmount(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(2)}`;
}

function pdfToBuffer(doc: InstanceType<typeof PDFDocument>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

// Colour palette — neutral, professional, no Hasi colours
const COLORS = {
  black: "#1A1A1A",
  darkGray: "#4A4A4A",
  medGray: "#888888",
  lightGray: "#CCCCCC",
  veryLightGray: "#F5F5F5",
  accent: "#2D5BE3", // a neutral blue; provider won't see Hasi orange
  white: "#FFFFFF",
};

const FONT_REGULAR = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";
const PAGE_MARGIN = 50;

// ─── Invoice PDF ──────────────────────────────────────────────────────────────

export async function generateInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: PAGE_MARGIN, bufferPages: true });
  const pageWidth = doc.page.width;
  const contentWidth = pageWidth - PAGE_MARGIN * 2;

  // ── Header ──────────────────────────────────────────────────────────────────
  const headerY = PAGE_MARGIN;

  // Provider identity (left)
  doc.font(FONT_BOLD).fontSize(18).fillColor(COLORS.black)
    .text(data.legalName, PAGE_MARGIN, headerY, { width: contentWidth * 0.55 });

  if (data.kvkOrPersoonsnummer) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.kvkOrPersoonsnummer, PAGE_MARGIN, doc.y + 2, { width: contentWidth * 0.55 });
  }
  if (data.businessAddress) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.businessAddress, PAGE_MARGIN, doc.y + 2, { width: contentWidth * 0.55 });
  }
  if (data.invoiceEmail) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.invoiceEmail, PAGE_MARGIN, doc.y + 1, { width: contentWidth * 0.55 });
  }
  if (data.invoicePhone) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.invoicePhone, PAGE_MARGIN, doc.y + 1, { width: contentWidth * 0.55 });
  }

  // Invoice meta box (right)
  const boxRight = pageWidth - PAGE_MARGIN;
  const boxLeft = boxRight - 210;
  const boxTop = headerY;
  const metaRows: [string, string][] = [
    ["INVOICE", data.invoiceNumber],
    ["Date", data.invoiceDate],
    ...(data.billingPeriod ? [["Period", data.billingPeriod] as [string, string]] : []),
    ["Currency", data.currency],
  ];
  let boxY = boxTop;
  doc.rect(boxLeft, boxTop - 4, 210, metaRows.length * 18 + 10)
    .fill(COLORS.veryLightGray);
  metaRows.forEach(([label, value]) => {
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.medGray)
      .text(label.toUpperCase(), boxLeft + 8, boxY + 2, { width: 80 });
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.black)
      .text(value, boxLeft + 95, boxY + 2, { width: 110 });
    boxY += 18;
  });

  // ── Divider ─────────────────────────────────────────────────────────────────
  const dividerY = Math.max(doc.y, boxY) + 16;
  doc.moveTo(PAGE_MARGIN, dividerY).lineTo(pageWidth - PAGE_MARGIN, dividerY)
    .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();

  // ── Bill To ──────────────────────────────────────────────────────────────────
  let currentY = dividerY + 14;
  doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.medGray)
    .text("BILL TO", PAGE_MARGIN, currentY);
  currentY += 14;
  doc.font(FONT_BOLD).fontSize(11).fillColor(COLORS.black)
    .text(data.clientOrgName, PAGE_MARGIN, currentY, { width: contentWidth * 0.6 });
  currentY = doc.y + 2;
  if (data.clientOrgAddress) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.clientOrgAddress, PAGE_MARGIN, currentY, { width: contentWidth * 0.6 });
    currentY = doc.y + 2;
  }
  doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
    .text(data.clientFinanceEmail, PAGE_MARGIN, currentY, { width: contentWidth * 0.6 });

  // ── Line Items Table ─────────────────────────────────────────────────────────
  currentY = doc.y + 24;

  const colX = {
    ref: PAGE_MARGIN,
    property: PAGE_MARGIN + 80,
    date: PAGE_MARGIN + 230,
    description: PAGE_MARGIN + 320,
    amount: pageWidth - PAGE_MARGIN - 80,
  };

  // Table header
  doc.rect(PAGE_MARGIN, currentY - 4, contentWidth, 22).fill(COLORS.black);
  doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.white);
  doc.text("REF #", colX.ref + 4, currentY + 2, { width: 75 });
  doc.text("PROPERTY", colX.property, currentY + 2, { width: 145 });
  doc.text("DATE", colX.date, currentY + 2, { width: 85 });
  doc.text("DESCRIPTION", colX.description, currentY + 2, { width: 85 });
  doc.text("AMOUNT", colX.amount, currentY + 2, { width: 80, align: "right" });
  currentY += 22;

  // Helper: redraw table header (used after page breaks)
  function drawTableHeader(y: number) {
    doc.rect(PAGE_MARGIN, y - 4, contentWidth, 22).fill(COLORS.black);
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.white);
    doc.text("REF #", colX.ref + 4, y + 2, { width: 75 });
    doc.text("PROPERTY", colX.property, y + 2, { width: 145 });
    doc.text("DATE", colX.date, y + 2, { width: 85 });
    doc.text("DESCRIPTION", colX.description, y + 2, { width: 85 });
    doc.text("AMOUNT", colX.amount, y + 2, { width: 80, align: "right" });
    return y + 22;
  }

  // Bottom threshold — leave room for at least the totals block (~120px) before forcing a new page
  const pageBottom = doc.page.height - PAGE_MARGIN;
  const ROW_H = 28;
  let rowColorIdx = 0;

  // Rows
  data.lineItems.forEach((item) => {
    // Page break: if a new row won't fit, start a new page and redraw the header
    if (currentY + ROW_H > pageBottom) {
      doc.addPage();
      currentY = PAGE_MARGIN;
      rowColorIdx = 0;
      currentY = drawTableHeader(currentY);
    }
    const rowBg = rowColorIdx % 2 === 0 ? COLORS.white : COLORS.veryLightGray;
    doc.rect(PAGE_MARGIN, currentY, contentWidth, ROW_H).fill(rowBg);
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.accent)
      .text(item.assignmentNumber, colX.ref + 4, currentY + 8, { width: 75 });
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.black)
      .text(item.propertyName, colX.property, currentY + 8, { width: 145 });
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.darkGray)
      .text(item.completionDate, colX.date, currentY + 8, { width: 85 });
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.darkGray)
      .text(item.description.length > 40 ? item.description.substring(0, 37) + "..." : item.description,
        colX.description, currentY + 8, { width: 85 });
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.black)
      .text(formatAmount(item.amount, data.currency), colX.amount, currentY + 8, { width: 80, align: "right" });
    currentY += ROW_H;
    rowColorIdx++;
  });

  // ── Totals ───────────────────────────────────────────────────────────────────
  // Estimated height: divider(6) + rows(~14*3) + divider(6) + total(18) + payment(~100) + notes(~20) = ~200px
  const TOTALS_MIN_HEIGHT = 200;
  if (currentY + TOTALS_MIN_HEIGHT > pageBottom) {
    doc.addPage();
    currentY = PAGE_MARGIN;
  }
  currentY += 10;
  const totalsLeft = pageWidth - PAGE_MARGIN - 220;

  const addTotal = (label: string, value: string, bold = false, big = false) => {
    doc.font(bold ? FONT_BOLD : FONT_REGULAR)
      .fontSize(big ? 11 : 9)
      .fillColor(bold ? COLORS.black : COLORS.darkGray);
    doc.text(label, totalsLeft, currentY, { width: 130 });
    doc.text(value, totalsLeft + 135, currentY, { width: 85, align: "right" });
    currentY += big ? 18 : 14;
  };

  doc.moveTo(totalsLeft, currentY).lineTo(pageWidth - PAGE_MARGIN, currentY)
    .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();
  currentY += 6;
  addTotal("Subtotal", formatAmount(data.subtotal, data.currency));
  if (data.taxAmount > 0) {
    addTotal(data.taxDescription || "Tax", formatAmount(data.taxAmount, data.currency));
  }
  doc.moveTo(totalsLeft, currentY).lineTo(pageWidth - PAGE_MARGIN, currentY)
    .strokeColor(COLORS.black).lineWidth(1).stroke();
  currentY += 6;
  addTotal("TOTAL DUE", formatAmount(data.totalAmount, data.currency), true, true);

  // ── Payment Details ───────────────────────────────────────────────────────────
  if (data.accountHolderName || data.bankAccountNumber) {
    currentY += 20;
    doc.moveTo(PAGE_MARGIN, currentY).lineTo(pageWidth - PAGE_MARGIN, currentY)
      .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();
    currentY += 14;
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.black)
      .text("PAYMENT DETAILS", PAGE_MARGIN, currentY);
    currentY += 14;

    const bankInfo: [string, string | undefined][] = [
      ["Account holder", data.accountHolderName],
      ["Bank", data.bankName],
      ["Account number", data.bankAccountNumber],
    ];
    bankInfo.forEach(([label, value]) => {
      if (!value) return;
      doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
        .text(`${label}: `, PAGE_MARGIN, currentY, { continued: true, width: contentWidth });
      doc.font(FONT_BOLD).fillColor(COLORS.black).text(value);
      currentY = doc.y + 2;
    });

    if (data.paymentInstructions) {
      currentY += 4;
      doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.darkGray)
        .text(data.paymentInstructions, PAGE_MARGIN, currentY, { width: contentWidth });
      currentY = doc.y;
    }
  }

  if (data.invoiceNotes) {
    currentY += 10;
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.medGray)
      .text(data.invoiceNotes, PAGE_MARGIN, currentY, { width: contentWidth });
  }

  return pdfToBuffer(doc);
}

// ─── Proof-of-Work PDF ────────────────────────────────────────────────────────

export async function generateProofOfWorkPdf(data: ProofOfWorkPdfData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: PAGE_MARGIN, bufferPages: true });
  const pageWidth = doc.page.width;
  const contentWidth = pageWidth - PAGE_MARGIN * 2;

  // ── Cover header ─────────────────────────────────────────────────────────────
  doc.font(FONT_BOLD).fontSize(20).fillColor(COLORS.black)
    .text("PROOF OF WORK", PAGE_MARGIN, PAGE_MARGIN, { width: contentWidth });
  doc.font(FONT_REGULAR).fontSize(10).fillColor(COLORS.darkGray)
    .text(`${data.providerName}  ·  ${data.clientOrgName}`, PAGE_MARGIN, doc.y + 4);
  doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.medGray)
    .text(`Invoice ${data.invoiceNumber}  ·  ${data.invoiceDate}`, PAGE_MARGIN, doc.y + 2);

  doc.moveTo(PAGE_MARGIN, doc.y + 10).lineTo(pageWidth - PAGE_MARGIN, doc.y + 10)
    .strokeColor(COLORS.black).lineWidth(1).stroke();

  // ── One section per job ───────────────────────────────────────────────────────
  for (const job of data.jobs) {
    doc.addPage();

    doc.font(FONT_BOLD).fontSize(14).fillColor(COLORS.black)
      .text(job.propertyName, PAGE_MARGIN, PAGE_MARGIN, { width: contentWidth });
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.medGray)
      .text(`Assignment ${job.assignmentNumber}  ·  Completed ${job.completionDate}`,
        PAGE_MARGIN, doc.y + 4);

    doc.moveTo(PAGE_MARGIN, doc.y + 8).lineTo(pageWidth - PAGE_MARGIN, doc.y + 8)
      .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();

    // Description
    let y = doc.y + 16;
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray).text("WORK COMPLETED", PAGE_MARGIN, y);
    y += 14;
    doc.font(FONT_REGULAR).fontSize(10).fillColor(COLORS.black)
      .text(job.description, PAGE_MARGIN, y, { width: contentWidth });
    y = doc.y + 10;

    // Breakdown
    if (job.breakdownItems.length > 0) {
      doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray).text("BREAKDOWN", PAGE_MARGIN, y);
      y += 12;
      job.breakdownItems.forEach(bi => {
        doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.black)
          .text(`• ${bi.label}`, PAGE_MARGIN, y, { continued: true, width: contentWidth - 80 });
        doc.text(`${data.currency} ${bi.amount.toFixed(2)}`, {
          width: 80, align: "right"
        });
        y = doc.y + 2;
      });
      y += 6;
    }

    // Photos
    if (job.completionPhotoBuffers.length > 0) {
      doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray)
        .text("COMPLETION PHOTOS", PAGE_MARGIN, y);
      y += 14;

      const photoWidth = (contentWidth - 10) / 2;
      const photoHeight = 170;
      let col = 0;

      for (const photo of job.completionPhotoBuffers) {
        const x = PAGE_MARGIN + col * (photoWidth + 10);
        // Check if we need a new page
        if (y + photoHeight > doc.page.height - PAGE_MARGIN * 2) {
          doc.addPage();
          y = PAGE_MARGIN;
          col = 0;
        }
        try {
          doc.image(photo.buffer, x, y, { width: photoWidth, height: photoHeight, fit: [photoWidth, photoHeight] });
        } catch {
          // If image fails to embed (unsupported format), skip it
        }
        col++;
        if (col >= 2) {
          col = 0;
          y += photoHeight + 10;
        }
      }
      if (col > 0) y += photoHeight + 10;
    }
  }

  return pdfToBuffer(doc);
}
