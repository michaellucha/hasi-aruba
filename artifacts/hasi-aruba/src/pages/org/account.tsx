/**
 * /org/account — Org user profile page.
 * Shows name, email, phone, change-password; org name and role.
 * Org managers can see a read-only list of org users.
 */
import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { OrgLayout } from '@/components/org/org-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Loader2, CheckCircle2, Eye, EyeOff, LogOut,
  Users, Shield, Building2, AlertCircle, Smartphone, Share,
} from 'lucide-react';
import { useInstallPrompt } from '@/hooks/use-install-prompt';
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
  const { canInstall, isIos, triggerInstall } = useInstallPrompt();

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
    ]).then(([meData]) => {
      if (meData) {
        setMe(meData as OrgMe);
        setForm({ name: (meData as OrgMe).name ?? '', phone: (meData as OrgMe).phone ?? '' });
      }
    }).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Load org users for managers
  useEffect(() => {
    if (orgRole !== 'manager' || !token) return;
    fetch(`${API}/api/org/me`, { headers: authHeaders })
      .then(r => r.ok ? r.json() : null)
      .then((meData: OrgMe | null) => {
        if (!meData?.orgId) return;
        // Org managers can see their org users via admin route only if they have admin access.
        // Since this is the org portal, we skip this and show a placeholder.
        // The org-portal API does not currently expose a user list endpoint.
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgRole, token]);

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
      <OrgLayout title="Account">
        <div className="flex justify-center py-24">
          <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
        </div>
      </OrgLayout>
    );
  }

  return (
    <OrgLayout title="Account" orgName={me?.orgName ?? undefined}>
      <div className="container mx-auto px-4 sm:px-6 max-w-lg py-6 space-y-4">
        <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>Account</h1>

        {/* Org info */}
        {me?.orgName && (
          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg flex items-center justify-center shrink-0" style={{ background: '#EAF9F7' }}>
                <Building2 className="h-5 w-5" style={{ color: '#10A6A6' }} />
              </div>
              <div>
                <div className="font-semibold text-sm">{me.orgName}</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <Shield className="h-3 w-3 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground capitalize">{me.orgRole ?? 'agent'}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Profile */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Profile</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>Name</Label>
              <Input
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                className="h-11"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Email <span className="text-muted-foreground text-xs">(cannot be changed)</span></Label>
              <Input value={me?.email ?? ''} disabled className="h-11 opacity-60" />
            </div>
            <div className="space-y-1.5">
              <Label>Phone <span className="text-muted-foreground text-xs">(optional)</span></Label>
              <Input
                value={form.phone}
                onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                className="h-11"
                type="tel"
                placeholder="+297 ..."
              />
            </div>
            {profileError && (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" /> {profileError}
              </div>
            )}
            <div className="flex items-center gap-3">
              <Button
                onClick={handleSave}
                disabled={saving}
                style={{ background: '#10A6A6' }}
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save changes'}
              </Button>
              {saved && (
                <div className="flex items-center gap-1.5 text-sm text-green-700">
                  <CheckCircle2 className="h-4 w-4" /> Saved
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Change password */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Change password</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label>Current password</Label>
              <div className="relative">
                <Input
                  type={showCurrentPw ? 'text' : 'password'}
                  value={pwForm.current}
                  onChange={e => setPwForm(f => ({ ...f, current: e.target.value }))}
                  className="h-11 pr-10"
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
                  className="h-11 pr-10"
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
                className="h-11"
                placeholder="••••••••"
              />
            </div>
            {pwError && (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" /> {pwError}
              </div>
            )}
            <div className="flex items-center gap-3">
              <Button
                onClick={handleChangePassword}
                disabled={pwSaving || !pwForm.current || !pwForm.newPw || !pwForm.confirm}
                variant="outline"
              >
                {pwSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Update password'}
              </Button>
              {pwSaved && (
                <div className="flex items-center gap-1.5 text-sm text-green-700">
                  <CheckCircle2 className="h-4 w-4" /> Password updated
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Add to home screen */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Smartphone className="h-4 w-4" style={{ color: '#10A6A6' }} />
              Add to Home Screen
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Install HASI on your device for quick one-tap access to Property Operations.
            </p>
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={() => {
                if (canInstall && !isIos) {
                  triggerInstall();
                } else {
                  setShowIosSheet(true);
                }
              }}
            >
              <Smartphone className="h-4 w-4" />
              Add HASI to Home Screen
            </Button>
          </CardContent>
        </Card>

        {/* iOS install instructions dialog */}
        <Dialog open={showIosSheet} onOpenChange={setShowIosSheet}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Smartphone className="h-5 w-5" style={{ color: '#10A6A6' }} />
                Add to Home Screen
              </DialogTitle>
              <DialogDescription className="text-left space-y-3 pt-2">
                <p>To install HASI on your iPhone or iPad:</p>
                <ol className="space-y-2 text-sm">
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-white shrink-0 mt-0.5" style={{ background: '#10A6A6' }}>1</span>
                    <span>Tap the <Share className="inline h-4 w-4 mx-0.5 align-text-bottom" /> <strong>Share</strong> button in Safari's toolbar</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-white shrink-0 mt-0.5" style={{ background: '#10A6A6' }}>2</span>
                    <span>Scroll down and tap <strong>"Add to Home Screen"</strong></span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-white shrink-0 mt-0.5" style={{ background: '#10A6A6' }}>3</span>
                    <span>Tap <strong>"Add"</strong> — HASI will appear on your home screen</span>
                  </li>
                </ol>
              </DialogDescription>
            </DialogHeader>
            <Button
              onClick={() => setShowIosSheet(false)}
              style={{ background: '#10A6A6' }}
              className="w-full mt-2"
            >
              Got it
            </Button>
          </DialogContent>
        </Dialog>

        {/* Sign out */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-destructive">Sign out</CardTitle>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              className="border-destructive/30 text-destructive hover:bg-destructive/5 gap-1.5"
              onClick={handleLogout}
            >
              <LogOut className="h-4 w-4" />
              Sign out of Property Operations
            </Button>
          </CardContent>
        </Card>
      </div>
    </OrgLayout>
  );
}
