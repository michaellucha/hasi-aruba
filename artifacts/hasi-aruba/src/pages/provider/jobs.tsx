import { ProviderLayout } from '@/components/provider-layout';
import { useListMyJobs } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { Briefcase } from 'lucide-react';

export default function ProviderJobsPage() {
  const { data: jobs, isLoading } = useListMyJobs();

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Jobs</h1>
        {isLoading ? (
          <Card className="animate-pulse">
            <CardContent className="p-12">
              <div className="h-4 bg-muted rounded w-1/2 mb-3"></div>
              <div className="h-4 bg-muted rounded w-3/4"></div>
            </CardContent>
          </Card>
        ) : jobs && jobs.length > 0 ? (
          <div className="space-y-4">
            {jobs.map((job) => (
              <Card key={job.id}>
                <CardContent className="p-6">
                  <div className="flex items-center justify-between mb-2">
                    <div className="font-semibold">Job {job.jobNumber}</div>
                    <div className="text-sm px-2 py-1 rounded-full bg-secondary/10 text-secondary-foreground">
                      {job.status}
                    </div>
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {job.categoryName} - {job.areaName}
                  </div>
                  {job.finalPrice && (
                    <div className="text-sm mt-2 font-semibold">AWG {job.finalPrice.toFixed(2)}</div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Briefcase}
            title="No jobs yet"
            description="Your active and completed jobs will appear here"
          />
        )}
      </div>
    </ProviderLayout>
  );
}
