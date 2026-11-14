/**
 * "Job summary" PDF sent to the customer on WhatsApp when they confirm a job is done.
 * A plain record of the job and the amount the customer confirmed paying. It is NOT an invoice:
 * the provider's own invoice (provider portal) stays the official document. Same plain style
 * as the Hasi fee statement (pdfkit, Helvetica).
 */
import PDFDocument from "pdfkit";

export type JobSummaryData = {
  requestNumber: string; jobNumber: string; title: string; category: string; area: string;
  providerName: string; completedOn: string; amountPaidAwg: number; warrantyInfo: string | null;
  completionNotes: string | null; lang: "en" | "es";
};

const L = {
  en: { title: "Job summary", sub: "Home repair through Hasi Aruba", request: "Request", job: "Job", work: "Work", area: "Area",
        provider: "Provider", done: "Completed", paid: "Amount you confirmed paying", warranty: "Warranty", notes: "Provider notes",
        foot: "This summary is not an invoice. Ask your provider for their invoice if you need one. Questions: support@hasiaruba.com" },
  es: { title: "Resumen del trabajo", sub: "Reparación del hogar a través de Hasi Aruba", request: "Solicitud", job: "Trabajo", work: "Trabajo", area: "Zona",
        provider: "Proveedor", done: "Completado", paid: "Monto que confirmaste pagar", warranty: "Garantía", notes: "Notas del proveedor",
        foot: "Este resumen no es una factura. Pide a tu proveedor su factura si la necesitas. Preguntas: support@hasiaruba.com" },
};

export function generateJobSummaryPdf(d: JobSummaryData): Promise<Buffer> {
  const l = L[d.lang];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const width = doc.page.width - 96;

    doc.font("Helvetica-Bold").fontSize(19).fillColor("#0B2545").text(l.title, 48, 48, { width });
    doc.font("Helvetica").fontSize(9).fillColor("#667085").text(l.sub, 48, doc.y + 3);
    doc.moveTo(48, doc.y + 10).lineTo(doc.page.width - 48, doc.y + 10).strokeColor("#D0D5DD").lineWidth(0.7).stroke();
    doc.y += 24;

    const row = (label: string, value: string) => {
      const y = doc.y;
      doc.font("Helvetica").fontSize(9).fillColor("#475467").text(label, 48, y, { width: width * 0.35 });
      doc.font("Helvetica-Bold").fontSize(10).fillColor("#101828").text(value, 48 + width * 0.35, y, { width: width * 0.65 });
      doc.y = Math.max(doc.y, y + 16) + 4;
    };
    row(l.request, d.requestNumber);
    row(l.job, d.jobNumber);
    row(l.work, `${d.category} – ${d.title}`);
    row(l.area, d.area);
    row(l.provider, d.providerName);
    row(l.done, d.completedOn);
    doc.y += 6;
    doc.rect(48, doc.y, width, 34).fillColor("#F2F4F7").fill();
    const boxY = doc.y + 11;
    doc.font("Helvetica").fontSize(10).fillColor("#344054").text(l.paid, 60, boxY, { width: width * 0.6 });
    doc.font("Helvetica-Bold").fontSize(12).fillColor("#0B2545")
      .text(`AWG ${d.amountPaidAwg.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 48 + width * 0.6, boxY - 1, { width: width * 0.4 - 12, align: "right" });
    doc.y = boxY + 34;
    if (d.warrantyInfo) row(l.warranty, d.warrantyInfo);
    if (d.completionNotes) row(l.notes, d.completionNotes);
    doc.font("Helvetica").fontSize(8).fillColor("#667085").text(l.foot, 48, doc.page.height - 90, { width });
    doc.end();
  });
}
