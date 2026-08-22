import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Handshake, ChevronRight, AlertCircle, Building2, Lock, Plus } from 'lucide-react';

// Minimal shape returned for locked_out / declined invites (no private job data)
interface DirectAssignmentOutcome {
  id: string;
  assignmentNumber: string;
  assignmentType: string;
  inviteStatus: 'locked_out' | 'declined';
  invitedAt?: string;
  respondedAt?: string | null;
  // Full-detail fields absent for these statuses
  status?: undefined;
  propertyName?: undefined;
  title?: undefined;
  priority?: undefined;
  labourPrice?: undefined;
  requestedCompletionDate?: undefined;
  clientOrg?: undefined;
}

// Full shape returned for all other invite statuses
interface DirectAssignmentFull {
  id: string;
  assignmentNumber: string;
  assignmentType: string;
  status: string;
  propertyName: string;
  title: string;
  priority: string | null;
  labourPrice: number | null;
  requestedCompletionDate: string | null;
  inviteStatus: string;
  invitedAt: string;
  clientOrg: { id: string | undefined; name: string | undefined };
  createdAt: string;
}

type DirectAssignmentSummary = DirectAssignmentOutcome | DirectAssignmentFull;

function statusBadge(status: string) {
  const map: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
    draft:                   { label: 'Draft',             variant: 'secondary' },
    invited:                 { label: 'Invited',           variant: 'default' },
    accepted:                { label: 'Accepted',          variant: 'default' },
    declined:                { label: 'Declined',          variant: 'destructive' },
    in_progress:             { label: 'In Progress',       variant: 'default' },
    provider_marked_complete:{ label: 'Submitted',         variant: 'default' },
    admin_approved:          { label: 'Approved',          variant: 'default' },
    ready_for_invoice:       { label: 'Invoice Ready',     variant: 'default' },
    invoiced:                { label: 'Invoiced',          variant: 'secondary' },
    cancelled:               { label: 'Cancelled',         variant: 'destructive' },
    locked_out:              { label: 'Locked Out',        variant: 'secondary' },
  };
  const info = map[status] ?? { label: status, variant: 'secondary' as const };
  return <Badge variant={info.variant}>{info.label}</Badge>;
}

function priorityBadge(priority: string | null | undefined) {
  if (!priority) return null;
  const colours: Record<string, string> = {
    urgent: 'bg-red-100 text-red-700',
    high:   'bg-orange-100 text-orange-700',
    normal: 'bg-blue-100 text-blue-700',
    low:    'bg-gray-100 text-gray-600',
  };
  return (
    <span className={`text-xs font-medium px-1.5 py-0.5 rounded capitalize ${colours[priority] ?? colours.normal}`}>
      {priority}
    </span>
  );
}

export default function ProviderDirectPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const { token } = useAuth();
  const [assignments, setAssignments] = useState<DirectAssignmentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/direct/assignments', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(data => { setAssignments(Array.isArray(data) ? data : []); setLoading(false); })
      .catch(err => { setError(err === 403 ? t('direct.noAccess') : t('direct.loadError')); setLoading(false); });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ProviderLayout>
      <div className="max-w-4xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary/10 shrink-0">
              <Handshake className="h-5 w-5 text-secondary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-display font-bold text-foreground">{t('direct.title')}</h1>
              <p className="text-sm text-muted-foreground">{t('direct.subtitle')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!loading && !error && assignments.filter(a => a.inviteStatus === 'invited').length > 0 && (
              <Badge className="bg-secondary text-secondary-foreground">
                {assignments.filter(a => a.inviteStatus === 'invited').length} new
              </Badge>
            )}
            <Button size="sm" onClick={() => navigate('/provider/direct/create')}>
              <Plus className="h-4 w-4 mr-1.5" />Create New Job
            </Button>
          </div>
        </div>

        {!loading && !error && assignments.some(a => a.inviteStatus === 'invited') && (
          <div className="mb-4 rounded-xl border border-secondary/25 bg-[#EAF9F7] px-4 py-3 text-sm text-secondary">
            <span className="font-semibold">New Direct request</span>
            {assignments.filter(a => a.inviteStatus === 'invited').length > 1 ? 's' : ''}
            {' '}need your response.
          </div>
        )}

        {/* Content */}
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map(i => <div key={i} className="h-24 rounded-xl bg-muted animate-pulse" />)}
          </div>
        )}

        {error && (
          <Card>
            <CardContent className="flex items-center gap-3 py-10 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{error}</span>
            </CardContent>
          </Card>
        )}

        {!loading && !error && assignments.length === 0 && (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-16 text-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Handshake className="h-6 w-6 text-muted-foreground" />
              </div>
              <p className="font-medium text-foreground">{t('direct.noAssignments')}</p>
              <p className="text-sm text-muted-foreground max-w-xs">{t('direct.noAssignmentsHint')}</p>
            </CardContent>
          </Card>
        )}

        {!loading && !error && assignments.length > 0 && (
          <div className="space-y-3">
            {assignments.map(a => (
              <Card
                key={a.id}
                className="cursor-pointer hover:border-secondary/50 transition-colors"
                onClick={() => navigate(`/provider/direct/${a.id}`)}
              >
                <CardContent className="p-5">
                  {/* ── Locked-out / declined outcome card — no private job data ── */}
                  {(a.inviteStatus === 'locked_out' || a.inviteStatus === 'declined') ? (
                    <div className="flex items-center gap-3 text-muted-foreground">
                      <Lock className="h-4 w-4 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-mono">{a.assignmentNumber}</span>
                        <p className="text-sm mt-0.5">
                          {a.inviteStatus === 'locked_out'
                            ? 'Opportunity no longer available'
                            : 'You declined this assignment'}
                        </p>
                      </div>
                      {statusBadge(a.inviteStatus)}
                    </div>
                  ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {/* Reference + org */}
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="text-xs font-mono text-muted-foreground">{a.assignmentNumber}</span>
                        {a.clientOrg?.name && (
                          <span className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Building2 className="h-3 w-3" />
                            {a.clientOrg.name}
                          </span>
                        )}
                        {priorityBadge(a.priority)}
                      </div>
                      {/* Property + title */}
                      <p className="font-semibold text-foreground truncate">{a.propertyName}</p>
                      <p className="text-sm text-muted-foreground truncate">{a.title}</p>
                      {/* Meta */}
                      <div className="flex items-center gap-2 mt-2 flex-wrap">
                        {statusBadge(('status' in a && a.status) ? a.status : a.inviteStatus)}
                        {a.labourPrice != null && (
                          <span className="text-xs text-muted-foreground">
                            AWG {a.labourPrice.toLocaleString()}
                          </span>
                        )}
                        {a.requestedCompletionDate && (
                          <span className="text-xs text-muted-foreground">
                            {t('direct.dueBy')} {a.requestedCompletionDate}
                          </span>
                        )}
                      </div>
                    </div>
                    <Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground">
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </ProviderLayout>
  );
}
