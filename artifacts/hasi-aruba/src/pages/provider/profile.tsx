import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useGetMyProviderProfile } from '@workspace/api-client-react';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { VerificationBadges } from '@/components/verification-badges';
import { useToast } from '@/hooks/use-toast';

interface GoogleStatus {
  googleConnected: boolean;
  hasPassword: boolean;
  canDisconnect: boolean;
}

function useGoogleStatus(token: string | null) {
  const [status, setStatus] = useState<GoogleStatus | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch('/api/auth/google/status', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: GoogleStatus | null) => { if (data) setStatus(data); })
      .catch(() => {});
  }, [token]);

  return { status, refetch: () => {
    if (!token) return;
    fetch('/api/auth/google/status', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: GoogleStatus | null) => { if (data) setStatus(data); })
      .catch(() => {});
  }};
}

export default function ProviderProfilePage() {
  const { data: profile, isLoading } = useGetMyProviderProfile();
  const { token } = useAuth();
  const { t } = useI18n();
  const { status: googleStatus, refetch: refetchGoogle } = useGoogleStatus(token);
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [disconnecting, setDisconnecting] = useState(false);

  // Password change state
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);

  const handleChangePassword = async () => {
    if (newPassword.length < 8) {
      toast({ title: t('profile.password.error.short'), variant: 'destructive' });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ title: t('profile.password.error.mismatch'), variant: 'destructive' });
      return;
    }
    if (!token) return;
    setPasswordSaving(true);
    try {
      const body: Record<string, string> = { newPassword };
      if (googleStatus?.hasPassword) body.currentPassword = currentPassword;
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        toast({ title: t('profile.password.success') });
        setShowPasswordForm(false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        refetchGoogle(); // hasPassword flag may have changed
      } else {
        const data = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: data.error ?? t('common.error'), variant: 'destructive' });
      }
    } catch {
      toast({ title: t('common.error'), variant: 'destructive' });
    } finally {
      setPasswordSaving(false);
    }
  };

  // Handle success/error from Google OAuth redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const success = params.get('success');
    const error = params.get('error');
    if (success === 'google_linked') {
      toast({ title: 'Google connected', description: 'Your Google account has been linked.' });
      refetchGoogle();
      setLocation('/provider/profile', { replace: true });
    } else if (error === 'google_already_linked') {
      toast({
        title: 'Already linked',
        description: 'That Google account is already connected to another provider.',
        variant: 'destructive',
      });
      setLocation('/provider/profile', { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleConnectGoogle = async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/auth/google/link-init', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        toast({ title: 'Error', description: 'Could not start Google connection.', variant: 'destructive' });
        return;
      }
      const { redirectUrl } = await res.json() as { redirectUrl: string };
      window.location.href = redirectUrl;
    } catch {
      toast({ title: 'Error', description: 'Could not start Google connection.', variant: 'destructive' });
    }
  };

  const handleDisconnectGoogle = async () => {
    if (!token) return;
    setDisconnecting(true);
    try {
      const res = await fetch('/api/auth/google/unlink', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        toast({ title: 'Google disconnected', description: 'Google has been unlinked from your account.' });
        refetchGoogle();
      } else {
        const data = await res.json().catch(() => ({}));
        toast({ title: 'Error', description: data.error ?? 'Something went wrong', variant: 'destructive' });
      }
    } catch {
      toast({ title: 'Error', description: 'Something went wrong', variant: 'destructive' });
    } finally {
      setDisconnecting(false);
    }
  };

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

        {/* Profile info */}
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
                  {profile.isCompany ? 'Business' : 'Individual'} · {profile.status}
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

        {/* Connected accounts */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Sign-in Methods</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Password */}
            <div className="border-b last:border-0 pb-4">
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-muted-foreground text-sm font-bold">
                    🔑
                  </div>
                  <div>
                    <div className="text-sm font-medium">{t('google.signInMethods').includes('Methods') ? 'Password' : 'Contraseña'}</div>
                    <div className="text-xs text-muted-foreground">
                      {googleStatus?.hasPassword ? t('profile.password.enabled') : t('profile.password.notSet')}
                    </div>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPasswordForm((v) => !v)}
                >
                  {googleStatus?.hasPassword ? t('profile.password.change') : t('profile.password.set')}
                </Button>
              </div>

              {showPasswordForm && (
                <div className="mt-2 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
                  {googleStatus?.hasPassword && (
                    <div className="space-y-1.5">
                      <Label htmlFor="current-pw">{t('profile.password.current')}</Label>
                      <Input
                        id="current-pw"
                        type="password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        autoComplete="current-password"
                      />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="new-pw">{t('profile.password.new')}</Label>
                    <Input
                      id="new-pw"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-pw">{t('profile.password.confirm')}</Label>
                    <Input
                      id="confirm-pw"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={handleChangePassword} disabled={passwordSaving}>
                      {passwordSaving ? t('common.loading') : t('profile.password.save')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setShowPasswordForm(false)}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Google */}
            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center">
                  <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05" />
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                  </svg>
                </div>
                <div>
                  <div className="text-sm font-medium">Google</div>
                  <div className="text-xs text-muted-foreground">
                    {googleStatus?.googleConnected ? 'Connected' : 'Not connected'}
                  </div>
                </div>
              </div>

              {googleStatus && (
                googleStatus.googleConnected ? (
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-secondary/10 text-secondary">
                      Connected
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDisconnectGoogle}
                      disabled={disconnecting || !googleStatus.canDisconnect}
                      title={
                        !googleStatus.canDisconnect
                          ? 'Set a password first before disconnecting Google'
                          : undefined
                      }
                    >
                      {disconnecting ? 'Disconnecting…' : 'Disconnect'}
                    </Button>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" onClick={handleConnectGoogle}>
                    Connect Google
                  </Button>
                )
              )}
            </div>

            {googleStatus && !googleStatus.hasPassword && googleStatus.googleConnected && (
              <p className="text-xs text-muted-foreground bg-muted/40 rounded-md px-3 py-2">
                {t('profile.password.notSet')}. {t('profile.password.set')} above before disconnecting Google.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </ProviderLayout>
  );
}
