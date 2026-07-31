import { ProviderLayout } from '@/components/provider-layout';
import { useGetProviderDashboardOverview } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Mail, TrendingUp, Briefcase, CheckCircle2, Star, DollarSign, Calendar, Inbox } from 'lucide-react';

export default function ProviderDashboardPage() {
  const { data: overview, isLoading } = useGetProviderDashboardOverview();

  const metrics = overview
    ? [
        { label: 'New Invites', value: overview.newInvites, icon: Inbox, color: 'text-accent' },
        { label: 'Requests Received', value: overview.requestsReceived, icon: Mail, color: 'text-primary' },
        { label: 'Response Rate', value: `${overview.responseRate.toFixed(0)}%`, icon: TrendingUp, color: 'text-secondary' },
        { label: 'Jobs Selected', value: overview.jobsSelected, icon: Briefcase, color: 'text-chart-1' },
        { label: 'Completed Jobs', value: overview.completedJobs, icon: CheckCircle2, color: 'text-chart-5' },
        { label: 'Average Rating', value: overview.averageRating?.toFixed(1) || 'N/A', icon: Star, color: 'text-accent' },
        { label: 'Pending Balance', value: `AWG ${overview.pendingBalanceAwg.toFixed(2)}`, icon: DollarSign, color: 'text-destructive' },
        { label: 'Next Statement', value: overview.nextStatementDate || 'TBD', icon: Calendar, color: 'text-muted-foreground' },
      ]
    : [];

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-3xl font-bold mb-2">Dashboard</h1>
          <p className="text-muted-foreground">Welcome back! Here's your overview.</p>
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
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
    </ProviderLayout>
  );
}
