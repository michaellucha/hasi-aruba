import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Receipt } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function ProviderStatementsPage() {
  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Statements</h1>
        <EmptyState
          icon={Receipt}
          title="No statements yet"
          description="Monthly billing statements will appear here"
        />
      </div>
    </ProviderLayout>
  );
}
