import { ProviderLayout } from '@/components/provider-layout';
import { useListProviderInvites } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { Mail } from 'lucide-react';

export default function ProviderInvitesPage() {
  const { data: invites, isLoading } = useListProviderInvites();

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Invites</h1>
        {isLoading ? (
          <Card className="animate-pulse">
            <CardContent className="p-12">
              <div className="h-4 bg-muted rounded w-1/2 mb-3"></div>
              <div className="h-4 bg-muted rounded w-3/4"></div>
            </CardContent>
          </Card>
        ) : invites && invites.length > 0 ? (
          <div className="space-y-4">
            {invites.map((invite) => (
              <Card key={invite.id}>
                <CardContent className="p-6">
                  <div className="font-semibold mb-1">Request {invite.requestNumber}</div>
                  <div className="text-sm text-muted-foreground mb-2">
                    {invite.categoryName} in {invite.areaName}
                  </div>
                  <p className="text-sm line-clamp-2">{invite.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Mail}
            title="No invites yet"
            description="New service request invites will appear here"
          />
        )}
      </div>
    </ProviderLayout>
  );
}
