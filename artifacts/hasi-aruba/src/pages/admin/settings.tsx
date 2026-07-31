import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Settings } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function AdminSettingsPage() {
  return (
    <AdminLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Platform Settings</h1>
        <EmptyState
          icon={Settings}
          title="Settings"
          description="Platform configuration coming soon"
        />
      </div>
    </AdminLayout>
  );
}
