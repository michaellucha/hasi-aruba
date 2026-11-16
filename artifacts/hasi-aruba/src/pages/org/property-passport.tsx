import { useEffect, useState } from 'react';
import { Link, useParams } from 'wouter';
import { format } from 'date-fns';
import { calendarDate } from '@/lib/utils';
import { ArrowLeft, Building2, Calendar, ExternalLink, FileText, Image as ImageIcon, Loader2, MapPin, Receipt, User, Wrench } from 'lucide-react';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { normalizeOrgMedia, orgMediaProxyPath, type OrgMediaAttachment } from '@/lib/org-media';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface PassportInvoice {
  id: string; invoiceNumber: string | null; invoiceDate: string | null; status: 'paid' | 'unpaid';
  currency: string; jobAmount: number; totalAmount: number;
}
interface PassportJob {
  id: string; assignmentNumber: string; title: string; description: string | null; status: string;
  categoryName: string | null; createdAt: string; completionDate: string | null;
  completionDescription: string | null; completionSubmittedAt: string | null; completionReceiptUrl: string | null;
  mediaJson: unknown; completionImagesJson: unknown; assignedProvider: { name: string } | null;
  agreedAmount: number | null; invoices: PassportInvoice[];
}
interface PassportData {
  property: { id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null; isActive: boolean };
  openRequests: PassportJob[];
  completedJobs: PassportJob[];
}

const STATUS_STYLES: Record<string, string> = {
  draft: 'bg-gray-50 text-gray-700', invited: 'bg-blue-50 text-blue-700',
  accepted: 'bg-purple-50 text-purple-700', in_progress: 'bg-blue-50 text-blue-700',
  provider_marked_complete: 'bg-teal-50 text-teal-700', changes_requested: 'bg-orange-50 text-orange-700',
  admin_approved: 'bg-green-50 text-green-700', ready_for_invoice: 'bg-green-50 text-green-700',
  invoiced: 'bg-green-50 text-green-700', completed: 'bg-gray-50 text-gray-600',
};
function statusLabel(status: string) {
  return status.replace(/_/g, ' ').replace(/\b\w/g, value => value.toUpperCase());
}
function money(amount: number, currency: string) {
  return `${currency} ${Number(amount).toFixed(2)}`;
}

