/**
 * Hasi Direct — PDF generators.
 *
 * generateInvoicePdf  → provider-branded invoice with no Hasi branding.
 * generateProofOfWorkPdf → per-job completion evidence with embedded photos.
 *
 * Both return a Buffer you can upload to object storage.
 */
import PDFDocument from "pdfkit";
import sharp from "sharp";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InvoiceLineItem {
  assignmentNumber: string;
  propertyName: string;
  completionDate: string;
  description: string;
  amount: number;
  /** Materials/breakdown items — shown below the description row */
  materials?: { label: string; amount: number }[];
}

export interface InvoicePdfData {
  // Provider
  legalName: string;
  contactPerson?: string; // "First Last" shown beneath the company name
  kvkOrPersoonsnummer?: string; // display as-is (pre-formatted by caller)
  businessAddress?: string;
  invoiceEmail?: string;
  invoicePhone?: string;
  accountHolderName?: string;
  bankName?: string;
  bankAccountNumber?: string; // full (not masked) for use in finalized invoice
  paymentInstructions?: string;
  invoiceNotes?: string;
  // Branding
  invoiceColor?: string;
  logoBuffer?: Buffer;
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
  receiptPhotoBuffer?: { buffer: Buffer; mimeType: string };
}

export interface ProofOfWorkPdfData {
  providerName: string;
  contactPerson?: string; // "First Last" shown beneath provider name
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
const BASE_COLORS = {
  black: "#1A1A1A",
  darkGray: "#4A4A4A",
  medGray: "#888888",
  lightGray: "#CCCCCC",
  veryLightGray: "#F5F5F5",
  white: "#FFFFFF",
};

function buildColors(invoiceColor?: string) {
  return { ...BASE_COLORS, accent: invoiceColor || "#1a56db" };
}

// Default palette used by proof-of-work PDF (no per-provider accent color)
const COLORS = buildColors();

const FONT_REGULAR = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";
const PAGE_MARGIN = 50;

// ─── Invoice PDF ──────────────────────────────────────────────────────────────

export async function generateInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  const COLORS = buildColors(data.invoiceColor);
  const doc = new PDFDocument({ size: "A4", margin: PAGE_MARGIN, bufferPages: true });
  const pageWidth = doc.page.width;
  const contentWidth = pageWidth - PAGE_MARGIN * 2;

  // ── Header ──────────────────────────────────────────────────────────────────
  const headerY = PAGE_MARGIN;

  // Logo (top-left, before text if present)
  let logoHeight = 0;
  if (data.logoBuffer) {
    try {
      const maxLogoW = contentWidth * 0.35;
      const maxLogoH = 48;
      // Read the intrinsic dimensions so we can calculate the actual rendered height.
      // PDFKit's `fit` option scales proportionally, so a wide logo renders shorter than maxLogoH.
      const imgMeta = await sharp(data.logoBuffer).metadata();
      const nativeW = imgMeta.width ?? maxLogoW;
      const nativeH = imgMeta.height ?? maxLogoH;
      const scale = Math.min(maxLogoW / nativeW, maxLogoH / nativeH);
      const renderedH = nativeH * scale;
      doc.image(data.logoBuffer, PAGE_MARGIN, headerY, { fit: [maxLogoW, maxLogoH] });
      logoHeight = Math.ceil(renderedH) + 14; // 14pt gap (ceil guards float rounding so name never overlaps logo)
    } catch {
      // If logo embedding fails, continue without it
    }
  }

  // Provider identity (left)
  doc.font(FONT_BOLD).fontSize(18).fillColor(COLORS.black)
    .text(data.legalName, PAGE_MARGIN, headerY + logoHeight, { width: contentWidth * 0.55 });

