/**
 * Hasi Direct — PDF generators.
 *
 * generateInvoicePdf  → provider-branded invoice with no Hasi branding.
 * generateWorkReportPdf → per-job completion evidence with embedded photos.
 *
 * Both return a Buffer you can upload to object storage.
 */
import PDFDocument from "pdfkit";
import sharp from "sharp";
import QRCode from "qrcode";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InvoiceLineItem {
  assignmentNumber: string;
  propertyName: string;
  serviceDate: string;
  serviceCategory?: string;
  description: string;
  /** Public proof page for this individual assignment. */
  proofPageUrl?: string;
  /** Labour component of the job total */
  labourAmount: number;
  /** Materials + reimbursable expenses component */
  materialsAmount: number;
  /** Full job total (labourAmount + materialsAmount) */
  amount: number;
  /** Provider's split of the labour into separate pieces of work (adds up to labourAmount) */
  workLines?: { label: string; amount: number }[];
  /** Itemised breakdown for the materials section */
  materials?: { label: string; amount: number }[];
}

export interface InvoicePdfData {
  // Invoice type — drives the document title
  invoiceType?: string; // 'general_maintenance' | 'air_conditioning'
  // Provider
  companyName: string;                  // primary identity line (large)
  contactPerson?: string;               // "First Last" shown as "Contact person: ..."
  kvkOrPersoonsnummer?: string;
  businessAddress?: string;
  invoiceEmail?: string;
  invoicePhone?: string;
  taxInfo?: string;                     // e.g. "VAT: NL123456789B01"
  bankName?: string;
  accountHolderName?: string;
  bankAccountNumber?: string;
  currency: string;
  paymentInstructions?: string;
  invoiceNotes?: string;
  // Branding
  invoiceColor?: string;
  logoBuffer?: Buffer;
  // Invoice metadata
  invoiceNumber: string;
  invoiceDate: string;
  billingPeriod?: string;
  paymentTerms?: string;               // e.g. "Net 30"
  language: string;
  // Client org
  clientOrgName: string;
  clientOrgAddress?: string;
  clientFinanceEmail: string;
  // Financials
  lineItems: InvoiceLineItem[];
  /** Public combined proof page for every assignment on this invoice. */
  invoiceProofPageUrl?: string;
  labourSubtotal: number;
  materialsSubtotal: number;
  subtotal: number;                    // = labourSubtotal + materialsSubtotal
  taxAmount: number;
  taxDescription?: string;
  totalAmount: number;
  amountPaid?: number;
  remainingBalance?: number;
}

export interface ProofJobData {
  assignmentNumber: string;
  propertyName: string;
  serviceDate: string;
  serviceCategory?: string;
  description: string;
  providerCompanyName?: string;
  providerLegalName?: string;
  breakdownItems: { label: string; amount: number }[];
  beforePhotoBuffers?: { buffer: Buffer; mimeType: string }[];
  progressPhotoBuffers?: { buffer: Buffer; mimeType: string }[];
  completionPhotoBuffers: { buffer: Buffer; mimeType: string }[];
  receiptPhotoBuffer?: { buffer: Buffer; mimeType: string };
  /** Multiple receipt images/PDFs from directJobReceiptsTable */
  jobReceiptBuffers?: Array<{ buffer: Buffer; mimeType: string; filename: string }>;
  /** HASI-hosted URL for the video proof page — included when job has ≥1 video */
  proofPageUrl?: string;
  /** Count of videos attached to this job */
  videoCount?: number;
}

export interface WorkReportPdfData {
  /** 'general_maintenance' | 'air_conditioning' — drives the document title */
  invoiceType?: string;
  providerCompanyName: string;
  providerLegalName?: string;
  clientOrgName: string;
  invoiceNumber: string;
  invoiceDate: string;
  currency: string;
  jobs: ProofJobData[];
}

// ─── Backwards-compat alias ───────────────────────────────────────────────────
// The admin-direct route still imports generateProofOfWorkPdf by the old name.

