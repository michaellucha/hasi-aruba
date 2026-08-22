import { useState, useEffect } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Settings, CheckCircle2 } from 'lucide-react';

interface PlatformSettings {
  hasiWhatsappNumber: string;
  hasiSupportEmail: string;
  hasiPublicUrl: string;
  billingCutoffDay: number;
  foundingProviderEnabled: boolean;
  foundingProviderFreeJobs: number;
  preferredProviderEarlyAccessMinutes: number;
  maxActiveInvitations: number;
  targetValidOptions: number;
  assistEnabled: boolean;
  assistJobEnabled: boolean;
  assistProviderEnabled: boolean;
  assistCompletionEnabled: boolean;
  assistTranslationEnabled: boolean;
}

function toPlatformSettings(data: Partial<PlatformSettings>): PlatformSettings {
  return {
    hasiWhatsappNumber: data.hasiWhatsappNumber ?? '+2975000000',
    hasiSupportEmail: data.hasiSupportEmail ?? 'support@hasiaruba.com',
    hasiPublicUrl: data.hasiPublicUrl ?? 'https://hasiaruba.com',
    billingCutoffDay: data.billingCutoffDay ?? 26,
    foundingProviderEnabled: data.foundingProviderEnabled ?? true,
    foundingProviderFreeJobs: data.foundingProviderFreeJobs ?? 2,
    preferredProviderEarlyAccessMinutes: data.preferredProviderEarlyAccessMinutes ?? 30,
    maxActiveInvitations: data.maxActiveInvitations ?? 6,
    targetValidOptions: data.targetValidOptions ?? 3,
    assistEnabled: data.assistEnabled ?? false,
    assistJobEnabled: data.assistJobEnabled ?? true,
    assistProviderEnabled: data.assistProviderEnabled ?? true,
    assistCompletionEnabled: data.assistCompletionEnabled ?? true,
    assistTranslationEnabled: data.assistTranslationEnabled ?? true,
  };
}