function Attachment({ attachment, token }: { attachment: OrgMediaAttachment; token: string | null }) {
  const proxyPath = orgMediaProxyPath(attachment.url);
  const [href, setHref] = useState<string | null>(proxyPath ? null : attachment.url);
  useEffect(() => {
    if (!proxyPath || !token) return;
    let active = true;
    let objectUrl: string | null = null;
    fetch(`${API}/api/storage/objects/${proxyPath}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.blob();
      })
      .then(blob => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setHref(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [proxyPath, token]);
  return (
    <a href={href ?? undefined} target="_blank" rel="noreferrer"
      className={`inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2.5 py-2 text-xs ${href ? 'hover:bg-muted' : 'pointer-events-none text-muted-foreground'}`}>
      {href ? <ImageIcon className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {attachment.name}
    </a>
  );
}

function HistoryCard({ job, token }: { job: PassportJob; token: string | null }) {
  const attachments = [...normalizeOrgMedia(job.mediaJson), ...normalizeOrgMedia(job.completionImagesJson), ...normalizeOrgMedia(job.completionReceiptUrl)];
  const date = job.completionDate ?? job.completionSubmittedAt ?? job.createdAt;
  return (
    <Card>
      <CardContent className="p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link href={`/org/requests/${job.id}`} className="font-mono text-xs font-semibold text-secondary hover:underline">
              {job.assignmentNumber}
            </Link>
            <h3 className="font-semibold mt-1">{job.title}</h3>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${STATUS_STYLES[job.status] ?? 'bg-muted text-muted-foreground'}`}>
            {statusLabel(job.status)}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Wrench className="h-3.5 w-3.5" />{job.categoryName ?? 'Uncategorized'}</span>
          <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{format(calendarDate(date), 'MMM d, yyyy')}</span>
          <span className="inline-flex items-center gap-1"><User className="h-3.5 w-3.5" />{job.assignedProvider?.name ?? 'Not assigned'}</span>
        </div>
        {job.description && <div><p className="text-xs font-medium text-muted-foreground">Work description</p><p className="text-sm whitespace-pre-wrap mt-1">{job.description}</p></div>}
        {job.completionDescription && <div><p className="text-xs font-medium text-muted-foreground">Completion notes</p><p className="text-sm whitespace-pre-wrap mt-1">{job.completionDescription}</p></div>}
        {attachments.length > 0 && <div className="flex flex-wrap gap-2">{attachments.map((attachment, index) => <Attachment key={`${attachment.url}-${index}`} attachment={attachment} token={token} />)}</div>}
        {(job.agreedAmount != null || job.invoices.length > 0) && (
          <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
            <p className="text-xs font-semibold">Authorized cost information</p>
            {job.agreedAmount != null && <p className="text-sm">Agreed amount: AWG {Number(job.agreedAmount).toFixed(2)}</p>}
            {job.invoices.map(invoice => (
              <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <Link href={`/org/invoices/${invoice.id}`} className="inline-flex items-center gap-1 text-secondary hover:underline">
                  <Receipt className="h-3.5 w-3.5" />{invoice.invoiceNumber ?? 'Invoice'}
                </Link>
                <span>{money(invoice.jobAmount, invoice.currency)} · {invoice.status === 'paid' ? 'Paid' : 'Unpaid'}</span>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-3 pt-1">
          <Link href={`/org/requests/${job.id}`} className="text-xs font-medium text-secondary hover:underline">Open job details</Link>
          {job.invoices[0] && <Link href={`/org/invoices/${job.invoices[0].id}`} className="text-xs font-medium text-secondary hover:underline">Open invoice</Link>}
        </div>
      </CardContent>
    </Card>
  );
}

export default function OrgPropertyPassportPage() {
  const { token } = useOrgAuth();
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<PassportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    if (!token || !params.id) return;
    fetch(`${API}/api/org/properties/${encodeURIComponent(params.id)}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async response => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<PassportData>;
      })
      .then(setData)
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [token, params.id]);

  return (
    <OrgLayout title="Property Passport" maxWidth="max-w-5xl">
      <div className="space-y-6">
        <Link href="/org/properties">
          <Button variant="ghost" size="sm" className="-ml-2 mb-2 gap-1 text-slate-600 hover:text-slate-900 font-semibold text-xs">
            <ArrowLeft className="h-4 w-4" /> Back to properties
          </Button>
        </Link>
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
            <p className="text-xs text-muted-foreground mt-2">Loading property passport…</p>
          </div>
        ) : notFound || !data ? (
          <Card className="border-dashed bg-white">
            <CardContent className="py-14 text-center">
              <Building2 className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
              <p className="font-bold text-base text-slate-800">Property not found</p>
              <p className="text-xs text-muted-foreground mt-1">This property is not assigned to your organization.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            <Card className="border border-slate-200 bg-white shadow-2xs">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">{data.property.name}</h1>
                    <p className="mt-1 flex items-start gap-1 text-sm text-slate-600">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                      {data.property.address}
                    </p>
                    {data.property.accessInstructions && (
                      <p className="mt-3 text-xs bg-slate-50 p-2.5 rounded-md border border-slate-200/70 text-slate-700 font-mono">
                        Access: {data.property.accessInstructions}
                      </p>
                    )}
                    {data.property.mapLink && (
                      <a
                        href={data.property.mapLink}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                      >
                        View map <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <section>
              <h2 className="mb-3 text-lg font-bold text-[#062B4F]">Open Service Requests ({data.openRequests.length})</h2>
              {data.openRequests.length ? (
                <div className="space-y-3">
                  {data.openRequests.map((job) => (
                    <HistoryCard key={job.id} job={job} token={token} />
                  ))}
                </div>
              ) : (
                <Card className="border-dashed bg-white">
                  <CardContent className="py-8 text-center text-xs text-muted-foreground">
                    No active maintenance requests for this property.
                  </CardContent>
                </Card>
              )}
            </section>

            <section>
              <h2 className="mb-3 text-lg font-bold text-[#062B4F]">Verified Completion History ({data.completedJobs.length})</h2>
              {data.completedJobs.length ? (
                <div className="space-y-3">
                  {data.completedJobs.map((job) => (
                    <HistoryCard key={job.id} job={job} token={token} />
                  ))}
                </div>
              ) : (
                <Card className="border-dashed bg-white">
                  <CardContent className="py-8 text-center text-xs text-muted-foreground">
                    <FileText className="mx-auto mb-2 h-5 w-5 text-slate-400" />
                    No completed jobs recorded yet.
                  </CardContent>
                </Card>
              )}
            </section>
          </div>
        )}
      </div>
    </OrgLayout>
  );
}