export interface ProofOfWorkPdfData {
  providerName: string;
  contactPerson?: string;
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

function invoiceTypeLabel(invoiceType?: string): string {
  if (invoiceType === "air_conditioning") return "Air Conditioning Invoice";
  return "General Maintenance Invoice";
}

function workReportTypeLabel(invoiceType?: string): string {
  if (invoiceType === "air_conditioning") return "Air Conditioning Work Report";
  return "General Maintenance Work Report";
}

// Colour palette — neutral, professional, no platform colours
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

/**
 * Invoice line items should remain scannable. Completion narratives can be
 * several pages long, but the invoice already carries a QR code to the full
 * work proof. Keep a useful summary in the table and point readers to that
 * proof instead of allowing one job to create a huge, mostly empty page.
 */
function compactInvoiceDescription(
  doc: InstanceType<typeof PDFDocument>,
  description: string,
  width: number,
  maxLines = 10,
): string {
  // The page-layout safeguard must not itself become an unbounded CPU loop when
  // a completion narrative is unexpectedly large. The full narrative remains
  // available in the linked work proof; the invoice is deliberately a summary.
  const MAX_DESCRIPTION_CHARS = 4_000;
  const source = description.slice(0, MAX_DESCRIPTION_CHARS);
  const wasCharacterLimited = description.length > source.length;
  const paragraphs = source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(paragraph => paragraph.trim())
    .filter(Boolean);
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && doc.widthOfString(candidate) > width) {
        lines.push(line);
        if (lines.length >= maxLines) {
          line = "";
          break;
        }
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line && lines.length < maxLines) lines.push(line);
    if (lines.length < maxLines && paragraph !== paragraphs[paragraphs.length - 1]) {
      lines.push("");
    }
    if (lines.length >= maxLines) break;
  }

  if (!wasCharacterLimited && lines.length <= maxLines && lines.length > 0) {
    const fullText = paragraphs.join("\n\n");
    const renderedText = lines.join("\n");
    if (renderedText.replace(/\n/g, " ") === fullText.replace(/\n/g, " ")) {
      return renderedText;
    }
  }

  const proofSuffix = "… Full details in work proof";
  const clipped = lines.slice(0, maxLines);
  if (clipped.length === 0) return "";
  let lastLine = clipped[clipped.length - 1] ?? "";
  while (lastLine && doc.widthOfString(`${lastLine} ${proofSuffix}`) > width) {
    const shortened = lastLine.replace(/\s+\S+$/, "");
    if (shortened === lastLine) {
      lastLine = "";
      break;
    }
    lastLine = shortened;
  }
  clipped[clipped.length - 1] = lastLine
    ? `${lastLine} ${proofSuffix}`
    : proofSuffix;
  return clipped.join("\n");
}

