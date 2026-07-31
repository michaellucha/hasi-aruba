import { AdminLayout } from '@/components/admin-layout';
import { useGetAdminOverview } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  FileText,
  FileCheck,
  MessageSquare,
  Users,
  Briefcase,
  Clock,
  AlertTriangle,
  MessagesSquare,
  DollarSign,
  AlertCircle,
  CheckCircle2,
  Star,
} from 'lucide-react';

export default function AdminDashboardPage() {
  const { data: overview, isLoading } = useGetAdminOverview();

  const metrics = overview
    ? [
        { label: 'New Requests', value: overview.newRequests, icon: FileText, color: 'text-accent' },
        { label: 'Awaiting Review', value: overview.requestsAwaitingReview, icon: FileCheck, color: 'text-primary' },
        { label: 'Provider Responses', value: overview.providerResponses, icon: MessageSquare, color: 'text-secondary' },
        { label: 'Options Awaiting Client', value: overview.optionsAwaitingClient, icon: Users, color: 'text-chart-1' },
        { label: 'Active Jobs', value: overview.activeJobs, icon: Briefcase, color: 'text-chart-2' },
        { label: 'Confirmations Pending', value: overview.confirmationsPending, icon: Clock, color: 'text-muted-foreground' },
        { label: 'Disputes', value: overview.disputes, icon: AlertTriangle, color: 'text-destructive' },
        { label: 'WhatsApp Pending', value: overview.whatsappPending, icon: MessagesSquare, color: 'text-accent' },
        { label: 'Pending Provider Balance', value: `AWG ${overview.pendingProviderBalanceAwg.toFixed(0)}`, icon: DollarSign, color: 'text-destructive' },
        { label: 'Overdue Statements', value: overview.overdueStatements, icon: AlertCircle, color: 'text-destructive' },
        { label: 'Completed Jobs', value: overview.completedJobs, icon: CheckCircle2, color: 'text-chart-5' },
        { label: 'Verified Reviews', value: overview.verifiedReviews, icon: Star, color: 'text-accent' },
      ]
    : [];

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-3xl font-bold mb-2">Admin Dashboard</h1>
          <p className="text-muted-foreground">Platform overview and metrics</p>
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 12 }).map((_, i) => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-6">
                  <div className="h-4 bg-muted rounded w-1/2 mb-3"></div>
                  <div className="h-8 bg-muted rounded w-3/4"></div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {metrics.map((metric) => {
              const Icon = metric.icon;
              return (
                <Card key={metric.label}>
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">
                      {metric.label}
                    </CardTitle>
                    <Icon className={`h-4 w-4 ${metric.color}`} />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold">{metric.value}</div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
