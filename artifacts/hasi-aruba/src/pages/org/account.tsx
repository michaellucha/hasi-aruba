/**
 * /org/account — Organization Settings page.
 * Shows name, email, phone, change-password; org name and role.
 * Show members if api returns them. Support push notifications section.
 */
import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { OrgLayout } from '@/components/org/org-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Loader2, CheckCircle2, Eye, EyeOff, LogOut,
  Users, Shield, Building2, AlertCircle, Smartphone, Share,
  Bell
} from 'lucide-react';
import { useInstallPrompt } from '@/hooks/use-install-prompt';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgMe {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  orgId: string;
  orgRole: string;
  orgName: string | null;
  hasPassword: boolean;
}

interface OrgUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  isActive: boolean;
  hasPassword: boolean;
}

export default function OrgAccountPage() {
  const { token, logout, orgRole } = useOrgAuth();
  const [, setLocation] = useLocation();
  const [me, setMe] = useState<OrgMe | null>(null);
  const [orgUsers, setOrgUsers] = useState<OrgUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [showIosSheet, setShowIosSheet] = useState(false);
  const { canInstall, isIos, isStandalone, triggerInstall } = useInstallPrompt();

  const push = usePushNotifications();

  // Profile form state
  const [form, setForm] = useState({ name: '', phone: '' });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Change password state
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [pwForm, setPwForm] = useState({ current: '', newPw: '', confirm: '' });
  const [pwSaving, setPwSaving] = useState(false);
  const [pwSaved, setPwSaved] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token) return;
    Promise.all([
      fetch(`${API}/api/org/me`, { headers: authHeaders }).then(r => r.ok ? r.json() : null),
      orgRole === 'manager'
        ? fetch(`${API}/api/org/members`, { headers: authHeaders }).then(r => r.ok ? r.json() : { members: [] })
        : Promise.resolve({ members: [] })
    ]).then(([meData, usersData]) => {
      if (meData) {
        setMe(meData as OrgMe);
        setForm({ name: (meData as OrgMe).name ?? '', phone: (meData as OrgMe).phone ?? '' });
      }
      const members = (usersData as { members?: OrgUser[] })?.members;
      setOrgUsers(Array.isArray(members) ? members : []);
    }).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleSave = async () => {
    setProfileError(null);
    setSaving(true);
    setSaved(false);
    try {
      const res = await fetch(`${API}/api/org/me`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, phone: form.phone || null }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) {
        setProfileError(json.error ?? 'Failed to save');
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    setPwError(null);
    if (pwForm.newPw.length < 8) {
      setPwError('New password must be at least 8 characters');
      return;
    }
    if (pwForm.newPw !== pwForm.confirm) {
      setPwError('Passwords do not match');
      return;
    }
    setPwSaving(true);
    setPwSaved(false);
    try {
      const res = await fetch(`${API}/api/org/me`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: pwForm.current, newPassword: pwForm.newPw }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) {
        setPwError(json.error ?? 'Failed to change password');
        return;
      }
      setPwSaved(true);
      setPwForm({ current: '', newPw: '', confirm: '' });
      setTimeout(() => setPwSaved(false), 3000);
    } finally {
      setPwSaving(false);
    }
  };

  const handleLogout = () => {
    logout();
    setLocation('/org/login');
  };

  if (loading) {
    return (
      <OrgLayout title="Organization Settings">
        <div className="flex justify-center py-24">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
        </div>
      </OrgLayout>
    );
  }

  return (
    <OrgLayout title="Organization Settings" orgName={me?.orgName ?? undefined} maxWidth="max-w-2xl">
      <div className="space-y-6">
        <div className="pb-2 border-b border-slate-200/80">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">Organization Settings</h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">Manage your user profile, security credentials, and organization members.</p>
        </div>

        {/* Org info */}
        {me?.orgName && (
          <Card>
            <CardContent className="p-5 flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl flex items-center justify-center shrink-0 bg-primary/10 text-primary">
                <Building2 className="h-6 w-6" />
              </div>
              <div>
                <div className="font-bold text-base text-foreground">{me.orgName}</div>
                <div className="flex items-center gap-1.5 mt-1">
                  <Shield className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground capitalize font-medium">{me.orgRole ?? 'agent'}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Notifications */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <CardTitle className="text-base flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              Push Notifications
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            {!push.supported ? (
              <div className="text-sm text-muted-foreground bg-muted p-3 rounded-md">
                Push notifications are not supported on this device/browser.
              </div>
            ) : push.permissionDenied ? (
              <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">
                Notifications are blocked by your browser. You must allow them in your site settings to enable push notifications.
              </div>
            ) : push.isSubscribed ? (
              <div className="flex items-center justify-between gap-4 bg-muted/20 p-3 rounded-lg border">
                <div>
                  <p className="text-sm font-medium text-foreground">Notifications Enabled</p>
                  <p className="text-xs text-muted-foreground mt-0.5">You will receive updates for new activity.</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={push.handleDisable}
                  disabled={push.isLoading}
                >
                  {push.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Disable'}
                </Button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-4 bg-primary/5 p-3 rounded-lg border border-primary/20">
                <div>
                  <p className="text-sm font-medium text-foreground">Notifications Disabled</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Stay updated when request status changes.</p>
                </div>
                <Button
                  size="sm"
                  onClick={push.handleEnable}
                  disabled={push.isLoading}
                >
                  {push.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Enable'}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Profile */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <CardTitle className="text-base">Profile</CardTitle>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Email <span className="text-muted-foreground text-xs font-normal">(cannot be changed)</span></Label>
              <Input value={me?.email ?? ''} disabled className="h-10 bg-muted/50 opacity-70" />
            </div>
            <div className="space-y-1.5">
              <Label>Phone <span className="text-muted-foreground text-xs font-normal">(optional)</span></Label>
              <Input
                value={form.phone}
                onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                className="h-10"
                type="tel"
                placeholder="+297 ..."
              />
            </div>
            {profileError && (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" /> {profileError}
              </div>
            )}
            <div className="flex items-center gap-3 pt-2">
              <Button
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Profile'}
              </Button>
              {saved && (
                <div className="flex items-center gap-1.5 text-sm text-green-700 font-medium">
                  <CheckCircle2 className="h-4 w-4" /> Saved
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Organization Members (if available) */}
        {orgUsers.length > 0 && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" /> Members
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y">
                {orgUsers.map(user => (
                  <div key={user.id} className="p-4 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-foreground">{user.name} {user.id === me?.id ? <span className="text-xs text-muted-foreground font-normal">(You)</span> : ''}</p>
                      <p className="text-xs text-muted-foreground">{user.email}</p>
                    </div>
                    <span className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground bg-muted px-2 py-1 rounded">
                      {user.role}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Change password */}
        <Card>
          <CardHeader className="pb-3 border-b">
            <CardTitle className="text-base">Security</CardTitle>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="space-y-1.5">
              <Label>Current password</Label>
              <div className="relative">
                <Input
                  type={showCurrentPw ? 'text' : 'password'}
                  value={pwForm.current}
                  onChange={e => setPwForm(f => ({ ...f, current: e.target.value }))}
                  className="h-10 pr-10"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw(p => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>New password</Label>
              <div className="relative">
                <Input
                  type={showNewPw ? 'text' : 'password'}
                  value={pwForm.newPw}
                  onChange={e => setPwForm(f => ({ ...f, newPw: e.target.value }))}
                  className="h-10 pr-10"
                  placeholder="At least 8 characters"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPw(p => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Confirm new password</Label>
              <Input
                type="password"
                value={pwForm.confirm}
                onChange={e => setPwForm(f => ({ ...f, confirm: e.target.value }))}
                className="h-10"
                placeholder="••••••••"
              />
            </div>
            {pwError && (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" /> {pwError}
              </div>
            )}
            <div className="flex items-center gap-3 pt-2">
              <Button
                onClick={handleChangePassword}
                disabled={pwSaving || !pwForm.current || !pwForm.newPw || !pwForm.confirm}
                variant="outline"
              >
                {pwSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Update Password'}
              </Button>
              {pwSaved && (
                <div className="flex items-center gap-1.5 text-sm text-green-700 font-medium">
                  <CheckCircle2 className="h-4 w-4" /> Updated
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Add to home screen - only if not standalone and supported */}
        {!isStandalone && (canInstall || isIos) && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-base flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" />
                App Install
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <p className="text-sm text-muted-foreground">
                Install HASI on your device for quick one-tap access to Property Operations.
              </p>
              <Button
                variant="outline"
                className="gap-2 w-full sm:w-auto"
                onClick={() => {
                  if (canInstall && !isIos) {
                    triggerInstall();
                  } else {
                    setShowIosSheet(true);
                  }
                }}
              >
                <Smartphone className="h-4 w-4" />
                Add to Home Screen
              </Button>
            </CardContent>
          </Card>
        )}

        {/* iOS install instructions dialog */}
        <Dialog open={showIosSheet} onOpenChange={setShowIosSheet}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-primary" />
                Add to Home Screen
              </DialogTitle>
              <DialogDescription className="text-left space-y-4 pt-4">
                <p className="text-foreground">To install HASI on your iPhone or iPad:</p>
                <ol className="space-y-3 text-sm">
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold bg-primary text-primary-foreground shrink-0">1</span>
                    <span className="mt-0.5">Tap the <Share className="inline h-4 w-4 mx-0.5 align-text-bottom" /> <strong>Share</strong> button in Safari's toolbar</span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold bg-primary text-primary-foreground shrink-0">2</span>
                    <span className="mt-0.5">Scroll down and tap <strong>"Add to Home Screen"</strong></span>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold bg-primary text-primary-foreground shrink-0">3</span>
                    <span className="mt-0.5">Tap <strong>"Add"</strong> — HASI will appear on your home screen</span>
                  </li>
                </ol>
              </DialogDescription>
            </DialogHeader>
            <Button
              onClick={() => setShowIosSheet(false)}
              className="w-full mt-4"
            >
              Got it
            </Button>
          </DialogContent>
        </Dialog>

        {/* Sign out */}
        <div className="pt-4 flex justify-center">
          <Button
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive gap-2"
            onClick={handleLogout}
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </Button>
        </div>
      </div>
    </OrgLayout>
  );
}
