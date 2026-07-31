import { ProviderLayout } from '@/components/provider-layout';
import { useGetMyBalance } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DollarSign } from 'lucide-react';

export default function ProviderBalancePage() {
  const { data: balance, isLoading } = useGetMyBalance();

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Balance</h1>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Pending Balance
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">
                AWG {balance?.pendingBalanceAwg.toFixed(2) || '0.00'}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Unbilled Fees
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">
                AWG {balance?.unbilledFeesAwg.toFixed(2) || '0.00'}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Completed Jobs
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">{balance?.completedJobsCount || 0}</div>
            </CardContent>
          </Card>
        </div>
      </div>
    </ProviderLayout>
  );
}