// Default palette used by work-report PDF (no per-provider accent color)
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

  // ── Document title (invoice type) ────────────────────────────────────────────
  const typeLabel = invoiceTypeLabel(data.invoiceType);
  doc.font(FONT_BOLD).fontSize(20).fillColor(COLORS.black)
    .text(typeLabel, PAGE_MARGIN, PAGE_MARGIN, { width: contentWidth });
  let currentTopY = doc.y + 14;

  // ── Header ──────────────────────────────────────────────────────────────────
  const headerY = currentTopY;

  // Logo (top-left, before text if present)
  let logoHeight = 0;
  if (data.logoBuffer) {
    try {
      const maxLogoW = contentWidth * 0.35;
      const maxLogoH = 48;
      const imgMeta = await sharp(data.logoBuffer).metadata();
      const nativeW = imgMeta.width ?? maxLogoW;
      const nativeH = imgMeta.height ?? maxLogoH;
      const scale = Math.min(maxLogoW / nativeW, maxLogoH / nativeH);
      const renderedH = nativeH * scale;
      doc.image(data.logoBuffer, PAGE_MARGIN, headerY, { fit: [maxLogoW, maxLogoH] });
      logoHeight = Math.ceil(renderedH) + 14;
    } catch {
      // If logo embedding fails, continue without it
    }
  }

  // Provider identity (left)
  doc.font(FONT_BOLD).fontSize(16).fillColor(COLORS.black)
    .text(data.companyName, PAGE_MARGIN, headerY + logoHeight, { width: contentWidth * 0.55 });

  if (data.contactPerson) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(`Contact person: ${data.contactPerson}`, PAGE_MARGIN, doc.y + 2, { width: contentWidth * 0.55 });
  }
  if (data.kvkOrPersoonsnummer) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.kvkOrPersoonsnummer, PAGE_MARGIN, doc.y + 2, { width: contentWidth * 0.55 });
  }
  if (data.taxInfo) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(data.taxInfo, PAGE_MARGIN, doc.y + 2, { width: contentWidth * 0.55 });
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

  // Banking info (left, below contact details)
  const bankInfoY = doc.y + 8;
  if (data.bankName) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(`Bank: ${data.bankName}`, PAGE_MARGIN, bankInfoY, { width: contentWidth * 0.55 });
  }
  if (data.accountHolderName) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(`Account holder: ${data.accountHolderName}`, PAGE_MARGIN, doc.y + 1, { width: contentWidth * 0.55 });
  }
  if (data.bankAccountNumber) {
    doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
      .text(`Account number: ${data.bankAccountNumber}`, PAGE_MARGIN, doc.y + 1, { width: contentWidth * 0.55 });
  }
  doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
    .text(`Currency: ${data.currency}`, PAGE_MARGIN, doc.y + 1, { width: contentWidth * 0.55 });

  // Save left-column bottom before drawing the meta box — the meta box uses
  // absolute Y coordinates which reset doc.y to the meta box's extent, not
  // the (taller) left column's extent. We need the real left-column bottom
  // for the dividerY calculation below.
  const leftColBottomY = doc.y;

  // Invoice meta box (right)
  const boxRight = pageWidth - PAGE_MARGIN;
  const boxLeft = boxRight - 210;
  const boxTop = headerY;
  const metaRows: [string, string][] = [
    ["INVOICE", data.invoiceNumber],
    ["Date", data.invoiceDate],
    ...(data.billingPeriod ? [["Period", data.billingPeriod] as [string, string]] : []),
    ...(data.paymentTerms ? [["Terms", data.paymentTerms] as [string, string]] : []),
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
  const dividerY = Math.max(leftColBottomY, boxY) + 16;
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

  // Columns: REF # | PROPERTY | DATE | DESCRIPTION | LABOUR | MATERIALS | TOTAL
  // Content width = pageWidth - 2*PAGE_MARGIN = 595 - 100 = 495pt
  // Layout: ref(55)+gap(4)+property(95)+gap(4)+date(55)+gap(4)+description(108)+gap(4)+labour(48)+gap(4)+materials(44)+~10pt gap+total(60) = 495pt
  const colW = {
    ref:         55,
    property:    95,
    date:        55,
    description: 108,
    labour:      48,
    materials:   44,
    total:       60,
  };
  const colX = {
    ref:         PAGE_MARGIN,
    property:    PAGE_MARGIN + colW.ref + 4,
    date:        PAGE_MARGIN + colW.ref + 4 + colW.property + 4,
    description: PAGE_MARGIN + colW.ref + 4 + colW.property + 4 + colW.date + 4,
    labour:      PAGE_MARGIN + colW.ref + 4 + colW.property + 4 + colW.date + 4 + colW.description + 4,
    materials:   PAGE_MARGIN + colW.ref + 4 + colW.property + 4 + colW.date + 4 + colW.description + 4 + colW.labour + 4,
    total:       pageWidth - PAGE_MARGIN - colW.total,
  };

  const ROW_PAD = 8;

  const drawTableHeader = (y: number) => {
    doc.rect(PAGE_MARGIN, y - 4, contentWidth, 22).fill(COLORS.black);
    doc.font(FONT_BOLD).fontSize(7).fillColor(COLORS.white);
    doc.text("REF / PROOF", colX.ref + 2,         y + 2, { width: colW.ref });
    doc.text("PROPERTY",    colX.property,          y + 2, { width: colW.property });
    doc.text("DATE",        colX.date,              y + 2, { width: colW.date });
    doc.text("DESCRIPTION", colX.description,       y + 2, { width: colW.description });
    doc.text("LABOUR",      colX.labour,            y + 2, { width: colW.labour, align: "right" });
    doc.text("MATERIALS",   colX.materials,          y + 2, { width: colW.materials, align: "right" });
    doc.text("TOTAL",       colX.total,              y + 2, { width: colW.total, align: "right" });
    return y + 22;
  };

  currentY = drawTableHeader(currentY);

  const pageBottom = doc.page.height - PAGE_MARGIN;
  let rowColorIdx = 0;

  for (const item of data.lineItems) {
    // Measure category height at the same font/size used to render it so multi-line
    // category names are fully accounted for in rowH and the descCellY offset.
    const catH = item.serviceCategory
      ? doc.font(FONT_BOLD).fontSize(6.5).heightOfString(item.serviceCategory.toUpperCase(), { width: colW.description })
      : 0;
    const DESCRIPTION_FONT_SIZE = 7.5;
    doc.font(FONT_REGULAR).fontSize(DESCRIPTION_FONT_SIZE);
    const compactDescription = compactInvoiceDescription(
      doc,
      item.description || " ",
      colW.description,
    );
    const descH = doc.heightOfString(compactDescription, { width: colW.description });
    const materialDetailLines = [
      // Work lines first: they explain the LABOUR column.
      ...(item.workLines ?? []).map(work =>
        `Labour: ${work.label} — ${formatAmount(work.amount, data.currency)}`,
      ),
      ...(item.materials ?? []).map(material =>
        `• ${material.label}${material.amount > 0 ? ` — ${formatAmount(material.amount, data.currency)}` : ""}`,
      ),
    ];
    doc.font(FONT_REGULAR).fontSize(6.5);
    const materialDetailHeights = materialDetailLines.map(line =>
      doc.heightOfString(line, { width: colW.description }),
    );
    const matSectionH = materialDetailHeights.length > 0
      ? 6 + materialDetailHeights.reduce((total, height) => total + height + 2, 0)
      : 0;
    const rowH = Math.max(item.proofPageUrl ? 60 : 28, ROW_PAD + catH + descH + matSectionH + ROW_PAD);

    if (currentY + rowH > pageBottom) {
      doc.addPage();
      currentY = PAGE_MARGIN;
      rowColorIdx = 0;
      currentY = drawTableHeader(currentY);
    }

    const rowBg = rowColorIdx % 2 === 0 ? COLORS.white : COLORS.veryLightGray;
    doc.rect(PAGE_MARGIN, currentY, contentWidth, rowH).fill(rowBg);

    const cellY = currentY + ROW_PAD;

    // Vertically centre the single-value columns (ref, property, date, labour,
    // materials, total) within the full row height.  The description column
    // stays top-aligned so its wrapped text flows naturally downward.
    const SINGLE_LINE_H = 9; // approx px height of one text line at 7.5pt
    const vCenterY = currentY + Math.round((rowH - SINGLE_LINE_H) / 2);

    // Ref + a compact QR code for this assignment's proof page.
    doc.font(FONT_BOLD).fontSize(7).fillColor(COLORS.accent)
      .text(item.assignmentNumber, colX.ref + 2, item.proofPageUrl ? cellY : vCenterY, { width: colW.ref });
    if (item.proofPageUrl) {
      try {
        const itemQr = await QRCode.toBuffer(item.proofPageUrl, { type: "png", width: 128, margin: 1 });
        doc.image(itemQr, colX.ref + 2, cellY + 11, { width: 40, height: 40 });
      } catch {
        // A PDF remains usable even when QR generation is unavailable.
      }
    }

    // Property
    doc.font(FONT_REGULAR).fontSize(7).fillColor(COLORS.black)
      .text(item.propertyName, colX.property, vCenterY, { width: colW.property });

    // Date
    doc.font(FONT_REGULAR).fontSize(7).fillColor(COLORS.darkGray)
      .text(item.serviceDate, colX.date, vCenterY, { width: colW.date });

    // Service category label + description (top-aligned)
    let descCellY = cellY;
    if (item.serviceCategory) {
      doc.font(FONT_BOLD).fontSize(6.5).fillColor(COLORS.medGray)
        .text(item.serviceCategory.toUpperCase(), colX.description, descCellY, { width: colW.description });
      descCellY += catH;
    }
    doc.font(FONT_REGULAR).fontSize(DESCRIPTION_FONT_SIZE).fillColor(COLORS.darkGray)
      .text(compactDescription, colX.description, descCellY, { width: colW.description });

    // Materials list below description
    if (materialDetailLines.length > 0) {
      let matY = descCellY + descH + 4;
      for (let index = 0; index < materialDetailLines.length; index++) {
        doc.font(FONT_REGULAR).fontSize(6.5).fillColor(COLORS.medGray)
          .text(materialDetailLines[index], colX.description, matY, { width: colW.description });
        matY += materialDetailHeights[index] + 2;
      }
    }

    // Labour (right-aligned, vertically centred)
    doc.font(FONT_REGULAR).fontSize(7.5).fillColor(COLORS.darkGray)
      .text(formatAmount(item.labourAmount, data.currency), colX.labour, vCenterY, { width: colW.labour, align: "right" });

    // Materials (right-aligned, vertically centred)
    doc.font(FONT_REGULAR).fontSize(7.5).fillColor(COLORS.darkGray)
      .text(formatAmount(item.materialsAmount, data.currency), colX.materials, vCenterY, { width: colW.materials, align: "right" });

    // Total (bold, right-aligned, vertically centred)
    doc.font(FONT_BOLD).fontSize(7.5).fillColor(COLORS.black)
      .text(formatAmount(item.amount, data.currency), colX.total, vCenterY, { width: colW.total, align: "right" });

    currentY += rowH;
    rowColorIdx++;
  }

  // ── Totals ───────────────────────────────────────────────────────────────────
  const TOTALS_MIN_HEIGHT = 220;
  if (currentY + TOTALS_MIN_HEIGHT > pageBottom) {
    doc.addPage();
    currentY = PAGE_MARGIN;
  }
  currentY += 10;
  const totalsLeft = pageWidth - PAGE_MARGIN - 240;

  const addTotal = (label: string, value: string, bold = false, big = false, color?: string) => {
    doc.font(bold ? FONT_BOLD : FONT_REGULAR)
      .fontSize(big ? 11 : 9)
      .fillColor(color ?? (bold ? COLORS.black : COLORS.darkGray));
    doc.text(label, totalsLeft, currentY, { width: 150 });
    doc.font(bold ? FONT_BOLD : FONT_REGULAR).fillColor(color ?? (bold ? COLORS.black : COLORS.darkGray))
      .text(value, totalsLeft + 155, currentY, { width: 85, align: "right" });
    currentY += big ? 18 : 14;
  };

  doc.moveTo(totalsLeft, currentY).lineTo(pageWidth - PAGE_MARGIN, currentY)
    .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();
  currentY += 6;

  addTotal("Labour subtotal", formatAmount(data.labourSubtotal, data.currency));
  addTotal("Materials & expenses subtotal", formatAmount(data.materialsSubtotal, data.currency));

  if (data.taxAmount > 0) {
    addTotal(data.taxDescription || "Tax", formatAmount(data.taxAmount, data.currency));
  }

  doc.moveTo(totalsLeft, currentY).lineTo(pageWidth - PAGE_MARGIN, currentY)
    .strokeColor(COLORS.black).lineWidth(1).stroke();
  currentY += 6;
  addTotal("INVOICE TOTAL", formatAmount(data.totalAmount, data.currency), true, true);

  if ((data.amountPaid ?? 0) > 0) {
    currentY += 4;
    addTotal("Amount paid", formatAmount(data.amountPaid!, data.currency));
    const remaining = data.remainingBalance ?? (data.totalAmount - data.amountPaid!);
    addTotal("Remaining balance", formatAmount(remaining, data.currency), true, false, COLORS.accent);
  }

  // ── Payment Instructions ──────────────────────────────────────────────────────
  if (data.paymentInstructions) {
    currentY += 12;
    doc.moveTo(PAGE_MARGIN, currentY).lineTo(pageWidth - PAGE_MARGIN, currentY)
      .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();
    currentY += 10;
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.black)
      .text("PAYMENT INSTRUCTIONS", PAGE_MARGIN, currentY);
    currentY += 14;
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.darkGray)
      .text(data.paymentInstructions, PAGE_MARGIN, currentY, { width: contentWidth });
    currentY = doc.y;
  }

  if (data.invoiceNotes) {
    currentY += 10;
    doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.medGray)
      .text(data.invoiceNotes, PAGE_MARGIN, currentY, { width: contentWidth });
    currentY = doc.y;
  }

  // The invoice-level QR gives clients a single destination for the complete
  // proof package, while line-item QR codes above open individual job proof pages.
  if (data.invoiceProofPageUrl) {
    const invoiceQrSize = 76;
    const proofBlockHeight = invoiceQrSize + 26;
    if (currentY + proofBlockHeight > pageBottom) {
      doc.addPage();
      currentY = PAGE_MARGIN;
    }
    currentY += 14;
    doc.roundedRect(PAGE_MARGIN, currentY, contentWidth, proofBlockHeight)
      .fillAndStroke(COLORS.veryLightGray, COLORS.lightGray);
    doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.black)
      .text("COMPLETE WORK PROOF", PAGE_MARGIN + 12, currentY + 14, { width: contentWidth - invoiceQrSize - 38 });
    doc.font(FONT_REGULAR).fontSize(7.5).fillColor(COLORS.darkGray)
      .text("Scan to view the proof page for every work item on this invoice.", PAGE_MARGIN + 12, currentY + 29, {
        width: contentWidth - invoiceQrSize - 38,
      });
    try {
      const invoiceQr = await QRCode.toBuffer(data.invoiceProofPageUrl, { type: "png", width: invoiceQrSize * 2, margin: 1 });
      doc.image(invoiceQr, pageWidth - PAGE_MARGIN - invoiceQrSize - 8, currentY + 8, {
        width: invoiceQrSize,
        height: invoiceQrSize,
      });
    } catch {
      doc.font(FONT_REGULAR).fontSize(7).fillColor(COLORS.medGray)
        .text(data.invoiceProofPageUrl, PAGE_MARGIN + 12, currentY + 48, { width: contentWidth - invoiceQrSize - 38 });
    }
  }

  return pdfToBuffer(doc);
}

