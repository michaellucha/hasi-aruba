import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { FileSpreadsheet } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function ProviderInvoicesPage() {
  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Invoices</h1>
        <EmptyState
          icon={FileSpreadsheet}
          title="No invoices yet"
          description="Generate professional invoices for your completed jobs"
        />
      </div>
    </ProviderLayout>
  );
}
