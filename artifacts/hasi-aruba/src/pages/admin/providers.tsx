import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Users } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function AdminProvidersPage() {
  return (
    <AdminLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Providers</h1>
        <EmptyState
          icon={Users}
          title="No providers yet"
          description="Registered providers will appear here"
        />
      </div>
    </AdminLayout>
  );
}
