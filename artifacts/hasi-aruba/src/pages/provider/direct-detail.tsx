import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useI18n } from '@/contexts/i18n-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Building2, CalendarDays, MapPin, AlertCircle, Lock } from 'lucide-react';


interface DirectAssignmentDetail {
  id: string;
  assignmentNumber: string;
  assignmentType: string;
  status: string;
  propertyName: string;
  title: string;
  description: string;
  priority: string | null;
  estimatedBudget: number | null;
  requestedCompletionDate: string | null;
  appointmentDatetime: string | null;
  accessInstructions: string | null;
  mediaJson: string;
  clientOrg: { id: string | undefined; name: string | undefined };
  inviteId: string;
  inviteStatus: string;
  invitedAt: string;
  respondedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function statusLabel(s: string) {
  const map: Record<string, string> = {
    invited: 'Invited', accepted: 'Accepted', declined: 'Declined',
    locked_out: 'Locked Out', in_progress: 'In Progress',
    provider_marked_complete: 'Submitted for Review', admin_approved: 'Approved',
    ready_for_invoice: 'Invoice Ready', invoiced: 'Invoiced', cancelled: 'Cancelled',
  };
  return map[s] ?? s;
}

function inviteBadge(status: string) {
  const colours: Record<string, string> = {
    invited:  'bg-blue-100 text-blue-700',
    accepted: 'bg-green-100 text-green-700',
    declined: 'bg-red-100 text-red-700',
    locked_out: 'bg-gray-100 text-gray-500',
  };
  return (
    <span className={`inline-flex items-center text-xs font-medium px-2 py-0.5 rounded-full ${colours[status] ?? colours.invited}`}>
      {statusLabel(status)}
    </span>
  );
}

export default function ProviderDirectDetailPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<DirectAssignmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/provider/direct/assignments/${params.id}`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => { setData(d); setLoading(false); })
      .catch(() => { setError(t('direct.loadError')); setLoading(false); });
  }, [params.id]);

  let media: Array<{ url: string; mediaType: string }> = [];
  try { media = data ? JSON.parse(data.mediaJson) : []; } catch { media = []; }

  return (
    <ProviderLayout>
      <div className="max-w-3xl">
        {/* Back */}
        <Button variant="ghost" size="sm" className="mb-4 -ml-1 text-muted-foreground" onClick={() => navigate('/provider/direct')}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          {t('direct.backToList')}
        </Button>

        {loading && <div className="h-64 rounded-xl bg-muted animate-pulse" />}

        {error && (
          <Card>
            <CardContent className="flex items-center gap-3 py-10 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              {error}
            </CardContent>
          </Card>
        )}

        {!loading && !error && data && (
          <div className="space-y-5">
            {/* Header card */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-mono text-muted-foreground">{data.assignmentNumber}</span>
                      {inviteBadge(data.inviteStatus)}
                    </div>
                    <CardTitle className="text-lg">{data.title}</CardTitle>
                    <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5" />
                      {data.clientOrg?.name}
                    </p>
                  </div>
                  {data.priority && (
                    <Badge variant="outline" className="capitalize">{data.priority}</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Property */}
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">{t('direct.property')}</p>
                  <p className="font-medium">{data.propertyName}</p>
                </div>

                {/* Description */}
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">{t('direct.description')}</p>
                  <p className="text-sm whitespace-pre-wrap">{data.description}</p>
                </div>

                {/* Budget + dates */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {data.estimatedBudget != null && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">{t('direct.estimatedBudget')}</p>
                      <p className="font-medium">AWG {data.estimatedBudget.toLocaleString()}</p>
                    </div>
                  )}
                  {data.requestedCompletionDate && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">{t('direct.completionDate')}</p>
                      <p className="font-medium flex items-center gap-1.5">
                        <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
                        {data.requestedCompletionDate}
                      </p>
                    </div>
                  )}
                  {data.appointmentDatetime && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">{t('direct.appointment')}</p>
                      <p className="font-medium">{data.appointmentDatetime}</p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Access instructions — only after acceptance */}
            {data.accessInstructions ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-secondary" />
                    {t('direct.accessInstructions')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm whitespace-pre-wrap">{data.accessInstructions}</p>
                </CardContent>
              </Card>
            ) : data.inviteStatus === 'invited' && (
              <Card className="border-dashed">
                <CardContent className="flex items-center gap-3 py-5 text-muted-foreground">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span className="text-sm">{t('direct.accessLocked')}</span>
                </CardContent>
              </Card>
            )}

            {/* Media */}
            {media.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">{t('direct.media')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {media.map((m, i) => (
                      m.mediaType === 'photo'
                        ? <img key={i} src={m.url} alt="" className="w-full aspect-square object-cover rounded-lg border" />
                        : (
                          <a key={i} href={m.url} target="_blank" rel="noreferrer"
                            className="flex items-center gap-2 text-xs text-secondary underline p-3 border rounded-lg hover:bg-muted">
                            {t('direct.document')} {i + 1}
                          </a>
                        )
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Invited at */}
            <p className="text-xs text-muted-foreground">
              {t('direct.invitedAt')} {new Date(data.invitedAt).toLocaleString()}
            </p>
          </div>
        )}
      </div>
    </ProviderLayout>
  );
}
