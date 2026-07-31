import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { FileText } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function ProviderResponsesPage() {
  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">My Responses</h1>
        <EmptyState
          icon={FileText}
          title="No responses yet"
          description="Your submitted quotes and responses will appear here"
        />
      </div>
    </ProviderLayout>
  );
}