export default function AdminSettingsPage() {
  const { token } = useAuth();
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/settings', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data) setSettings(toPlatformSettings(data as Partial<PlatformSettings>));
      })
      .finally(() => setLoading(false));
  }, [token]);

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      const payload: PlatformSettings = {
        hasiWhatsappNumber: settings.hasiWhatsappNumber,
        hasiSupportEmail: settings.hasiSupportEmail,
        hasiPublicUrl: settings.hasiPublicUrl,
        billingCutoffDay: settings.billingCutoffDay,
        foundingProviderEnabled: settings.foundingProviderEnabled,
        foundingProviderFreeJobs: settings.foundingProviderFreeJobs,
        preferredProviderEarlyAccessMinutes: settings.preferredProviderEarlyAccessMinutes,
        maxActiveInvitations: settings.maxActiveInvitations,
        targetValidOptions: settings.targetValidOptions,
        assistEnabled: settings.assistEnabled,
        assistJobEnabled: settings.assistJobEnabled,
        assistProviderEnabled: settings.assistProviderEnabled,
        assistCompletionEnabled: settings.assistCompletionEnabled,
        assistTranslationEnabled: settings.assistTranslationEnabled,
      };
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const result = await res.json().catch(() => ({})) as Partial<PlatformSettings> & { error?: string };
      if (!res.ok) throw new Error(result.error ?? 'Could not save settings.');
      setSettings(toPlatformSettings(result));
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const update = <K extends keyof PlatformSettings>(key: K, value: PlatformSettings[K]) => {
    setSettings(prev => prev ? { ...prev, [key]: value } : prev);
    setSaved(false);
  };

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-2xl">
        <div>
          <h1 className="font-display text-3xl font-bold">Platform Settings</h1>
          <p className="text-muted-foreground text-sm mt-1">Configure platform-wide behaviour and defaults.</p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : settings ? (
          <div className="space-y-6">
            {/* Contact */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Settings className="h-4 w-4" /> Contact & Branding
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="whatsapp">Hasi WhatsApp Number</Label>
                  <Input id="whatsapp" value={settings.hasiWhatsappNumber} onChange={e => update('hasiWhatsappNumber', e.target.value)} placeholder="+2975000000" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="support-email">Support Email</Label>
                  <Input id="support-email" type="email" value={settings.hasiSupportEmail} onChange={e => update('hasiSupportEmail', e.target.value)} placeholder="support@hasiaruba.com" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="public-url">Public URL</Label>
                  <Input id="public-url" value={settings.hasiPublicUrl} onChange={e => update('hasiPublicUrl', e.target.value)} placeholder="https://hasiaruba.com" />
                </div>
              </CardContent>
            </Card>

            {/* Preferred Provider */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">⭐ Preferred Provider Early Access</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="early-access-minutes">Early-access window (minutes)</Label>
                  <p className="text-xs text-muted-foreground">Hasi Preferred Providers have exclusive access to a new request for this many minutes before it is released to all matching providers.</p>
                  <Input
                    id="early-access-minutes"
                    type="number"
                    min={5}
                    max={1440}
                    value={settings.preferredProviderEarlyAccessMinutes}
                    onChange={e => update('preferredProviderEarlyAccessMinutes', Math.max(5, parseInt(e.target.value) || 30))}
                    className="max-w-[160px]"
                  />
                </div>
              </CardContent>
            </Card>

            {/* Billing */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Billing</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="cutoff-day">Billing cutoff day (1–28)</Label>
                  <Input id="cutoff-day" type="number" min={1} max={28} value={settings.billingCutoffDay} onChange={e => update('billingCutoffDay', parseInt(e.target.value) || 26)} className="max-w-[120px]" />
                </div>
              </CardContent>
            </Card>

            {/* Founding Provider */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Founding Provider Programme</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="founding-enabled"
                    checked={settings.foundingProviderEnabled}
                    onChange={e => update('foundingProviderEnabled', e.target.checked)}
                    className="h-4 w-4"
                  />
                  <Label htmlFor="founding-enabled">Enable founding provider benefits</Label>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="founding-jobs">Free jobs for founding providers</Label>
                  <Input id="founding-jobs" type="number" min={0} max={20} value={settings.foundingProviderFreeJobs} onChange={e => update('foundingProviderFreeJobs', parseInt(e.target.value) || 2)} className="max-w-[120px]" />
                </div>
              </CardContent>
            </Card>

            {/* Hasi Assist */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">🤖 Hasi Assist</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="assist-enabled"
                    checked={settings.assistEnabled ?? false}
                    onChange={e => update('assistEnabled', e.target.checked)}
                    className="h-4 w-4"
                  />
                  <div>
                    <Label htmlFor="assist-enabled">Enable Hasi Assist</Label>
                    <p className="text-xs text-muted-foreground">Master switch — turn off to disable all AI-assisted features across the platform.</p>
                  </div>
                </div>
                <div className={`space-y-3 pl-7 ${!settings.assistEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      id="assist-job"
                      checked={settings.assistJobEnabled ?? true}
                      onChange={e => update('assistJobEnabled', e.target.checked)}
                      disabled={!settings.assistEnabled}
                      className="h-4 w-4"
                    />
                    <div>
                      <Label htmlFor="assist-job">Job Draft</Label>
                      <p className="text-xs text-muted-foreground">Allow Hasi Assist to generate job descriptions from provider inputs.</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      id="assist-provider"
                      checked={settings.assistProviderEnabled ?? true}
                      onChange={e => update('assistProviderEnabled', e.target.checked)}
                      disabled={!settings.assistEnabled}
                      className="h-4 w-4"
                    />
                    <div>
                      <Label htmlFor="assist-provider">Provider Response</Label>
                      <p className="text-xs text-muted-foreground">Allow Hasi Assist to help providers draft responses to customers.</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      id="assist-completion"
                      checked={settings.assistCompletionEnabled ?? true}
                      onChange={e => update('assistCompletionEnabled', e.target.checked)}
                      disabled={!settings.assistEnabled}
                      className="h-4 w-4"
                    />
                    <div>
                      <Label htmlFor="assist-completion">Completion Description</Label>
                      <p className="text-xs text-muted-foreground">Allow Hasi Assist to draft the completion summary when a job is marked done.</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      id="assist-translation"
                      checked={settings.assistTranslationEnabled ?? true}
                      onChange={e => update('assistTranslationEnabled', e.target.checked)}
                      disabled={!settings.assistEnabled}
                      className="h-4 w-4"
                    />
                    <div>
                      <Label htmlFor="assist-translation">Translation</Label>
                      <p className="text-xs text-muted-foreground">Allow Hasi Assist to translate content between languages.</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Save */}
            <div className="flex items-center gap-3">
              <Button onClick={save} disabled={saving} className="gap-2">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {saving ? 'Saving…' : 'Save Settings'}
              </Button>
              {saved && (
                <span className="flex items-center gap-1.5 text-sm text-green-700">
                  <CheckCircle2 className="h-4 w-4" /> Saved
                </span>
              )}
              {saveError && <span className="text-sm text-destructive">{saveError}</span>}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground">Failed to load settings.</p>
        )}
      </div>
    </AdminLayout>
  );
}