// ─── Work Report PDF ──────────────────────────────────────────────────────────

async function renderPhotoGrid(
  doc: InstanceType<typeof PDFDocument>,
  photos: { buffer: Buffer; mimeType: string }[],
  startY: number,
  contentWidth: number,
  pageMargin: number,
): Promise<number> {
  if (photos.length === 0) return startY;
  const photoWidth = (contentWidth - 10) / 2;
  const photoHeight = 160;
  let col = 0;
  let y = startY;

  for (const photo of photos) {
    const x = pageMargin + col * (photoWidth + 10);
    if (y + photoHeight > doc.page.height - pageMargin * 2) {
      doc.addPage();
      y = pageMargin;
      col = 0;
    }
    try {
      doc.image(photo.buffer, x, y, { width: photoWidth, height: photoHeight, fit: [photoWidth, photoHeight] });
    } catch {
      // Skip unsupported image formats
    }
    col++;
    if (col >= 2) {
      col = 0;
      y += photoHeight + 10;
    }
  }
  if (col > 0) y += photoHeight + 10;
  return y;
}

export async function generateWorkReportPdf(data: WorkReportPdfData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: PAGE_MARGIN, bufferPages: true });
  const pageWidth = doc.page.width;
  const contentWidth = pageWidth - PAGE_MARGIN * 2;

  const title = workReportTypeLabel(data.invoiceType);

  // ── Cover header ─────────────────────────────────────────────────────────────
  doc.font(FONT_BOLD).fontSize(20).fillColor(COLORS.black)
    .text(title, PAGE_MARGIN, PAGE_MARGIN, { width: contentWidth });

  const providerLine = data.providerLegalName
    ? `${data.providerCompanyName}  ·  Contact: ${data.providerLegalName}  ·  ${data.clientOrgName}`
    : `${data.providerCompanyName}  ·  ${data.clientOrgName}`;
  doc.font(FONT_REGULAR).fontSize(10).fillColor(COLORS.darkGray)
    .text(providerLine, PAGE_MARGIN, doc.y + 4);
  doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.medGray)
    .text(`Invoice ${data.invoiceNumber}  ·  ${data.invoiceDate}`, PAGE_MARGIN, doc.y + 2);

  doc.moveTo(PAGE_MARGIN, doc.y + 10).lineTo(pageWidth - PAGE_MARGIN, doc.y + 10)
    .strokeColor(COLORS.black).lineWidth(1).stroke();

  // ── Group jobs by property ────────────────────────────────────────────────────
  const propertyMap = new Map<string, ProofJobData[]>();
  for (const job of data.jobs) {
    const key = job.propertyName || "Unknown Property";
    if (!propertyMap.has(key)) propertyMap.set(key, []);
    propertyMap.get(key)!.push(job);
  }

  for (const [propertyName, jobs] of propertyMap) {
    for (const [jobIndex, job] of jobs.entries()) {
      doc.addPage();

      // Keep the property heading on the first job page instead of spending a
      // mostly empty page on it.
      let jobHeaderY = PAGE_MARGIN;
      if (jobIndex === 0) {
        doc.font(FONT_BOLD).fontSize(16).fillColor(COLORS.black)
          .text(propertyName, PAGE_MARGIN, PAGE_MARGIN, { width: contentWidth });
        doc.moveTo(PAGE_MARGIN, doc.y + 6).lineTo(pageWidth - PAGE_MARGIN, doc.y + 6)
          .strokeColor(COLORS.black).lineWidth(1).stroke();
        jobHeaderY = doc.y + 14;
      }

      // Job header
      doc.font(FONT_BOLD).fontSize(13).fillColor(COLORS.black)
        .text(job.propertyName, PAGE_MARGIN, jobHeaderY, { width: contentWidth });

      const jobMeta: string[] = [`Assignment ${job.assignmentNumber}`, `Date: ${job.serviceDate}`];
      if (job.serviceCategory) jobMeta.push(`Category: ${job.serviceCategory}`);
      doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.medGray)
        .text(jobMeta.join("  ·  "), PAGE_MARGIN, doc.y + 4);

      // Provider identity
      if (job.providerCompanyName || job.providerLegalName) {
        const pLine = [job.providerCompanyName, job.providerLegalName ? `Contact: ${job.providerLegalName}` : undefined]
          .filter(Boolean).join("  ·  ");
        doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.darkGray)
          .text(pLine, PAGE_MARGIN, doc.y + 2);
      }

      doc.moveTo(PAGE_MARGIN, doc.y + 8).lineTo(pageWidth - PAGE_MARGIN, doc.y + 8)
        .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();

      let y = doc.y + 16;

      // Full approved work description
      doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray).text("APPROVED WORK DESCRIPTION", PAGE_MARGIN, y);
      y += 14;
      doc.font(FONT_REGULAR).fontSize(10).fillColor(COLORS.black)
        .text(job.description, PAGE_MARGIN, y, { width: contentWidth });
      y = doc.y + 12;

      // Breakdown
      if (job.breakdownItems.length > 0) {
        if (y + 30 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray).text("MATERIALS & EXPENSES", PAGE_MARGIN, y);
        y += 12;
        job.breakdownItems.forEach(bi => {
          if (y + 16 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
          doc.font(FONT_REGULAR).fontSize(9).fillColor(COLORS.black)
            .text(`• ${bi.label}`, PAGE_MARGIN, y, { continued: true, width: contentWidth - 80 });
          doc.text(`${data.currency} ${bi.amount.toFixed(2)}`, { width: 80, align: "right" });
          y = doc.y + 2;
        });
        y += 6;
      }

      // Before photos
      if (job.beforePhotoBuffers && job.beforePhotoBuffers.length > 0) {
        if (y + 30 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray)
          .text("BEFORE PHOTOS", PAGE_MARGIN, y);
        y += 14;
        y = await renderPhotoGrid(doc, job.beforePhotoBuffers, y, contentWidth, PAGE_MARGIN);
      }

      // Progress photos
      if (job.progressPhotoBuffers && job.progressPhotoBuffers.length > 0) {
        if (y + 30 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray)
          .text("PROGRESS PHOTOS", PAGE_MARGIN, y);
        y += 14;
        y = await renderPhotoGrid(doc, job.progressPhotoBuffers, y, contentWidth, PAGE_MARGIN);
      }

      // Completion photos
      if (job.completionPhotoBuffers.length > 0) {
        if (y + 30 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray)
          .text("COMPLETION PHOTOS", PAGE_MARGIN, y);
        y += 14;
        y = await renderPhotoGrid(doc, job.completionPhotoBuffers, y, contentWidth, PAGE_MARGIN);
      }

      // Completion receipt (single image uploaded with completion submission)
      if (job.receiptPhotoBuffer) {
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

      // Material receipts (from directJobReceiptsTable — multiple files)
      if (job.jobReceiptBuffers && job.jobReceiptBuffers.length > 0) {
        if (y + 30 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray)
          .text("MATERIAL RECEIPTS", PAGE_MARGIN, y);
        y += 14;
        for (const receipt of job.jobReceiptBuffers) {
          if (receipt.mimeType.startsWith("image/")) {
            const receiptHeight = 220;
            if (y + 30 + receiptHeight > doc.page.height - PAGE_MARGIN * 2) {
              doc.addPage(); y = PAGE_MARGIN;
            }
            // Filename label above the image
            doc.font(FONT_REGULAR).fontSize(7).fillColor(COLORS.medGray)
              .text(receipt.filename, PAGE_MARGIN, y, { width: contentWidth });
            y += 11;
            try {
              doc.image(receipt.buffer, PAGE_MARGIN, y, {
                width: contentWidth / 2,
                height: receiptHeight,
                fit: [contentWidth / 2, receiptHeight],
              });
              y += receiptHeight + 10;
            } catch { /* skip if image embedding fails */ }
          } else {
            // PDF receipt — embed filename reference only
            if (y + 16 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
            doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.medGray)
              .text(`[PDF Receipt: ${receipt.filename}]`, PAGE_MARGIN, y, { width: contentWidth });
            y += 14;
          }
        }
      }

      // Video proof section — only when the job has videos and a proof page URL
      if (job.proofPageUrl && job.videoCount && job.videoCount > 0) {
        const VIDEO_SECTION_MIN = 180;
        if (y + VIDEO_SECTION_MIN > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }

        // Section heading
        doc.font(FONT_BOLD).fontSize(9).fillColor(COLORS.darkGray)
          .text("VIDEO PROOF", PAGE_MARGIN, y);
        y += 14;

        // Divider
        doc.moveTo(PAGE_MARGIN, y).lineTo(pageWidth - PAGE_MARGIN, y)
          .strokeColor(COLORS.lightGray).lineWidth(0.5).stroke();
        y += 10;

        // Left column: thumbnail placeholders + links
        const linkColW = contentWidth - 120;
        const QR_SIZE = 100;

        // Per-video placeholder row
        for (let i = 0; i < job.videoCount; i++) {
          if (y + 20 > doc.page.height - PAGE_MARGIN * 2) { doc.addPage(); y = PAGE_MARGIN; }
          // Camera icon placeholder
          doc.rect(PAGE_MARGIN, y, 18, 14).fillAndStroke(COLORS.veryLightGray, COLORS.lightGray);
          doc.font(FONT_REGULAR).fontSize(6.5).fillColor(COLORS.medGray)
            .text("▶", PAGE_MARGIN + 5, y + 3, { width: 10 });
          doc.font(FONT_REGULAR).fontSize(8).fillColor(COLORS.black)
            .text(`Video ${i + 1}`, PAGE_MARGIN + 24, y + 2, { width: linkColW - 24 });
          y += 18;
        }

        y += 8;

        // "View on HASI" link
        doc.font(FONT_BOLD).fontSize(8).fillColor(COLORS.black)
          .text("View video proof on HASI:", PAGE_MARGIN, y);
        y += 13;
        doc.font(FONT_REGULAR).fontSize(7.5).fillColor("#1a56db")
          .text(job.proofPageUrl, PAGE_MARGIN, y, { width: linkColW, link: job.proofPageUrl, underline: true });
        y += 12;

        // QR code — generated from the proof URL
        try {
          const qrBuffer = await QRCode.toBuffer(job.proofPageUrl, { type: "png", width: QR_SIZE * 2, margin: 1 });
          const qrX = pageWidth - PAGE_MARGIN - QR_SIZE;
          const qrY = y - 55; // position alongside the link rows
          doc.image(qrBuffer, qrX, Math.max(PAGE_MARGIN, qrY), { width: QR_SIZE, height: QR_SIZE });
          doc.font(FONT_REGULAR).fontSize(6.5).fillColor(COLORS.medGray)
            .text("Scan to view", qrX, qrY + QR_SIZE + 2, { width: QR_SIZE, align: "center" });
        } catch { /* QR generation is best-effort */ }

        y += 14;
      }
    }
  }

  return pdfToBuffer(doc);
}

// ─── Backwards-compat alias ───────────────────────────────────────────────────
// admin-direct.ts still imports generateProofOfWorkPdf by the old name.
// Bridge it to generateWorkReportPdf using the old ProofOfWorkPdfData shape.

export async function generateProofOfWorkPdf(data: ProofOfWorkPdfData): Promise<Buffer> {
  return generateWorkReportPdf({
    invoiceType: undefined,
    providerCompanyName: data.providerName,
    providerLegalName: data.contactPerson,
    clientOrgName: data.clientOrgName,
    invoiceNumber: data.invoiceNumber,
    invoiceDate: data.invoiceDate,
    currency: data.currency,
    jobs: data.jobs,
  });
}