  if (data.contactPerson) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(`Contact person: ${data.contactPerson}`, PAGE_MARGIN, doc.y + 2, { width: contentWidth * 0.55 });
  }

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

  // Column layout
  // colX.amount = pageWidth - PAGE_MARGIN - colW.amount = 595.28 - 50 - 80 = 465.28
  // colX.description + colW.desc must stay below colX.amount — currently 325 + 130 = 455, giving a 10pt gap.
  const colW = { ref: 70, property: 120, date: 70, desc: 130, amount: 80 };
  const colX = {
    ref: PAGE_MARGIN,
    property: PAGE_MARGIN + colW.ref + 5,
    date: PAGE_MARGIN + colW.ref + 5 + colW.property + 5,
    description: PAGE_MARGIN + colW.ref + 5 + colW.property + 5 + colW.date + 5,
    amount: pageWidth - PAGE_MARGIN - colW.amount,
  };
  const ROW_PAD = 8; // vertical padding inside each row
  const MAT_LINE_H = 12; // height per material line

  const drawTableHeader = (y: number) => {
    doc.rect(PAGE_MARGIN, y - 4, contentWidth, 22).fill(COLORS.black);
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.white);
    doc.text("REF #",       colX.ref + 4,         y + 2, { width: colW.ref });
    doc.text("PROPERTY",    colX.property,          y + 2, { width: colW.property });
    doc.text("DATE",        colX.date,              y + 2, { width: colW.date });
    doc.text("DESCRIPTION", colX.description,       y + 2, { width: colW.desc });
    doc.text("AMOUNT",      colX.amount,            y + 2, { width: colW.amount, align: "right" });
    return y + 22;
  };

  // Draw initial header
  doc.rect(PAGE_MARGIN, currentY - 4, contentWidth, 22).fill(COLORS.black);
  doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.white);
  doc.text("REF #",       colX.ref + 4,         currentY + 2, { width: colW.ref });
  doc.text("PROPERTY",    colX.property,          currentY + 2, { width: colW.property });
  doc.text("DATE",        colX.date,              currentY + 2, { width: colW.date });
  doc.text("DESCRIPTION", colX.description,       currentY + 2, { width: colW.desc });
  doc.text("AMOUNT",      colX.amount,            currentY + 2, { width: colW.amount, align: "right" });
  currentY += 22;

  // Bottom threshold — leave room for at least the totals block (~120px) before forcing a new page
  const pageBottom = doc.page.height - PAGE_MARGIN;
  let rowColorIdx = 0;

  // Rows — dynamic height based on description wrapping + materials
  data.lineItems.forEach((item) => {
    // Measure description height
    doc.font(FONT_REGULAR).fontSize(8);
    const descH = doc.heightOfString(item.description || " ", { width: colW.desc });
    const matCount = item.materials?.length ?? 0;
    const matSectionH = matCount > 0 ? (6 + matCount * MAT_LINE_H) : 0; // small gap + lines
    const rowH = Math.max(28, ROW_PAD + descH + matSectionH + ROW_PAD);

    // Page break check
    if (currentY + rowH > pageBottom) {
      doc.addPage();
      currentY = PAGE_MARGIN;
      rowColorIdx = 0;
      currentY = drawTableHeader(currentY);
    }

    const rowBg = rowColorIdx % 2 === 0 ? COLORS.white : COLORS.veryLightGray;
    doc.rect(PAGE_MARGIN, currentY, contentWidth, rowH).fill(rowBg);

    const cellY = currentY + ROW_PAD;

    // Ref (bold accent link-style)
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.accent)
      .text(item.assignmentNumber, colX.ref + 4, cellY, { width: colW.ref });

    // Property
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.black)
      .text(item.propertyName, colX.property, cellY, { width: colW.property });

    // Date
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.darkGray)
      .text(item.completionDate, colX.date, cellY, { width: colW.date });

    // Description (full, wrapped)
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.darkGray)
      .text(item.description, colX.description, cellY, { width: colW.desc });

    // Materials list below description
    if (item.materials && item.materials.length > 0) {
      let matY = cellY + descH + 4;
      for (const mat of item.materials) {
        const hasPrice = mat.amount > 0;
        const matLabel = `• ${mat.label}`;
        doc.font(FONT_REGULAR).fontSize(7).fillColor(COLORS.medGray);
        if (hasPrice) {
          // Label left, price right within description+amount columns
          doc.text(matLabel, colX.description, matY, { width: colW.desc, continued: false });
          doc.font(FONT_REGULAR).fontSize(7).fillColor(COLORS.medGray)
            .text(formatAmount(mat.amount, data.currency),
              colX.description, matY,
              // Span from description column start to right edge of amount column
              { width: colX.amount - colX.description + colW.amount - 4, align: "right" });
        } else {
          doc.text(matLabel, colX.description, matY, { width: colW.desc + 80 });
        }
        matY += MAT_LINE_H;
      }
    }

    // Amount (right-aligned, vertically centred)
    doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.black)
      .text(formatAmount(item.amount, data.currency), colX.amount, cellY, { width: colW.amount, align: "right" });

    currentY += rowH;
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
  const proofProviderLine = data.contactPerson
    ? `${data.providerName}  ·  Contact: ${data.contactPerson}  ·  ${data.clientOrgName}`
    : `${data.providerName}  ·  ${data.clientOrgName}`;
  doc.font(FONT_REGULAR).fontSize(10).fillColor(COLORS.darkGray)
    .text(proofProviderLine, PAGE_MARGIN, doc.y + 4);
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

    // Receipt
    if (job.receiptPhotoBuffer) {
      // Ensure there's enough space; start a new page if needed
      const receiptHeight = 220;
      if (y + 30 + receiptHeight > doc.page.height - PAGE_MARGIN * 2) {
        doc.addPage();
        y = PAGE_MARGIN;
      }
      doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray).text("RECEIPT", PAGE_MARGIN, y);
      y += 14;
      try {
        doc.image(job.receiptPhotoBuffer.buffer, PAGE_MARGIN, y, {
          width: contentWidth / 2,
          height: receiptHeight,
          fit: [contentWidth / 2, receiptHeight],
        });
      } catch {
        // Skip if image cannot be embedded
      }
      y += receiptHeight + 10;
    }
  }

  return pdfToBuffer(doc);
}
