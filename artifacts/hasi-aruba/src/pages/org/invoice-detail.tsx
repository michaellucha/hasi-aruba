/**
 * /org/invoices/:id — invoice detail view for the org portal.
 *
 * API: GET /api/org/invoices/:id → OrgInvoiceDetail
 *
 * Shows: invoice number, billing date, property, service type, included jobs,
 * line amounts, total, status, paid date, and PDF link (when available).
 */
import { useState, useEffect } from 'react';
import { Link, useParams } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Loader2, ArrowLeft, CheckCircle2, Clock,
  FileText, ExternalLink, Receipt,
} from 'lucide-react';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface InvoiceJobDetail {
  assignmentId: string;
  assignmentNumber: string | null;
  propertyName: string | null;
  title: string | null;
  categoryId: string | null;
  completionDate: string | null;
  completionDescription: string | null;
  amount: number;
}

interface OrgInvoiceDetail {
  id: string;
  invoiceNumber: string | null;
  invoiceType: string;
  billingPeriod: string | null;
  invoiceDate: string | null;
  orgStatus: 'paid' | 'unpaid';
  totalAmount: number;
  currency: string;
  paidAt: string | null;
  hasPdf: boolean;
  pdfUrl: string | null;
  createdAt: string;
  jobs: InvoiceJobDetail[];
}

const SERVICE_TYPE_LABELS: Record<string, string> = {
  general_maintenance: 'Maintenance',
  air_conditioning: 'AC Service',
};

function serviceLabel(type: string): string {
  return SERVICE_TYPE_LABELS[type] ?? type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function formatAmount(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(2)}`;
}

function StatusBadge({ status }: { status: 'paid' | 'unpaid' }) {
  if (status === 'paid') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-green-50 text-green-700 border border-green-200">
        <CheckCircle2 className="h-4 w-4" />
        Paid ✓
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-yellow-50 text-yellow-700 border border-yellow-200">
      <Clock className="h-4 w-4" />
      To Be Paid
    </span>
  );
}

export default function OrgInvoiceDetailPage() {
  const { token } = useOrgAuth();
  const params = useParams<{ id: string }>();
  const [invoice, setInvoice] = useState<OrgInvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token || !params.id) return;
    fetch(`${API}/api/org/invoices/${params.id}`, { headers: authHeaders })
      .then(async res => {
        if (res.status === 404) { setNotFound(true); return; }
        if (!res.ok) { setNotFound(true); return; }
        const data = await res.json() as OrgInvoiceDetail;
        setInvoice(data);
      })
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, params.id]);

  return (
    <OrgLayout title="Invoice Detail">
      <div className="container mx-auto px-4 sm:px-6 max-w-2xl py-6">
        {/* Back nav */}
        <Link href="/org/invoices">
          <Button variant="ghost" size="sm" className="mb-4 -ml-2 gap-1 text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
            Back to invoices
          </Button>
        </Link>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : notFound || !invoice ? (
          <Card className="border-dashed">
            <CardContent className="py-14 text-center">
              <Receipt className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
              <p className="font-medium mb-1">Invoice not found</p>
              <p className="text-sm text-muted-foreground">This invoice may not exist or may not belong to your organization.</p>
              <Link href="/org/invoices">
                <Button size="sm" className="mt-4" style={{ background: '#10A6A6' }}>
                  View all invoices
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {/* Header card */}
            <Card>
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">
                        {serviceLabel(invoice.invoiceType)}
                      </span>
                    </div>
                    {invoice.invoiceNumber && (
                      <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>
                        {invoice.invoiceNumber}
                      </h1>
                    )}
                    {invoice.billingPeriod && (
                      <p className="text-sm text-muted-foreground mt-0.5">
                        Billing period: {invoice.billingPeriod}
                      </p>
                    )}
                    {invoice.invoiceDate && (
                      <p className="text-sm text-muted-foreground">
                        Invoice date: {invoice.invoiceDate}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <StatusBadge status={invoice.orgStatus} />
                    {invoice.paidAt && (
                      <span className="text-xs text-muted-foreground">
                        Paid {new Date(invoice.paidAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Jobs list */}
            <Card>
              <CardContent className="p-5">
                <h2 className="font-semibold text-sm mb-3" style={{ color: '#062B4F' }}>
                  Included Jobs
                </h2>
                {invoice.jobs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No jobs linked to this invoice.</p>
                ) : (
                  <div className="divide-y">
                    {invoice.jobs.map((job, idx) => (
                      <div key={idx} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            {job.assignmentNumber && (
                              <span className="font-mono text-xs font-semibold text-muted-foreground block mb-0.5">
                                {job.assignmentNumber}
                              </span>
                            )}
                            {job.propertyName && (
                              <p className="text-sm font-medium">{job.propertyName}</p>
                            )}
                            {job.title && (
                              <p className="text-xs text-muted-foreground mt-0.5 truncate">{job.title}</p>
                            )}
                            {job.completionDate && (
                              <p className="text-xs text-muted-foreground mt-0.5">
                                Completed: {job.completionDate}
                              </p>
                            )}
                            {job.completionDescription && (
                              <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                                {job.completionDescription}
                              </p>
                            )}
                          </div>
                          <span className="font-semibold text-sm shrink-0" style={{ color: '#062B4F' }}>
                            {formatAmount(job.amount, invoice.currency)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Total */}
                <div className="flex items-center justify-between pt-3 mt-3 border-t">
                  <span className="font-bold text-sm">Total</span>
                  <span className="font-bold text-base" style={{ color: '#062B4F' }}>
                    {formatAmount(invoice.totalAmount, invoice.currency)}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* PDF download */}
            {invoice.hasPdf && invoice.pdfUrl && (
              <a href={invoice.pdfUrl} target="_blank" rel="noopener noreferrer">
                <Button
                  className="w-full gap-2"
                  variant="outline"
                >
                  <ExternalLink className="h-4 w-4" />
                  View / Download PDF
                </Button>
              </a>
            )}
          </div>
        )}
      </div>
    </OrgLayout>
  );
}
