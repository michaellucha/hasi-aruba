import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Star } from 'lucide-react';
import { EmptyState } from '@/components/empty-state';

export default function ProviderReviewsPage() {
  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Reviews</h1>
        <EmptyState
          icon={Star}
          title="No reviews yet"
          description="Customer reviews will appear here after completed jobs"
        />
      </div>
    </ProviderLayout>
  );
}
