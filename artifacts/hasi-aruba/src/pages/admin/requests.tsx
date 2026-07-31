import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { FileText } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function AdminRequestsPage() {
  return (
    <AdminLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Requests</h1>
        <EmptyState
          icon={FileText}
          title="No requests yet"
          description="Customer service requests will appear here"
        />
      </div>
    </AdminLayout>
  );
}
