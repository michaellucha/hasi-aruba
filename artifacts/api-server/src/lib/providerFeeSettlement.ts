import PDFDocument from "pdfkit";
import { createHash } from "crypto";

export interface SettlementPdfItem {
  source: "hasi_direct" | "hasi_public";
  jobNumber: string;
  propertyName: string;
  serviceDate: string;
  description: string;
  labourAmount: number;
  materialsAmount: number;
  feeRate: number | null;
  feeBasis: string | null;
  amountDue: number;
}

export interface SettlementPdfData {
  statementNumber: string;
  periodStart: string;
  periodEnd: string;
  providerName: string;
  status: string;
  paymentReference?: string | null;
  paidDate?: string | null;
  items: SettlementPdfItem[];
  totalDueAwg: number;
}

export function roundAwg(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function calculateRuleFee(labourAmount: number, percentage: number): number {
  if (!Number.isFinite(labourAmount) || !Number.isFinite(percentage)) return 0;
  return roundAwg(Math.max(0, labourAmount) * Math.max(0, percentage) / 100);
}

export function hashStatementShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function pdfBuffer(doc: InstanceType<typeof PDFDocument>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

function money(value: number): string {
  return `AWG ${roundAwg(value).toFixed(2)}`;
}

/**
 * A deliberately plain, printable Hasi fee statement. The source and the
 * labour/materials calculation are explicit on every line so the document is
 * useful for both Public and Direct work without exposing internal rule IDs.
 */
export async function generateProviderFeeStatementPdf(data: SettlementPdfData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 48 });
  const width = doc.page.width - 96;
  const bottom = doc.page.height - 48;

  const header = () => {
    doc.font("Helvetica-Bold").fontSize(19).fillColor("#0B2545")
      .text("Hasi Fee Statement", 48, 48, { width });
    doc.font("Helvetica").fontSize(9).fillColor("#667085")
      .text("Provider settlement • Hasi Aruba", 48, doc.y + 3);
    doc.moveTo(48, doc.y + 10).lineTo(doc.page.width - 48, doc.y + 10)
      .strokeColor("#D0D5DD").lineWidth(0.7).stroke();
    const metaY = doc.y + 22;
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#101828")
      .text(data.providerName, 48, metaY, { width: width * 0.55 });
    doc.font("Helvetica").fontSize(9).fillColor("#475467")
      .text(`Statement ${data.statementNumber}`, 48, doc.y + 4)
      .text(`Period ${data.periodStart} – ${data.periodEnd}`, 48, doc.y + 2);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(data.status === "paid" ? "#027A48" : "#101828")
      .text(data.status === "paid" ? "PAID" : data.status.toUpperCase().replace("_", " "), 48 + width * 0.7, metaY, {
        width: width * 0.3,
        align: "right",
      });
    if (data.paidDate) {
      doc.font("Helvetica").fontSize(8).fillColor("#475467")
        .text(`Paid date: ${data.paidDate}`, 48 + width * 0.55, doc.y + 4, { width: width * 0.45, align: "right" });
    }
    return doc.y + 20;
  };

  let y = header();
  const drawTableHeader = () => {
    doc.rect(48, y, width, 24).fill("#0B2545");
    doc.font("Helvetica-Bold").fontSize(7).fillColor("#FFFFFF")
      .text("SOURCE / JOB", 54, y + 8, { width: 82 })
      .text("PROPERTY / DATE", 140, y + 8, { width: 105 })
      .text("CALCULATION", 249, y + 8, { width: 170 })
      .text("FEE", 425, y + 8, { width: 70, align: "right" });
    y += 31;
  };

  drawTableHeader();
  for (const [index, item] of data.items.entries()) {
    const calc = `${money(item.labourAmount)} labour + ${money(item.materialsAmount)} materials`;
    const rule = item.feeRate == null
      ? "Existing Public fee"
      : `${item.feeRate}% of labour only`;
    const rowHeight = 45;
    if (y + rowHeight > bottom - 65) {
      doc.addPage();
      y = 48;
      drawTableHeader();
    }
    doc.rect(48, y - 4, width, rowHeight).fill(index % 2 === 0 ? "#FFFFFF" : "#F8FAFC");
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#101828")
      .text(`${item.source === "hasi_direct" ? "Hasi Direct" : "Hasi Public"}\n${item.jobNumber}`, 54, y + 3, { width: 82 });
    doc.font("Helvetica").fontSize(7.5).fillColor("#344054")
      .text(`${item.propertyName || "—"}\n${item.serviceDate || "—"}`, 140, y + 3, { width: 105 });
    doc.font("Helvetica").fontSize(7.2).fillColor("#475467")
      .text(`${item.description || "Service fee"}\n${calc}\n${rule}`, 249, y + 2, { width: 170 });
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#101828")
      .text(money(item.amountDue), 425, y + 14, { width: 70, align: "right" });
    y += rowHeight;
  }

  if (data.items.length === 0) {
    doc.font("Helvetica").fontSize(9).fillColor("#667085")
      .text("No fee items included.", 54, y + 8);
    y += 35;
  }

  doc.moveTo(340, y + 4).lineTo(528, y + 4).strokeColor("#98A2B3").stroke();
  doc.font("Helvetica-Bold").fontSize(12).fillColor("#101828")
    .text("Total due", 340, y + 16, { width: 100 })
    .text(money(data.totalDueAwg), 440, y + 16, { width: 88, align: "right" });
  if (data.paymentReference) {
    doc.font("Helvetica").fontSize(8).fillColor("#475467")
      .text(`Payment reference: ${data.paymentReference}`, 340, y + 37, { width: 188, align: "right" });
  }
  doc.font("Helvetica").fontSize(7.5).fillColor("#667085")
    .text("This statement records Hasi fees due from the provider. Direct fees are calculated on labour only; listed materials do not increase the fee.", 48, bottom - 12, { width });

  return pdfBuffer(doc);
}