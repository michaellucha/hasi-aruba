import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Briefcase } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function AdminJobsPage() {
  return (
    <AdminLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Jobs</h1>
        <EmptyState
          icon={Briefcase}
          title="No jobs yet"
          description="Active and completed jobs will appear here"
        />
      </div>
    </AdminLayout>
  );
}
