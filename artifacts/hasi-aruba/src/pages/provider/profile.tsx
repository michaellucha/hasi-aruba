import { ProviderLayout } from '@/components/provider-layout';
import { useGetMyProviderProfile } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { VerificationBadges } from '@/components/verification-badges';

export default function ProviderProfilePage() {
  const { data: profile, isLoading } = useGetMyProviderProfile();

  if (isLoading) {
    return (
      <ProviderLayout>
        <div className="space-y-6">
          <h1 className="font-display text-3xl font-bold">Profile</h1>
          <Card className="animate-pulse">
            <CardContent className="p-12">
              <div className="h-4 bg-muted rounded w-1/2 mb-3"></div>
              <div className="h-4 bg-muted rounded w-3/4"></div>
            </CardContent>
          </Card>
        </div>
      </ProviderLayout>
    );
  }

  if (!profile) return null;

  const initials = profile.displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">Profile</h1>
        <Card>
          <CardContent className="p-8">
            <div className="flex items-start gap-6 mb-6">
              <Avatar className="h-24 w-24">
                {profile.logoUrl && <AvatarImage src={profile.logoUrl} />}
                <AvatarFallback className="bg-primary text-primary-foreground font-semibold text-2xl">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <h2 className="font-display text-2xl font-bold mb-2">{profile.displayName}</h2>
                <div className="text-sm text-muted-foreground mb-3">
                  {profile.isCompany ? 'Business' : 'Individual'} • {profile.status}
                </div>
                <VerificationBadges badges={profile.badges} />
              </div>
            </div>
            {profile.bio && (
              <div className="mb-6">
                <h3 className="font-semibold mb-2">Bio</h3>
                <p className="text-muted-foreground">{profile.bio}</p>
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <div className="text-sm font-semibold mb-1">Email</div>
                <div className="text-muted-foreground">{profile.email || 'Not set'}</div>
              </div>
              <div>
                <div className="text-sm font-semibold mb-1">WhatsApp</div>
                <div className="text-muted-foreground">{profile.whatsapp || 'Not set'}</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </ProviderLayout>
  );
}
