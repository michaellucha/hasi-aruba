import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Plug, KeyRound, Copy, Loader2, AlertCircle, CheckCircle2, Clock, RefreshCw, Plus, Ban, Globe, Bot, Send,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

/**
 * Admin-only card on an organization's page: the secrets Lucha needs, where Hasi sends case
 * updates, the AI coordinator mode, hands-off offers and the delivery status. Talks to the existing admin routes
 * in routes/admin-direct.ts. A new secret lives only in component state while its dialog is open.
 */

type KeyKind = 'api_key' | 'lucha_signing' | 'hasi_signing';
type AiMode = 'off' | 'supervised' | 'routine';

interface OrgKey {
  id: string; kind: KeyKind; prefix: string; createdBy: string | null;
  createdAt: string; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null;
}

interface LuchaStatus {
  pendingEvents: number; oldestPendingAt: string | null; lastDeliveredAt: string | null;
  lastError: string | null; lastErrorAttempts: number | null; nextAttemptAt: string | null;
}

export interface LuchaConnectionOrg {
  id: string; name: string;
  integrationBaseUrl?: string | null;
  aiCoordinationMode?: string | null;
  handsOff?: boolean | null;
}

const HASI_BASE_URL = 'https://hasiaruba.com';

// Signing secrets also have a key ID (not secret): Lucha sends it as X-Hasi-Key-Id, so it goes into
// Lucha's Replit Secrets next to the secret, under keyIdName.
const KINDS: Array<{ kind: KeyKind; secretName: string; label: string; purpose: string; keyIdName?: string }> = [
  { kind: 'api_key', secretName: 'HASI_API_KEY', label: 'API key', purpose: 'Lucha sends it with every call to Hasi.' },
  { kind: 'lucha_signing', secretName: 'LUCHA_SIGNING_SECRET', label: 'Lucha signing secret', purpose: 'Lucha signs its calls to Hasi with it.', keyIdName: 'LUCHA_SIGNING_KEY_ID' },
  { kind: 'hasi_signing', secretName: 'HASI_SIGNING_SECRET', label: 'Hasi signing secret', purpose: 'Hasi signs the case updates it sends to Lucha.', keyIdName: 'HASI_SIGNING_KEY_ID' },
];
const kindInfo = (kind: KeyKind) => KINDS.find(k => k.kind === kind)!;

const AI_MODES: Array<{ value: AiMode; label: string; detail: string }> = [
  { value: 'off', label: 'Off', detail: "Lucha's AI coordinator does nothing for this organization." },
  { value: 'supervised', label: 'Supervised', detail: 'Every AI step waits for a person at Lucha to approve it.' },
  { value: 'routine', label: 'Routine', detail: 'Messages, evidence requests and staff questions run at once; everything else still waits for a person.' },
];

const fmtDate = (iso: string | null) => iso
  ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  : null;
const fmtDateTime = (iso: string | null) => iso
  ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  : null;

function keyState(k: OrgKey): 'active' | 'ending' | 'expired' | 'revoked' {
  if (k.revokedAt) return 'revoked';
  if (k.expiresAt && new Date(k.expiresAt).getTime() <= Date.now()) return 'expired';
  if (k.expiresAt) return 'ending';
  return 'active';
}
const isUsable = (k: OrgKey) => { const s = keyState(k); return s === 'active' || s === 'ending'; };

function isHttpsUrl(v: string): boolean {
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname; } catch { return false; }
}

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({})) as { error?: string };
  return body.error ?? fallback;
}

interface Revealed { kind: KeyKind; id: string; secret: string; prefix: string; replaced: boolean }
type Confirm = { action: 'replace'; kind: KeyKind } | { action: 'revoke'; key: OrgKey };

export function LuchaConnectionCard({ org, token, onOrgUpdated }: {
  org: LuchaConnectionOrg;
  token: string | null;
  onOrgUpdated: (patch: Partial<LuchaConnectionOrg>) => void;
}) {
  const { toast } = useToast();
  const base = `/api/admin/direct/client-orgs/${org.id}`;
  const ah = useCallback(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const [keys, setKeys] = useState<OrgKey[] | null>(null);
  const [status, setStatus] = useState<LuchaStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [busyKind, setBusyKind] = useState<KeyKind | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [showOld, setShowOld] = useState<Record<KeyKind, boolean>>({ api_key: false, lucha_signing: false, hasi_signing: false });

  const savedUrl = org.integrationBaseUrl ?? '';
  const [url, setUrl] = useState(savedUrl);
  const [urlTouched, setUrlTouched] = useState(false);
  const [urlSaving, setUrlSaving] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  const savedMode = (org.aiCoordinationMode ?? 'off') as AiMode;
  const [mode, setMode] = useState<AiMode>(savedMode);
  const [modeSaving, setModeSaving] = useState(false);

  const [handsOffSaving, setHandsOffSaving] = useState(false);

  useEffect(() => { setUrl(org.integrationBaseUrl ?? ''); }, [org.integrationBaseUrl]);
  useEffect(() => { setMode((org.aiCoordinationMode ?? 'off') as AiMode); }, [org.aiCoordinationMode]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [kRes, sRes] = await Promise.all([
        fetch(`${base}/api-keys`, { headers: ah() }),
        fetch(`${base}/lucha-status`, { headers: ah() }),
      ]);
      if (!kRes.ok) throw new Error(await errorText(kRes, 'Could not load the keys'));
      setKeys(await kRes.json() as OrgKey[]);
      setStatus(sRes.ok ? await sRes.json() as LuchaStatus : null);
    } catch (e) {
      setLoadError(`Could not load the Lucha connection${e instanceof Error && e.message ? ` (${e.message})` : ''}.`);
    } finally {
      setLoading(false);
    }
  }, [ah, base, token]);

  useEffect(() => { void load(); }, [load]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `${what} copied` });
    } catch {
      toast({ title: 'Could not copy', description: 'Select the text and copy it by hand.', variant: 'destructive' });
    }
  };

  const issue = async (kind: KeyKind, replace: boolean) => {
    setBusyKind(kind);
    try {
      const res = await fetch(`${base}/api-keys`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify(replace ? { kind, rotate: true } : { kind }),
      });
      if (!res.ok) throw new Error(await errorText(res, 'Could not create the secret'));
      const body = await res.json() as { id: string; secret: string; prefix: string };
      setRevealed({ kind, id: body.id, secret: body.secret, prefix: body.prefix, replaced: replace });
      void load();
    } catch (e) {
      toast({ title: `Could not ${replace ? 'replace' : 'create'} ${kindInfo(kind).secretName}`, description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusyKind(null);
    }
  };

  const revoke = async (key: OrgKey) => {
    setBusyKeyId(key.id);
    try {
      const res = await fetch(`${base}/api-keys/${key.id}/revoke`, { method: 'POST', headers: ah() });
      if (!res.ok) throw new Error(await errorText(res, 'Could not revoke'));
      toast({ title: `${kindInfo(key.kind).secretName} ${key.prefix}… revoked`, description: 'It stopped working just now.' });
      await load();
    } catch (e) {
      toast({ title: 'Could not revoke', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusyKeyId(null);
    }
  };

  const closeRevealed = () => setRevealed(null); // drops the only copy of the secret

  const trimmedUrl = url.trim();
  const urlValid = trimmedUrl === '' || isHttpsUrl(trimmedUrl);
  const urlChanged = trimmedUrl.replace(/\/+$/, '') !== savedUrl;
  const urlMessage = urlError ?? (urlTouched && !urlValid ? 'Use a full https address, for example https://lucha.example.com' : null);

  const saveUrl = async () => {
    setUrlTouched(true);
    if (!urlValid) return;
    setUrlSaving(true);
    setUrlError(null);
    try {
      const res = await fetch(base, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ integrationBaseUrl: trimmedUrl === '' ? null : trimmedUrl }),
      });
      if (!res.ok) {
        const msg = await errorText(res, 'Could not save the address');
        if (res.status === 400) { setUrlError('Use a full https address, for example https://lucha.example.com'); return; }
        throw new Error(msg);
      }
      const saved = await res.json() as { integrationBaseUrl: string | null };
      onOrgUpdated({ integrationBaseUrl: saved.integrationBaseUrl });
      setUrlTouched(false);
      toast({
        title: saved.integrationBaseUrl ? "Lucha's address saved" : "Lucha's address removed",
        description: saved.integrationBaseUrl ? 'Hasi sends case updates there from now on.' : 'Hasi stops sending case updates until an address is set.',
      });
      void load();
    } catch (e) {
      toast({ title: "Could not save Lucha's address", description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setUrlSaving(false);
    }
  };

  const saveMode = async () => {
    setModeSaving(true);
    try {
      const res = await fetch(base, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ aiCoordinationMode: mode }),
      });
      if (!res.ok) throw new Error(await errorText(res, 'Could not save the AI coordinator mode'));
      const saved = await res.json() as { aiCoordinationMode: AiMode };
      onOrgUpdated({ aiCoordinationMode: saved.aiCoordinationMode });
      toast({ title: `AI coordinator: ${AI_MODES.find(m => m.value === saved.aiCoordinationMode)?.label ?? saved.aiCoordinationMode}` });
    } catch (e) {
      toast({ title: 'Could not save the AI coordinator mode', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setModeSaving(false);
    }
  };

  const saveHandsOff = async (on: boolean) => {
    setHandsOffSaving(true);
    try {
      const res = await fetch(base, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ handsOff: on }),
      });
      if (!res.ok) throw new Error(await errorText(res, 'Could not save hands-off offers'));
      const saved = await res.json() as { handsOff: boolean };
      onOrgUpdated({ handsOff: saved.handsOff });
      toast({
        title: saved.handsOff ? 'Hands-off offers on' : 'Hands-off offers off',
        description: saved.handsOff
          ? 'Hasi now offers new drafts to providers by itself.'
          : 'New drafts wait for a Hasi admin to send them again.',
      });
    } catch (e) {
      toast({ title: 'Could not save hands-off offers', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setHandsOffSaving(false);
    }
  };

  const noKeysYet = keys !== null && keys.length === 0;
  const hasUsable = (kind: KeyKind) => (keys ?? []).some(k => k.kind === kind && isUsable(k));
  const modeInfo = AI_MODES.find(m => m.value === mode) ?? AI_MODES[0];

  // ── Status line ──
  const statusLine = (() => {
    if (!keys) return null;
    if (!savedUrl) return { tone: 'muted' as const, text: "Not sending case updates: Lucha's address is not set." };
    if (!hasUsable('hasi_signing')) return { tone: 'warn' as const, text: 'Not sending case updates: create the Hasi signing secret first.' };
    if (!status) return null;
    if (status.pendingEvents === 0) {
      return { tone: 'ok' as const, text: `All case updates delivered${status.lastDeliveredAt ? ` · last ${fmtDateTime(status.lastDeliveredAt)}` : ''}.` };
    }
    const waiting = `${status.pendingEvents} update${status.pendingEvents === 1 ? '' : 's'} waiting to be sent to Lucha`;
    return status.lastError
      ? { tone: 'error' as const, text: `${waiting}. Last error: ${status.lastError}${status.lastErrorAttempts ? ` (${status.lastErrorAttempts} attempt${status.lastErrorAttempts === 1 ? '' : 's'})` : ''}${status.nextAttemptAt ? ` · next try ${fmtDateTime(status.nextAttemptAt)}` : ''}.` }
      : { tone: 'muted' as const, text: `${waiting}.` };
  })();

  const toneClass = {
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-800',
    error: 'border-red-200 bg-red-50 text-red-800',
    muted: 'border-border bg-muted/40 text-muted-foreground',
  };
  const ToneIcon = statusLine?.tone === 'ok' ? CheckCircle2 : statusLine?.tone === 'muted' ? Clock : AlertCircle;

  const confirmCopy = (() => {
    if (!confirm) return null;
    if (confirm.action === 'replace') {
      const info = kindInfo(confirm.kind);
      return {
        title: `Replace ${info.secretName}?`,
        body: confirm.kind === 'api_key'
          ? `The current API key stops working at once. Lucha cannot reach Hasi until you paste the new key into Lucha's Replit Secrets as ${info.secretName}.`
          : `The current secret keeps working for 7 more days, so nothing breaks while you paste the new one into Lucha's Replit Secrets as ${info.secretName}. After that only the new one works.`,
        action: 'Replace',
      };
    }
    const info = kindInfo(confirm.key.kind);
    const effect = confirm.key.kind === 'api_key'
      ? 'Lucha can no longer call Hasi with it.'
      : confirm.key.kind === 'lucha_signing'
        ? 'Hasi refuses calls from Lucha signed with it.'
        : 'Hasi stops signing case updates with it; without another Hasi signing secret, updates wait.';
    return {
      title: `Revoke ${info.secretName} ${confirm.key.prefix}…?`,
      body: `It stops working at once and cannot be turned back on. ${effect}`,
      action: 'Revoke',
    };
  })();

  return (
    <>
      <Card data-testid="lucha-connection-card">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Plug className="h-4 w-4 text-muted-foreground" />
            Lucha connection
            <Badge variant="outline" className="text-[10px] font-normal">Admins only</Badge>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            The secrets Lucha uses to talk to Hasi, where Hasi sends case updates, and how far Lucha's AI coordinator may act on its own.
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          {loading && !keys ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the Lucha connection…
            </div>
          ) : loadError && !keys ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-800" role="alert">
              <span className="flex items-center gap-2 min-w-0"><AlertCircle className="h-4 w-4 shrink-0" /> {loadError}</span>
              <Button variant="outline" className="min-h-11 bg-background" onClick={() => void load()}>
                <RefreshCw className="h-4 w-4" /> Try again
              </Button>
            </div>
          ) : (
            <>
              {statusLine && (
                <div className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${toneClass[statusLine.tone]}`} data-testid="lucha-status">
                  <ToneIcon className="h-4 w-4 mt-0.5 shrink-0" />
                  <p className="min-w-0 break-words">{statusLine.text}</p>
                </div>
              )}

              {/* ── Secrets ── */}
              <section className="space-y-3" aria-labelledby="lucha-secrets-heading">
                <h3 id="lucha-secrets-heading" className="text-sm font-semibold flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-muted-foreground" /> Secrets for Lucha's Replit
                </h3>

                {noKeysYet && (
                  <ol className="rounded-lg border bg-muted/30 px-4 py-3 text-sm space-y-1.5 list-decimal list-inside marker:text-muted-foreground" data-testid="lucha-empty">
                    <li>Create the three secrets below. Each one is shown once: paste it into Lucha's Replit Secrets under the name shown, and for the two signing secrets also their key ID.</li>
                    <li>Add <span className="font-mono text-xs">HASI_BASE_URL</span> there too, with the value below.</li>
                    <li>Enter Lucha's address, choose the AI coordinator mode and whether Hasi offers jobs by itself at the bottom of this card.</li>
                  </ol>
                )}

                <div className="rounded-lg border divide-y">
                  {KINDS.map(info => {
                    const ofKind = (keys ?? []).filter(k => k.kind === info.kind);
                    const current = ofKind.filter(isUsable);
                    const old = ofKind.filter(k => !isUsable(k));
                    const shown = showOld[info.kind] ? ofKind : current;
                    const busy = busyKind === info.kind;
                    return (
                      <div key={info.kind} className="px-3 py-3 space-y-2" data-testid={`lucha-key-${info.kind}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-mono text-[13px] sm:text-sm font-medium break-all">{info.secretName}</p>
                            <p className="text-xs text-muted-foreground">{info.label} · {info.purpose}</p>
                            {current.length === 0 && (
                              <p className="mt-1 text-xs font-medium text-amber-700">{old.length ? 'No working secret. Create a new one.' : 'Not created yet.'}</p>
                            )}
                          </div>
                          <Button
                            variant={current.length ? 'outline' : 'default'}
                            className="min-h-11 shrink-0"
                            disabled={busy || busyKind !== null}
                            onClick={() => current.length ? setConfirm({ action: 'replace', kind: info.kind }) : void issue(info.kind, false)}
                          >
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : current.length ? <RefreshCw className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                            {current.length ? 'Replace' : 'Create'}
                          </Button>
                        </div>

                        {info.keyIdName && current[0] && (
                          <div className="flex items-center justify-between gap-2 rounded-md border border-dashed pl-2.5 pr-1 py-1" data-testid={`lucha-key-id-${info.kind}`}>
                            <div className="min-w-0 flex-1">
                              <p className="font-mono text-[11px] font-medium text-muted-foreground break-all">{info.keyIdName}</p>
                              <p className="font-mono text-sm break-all">{current[0].id}</p>
                            </div>
                            <Button
                              variant="ghost"
                              className="min-h-11 shrink-0"
                              onClick={() => void copy(current[0].id, info.keyIdName!)}
                              aria-label={`Copy ${info.keyIdName}`}
                            >
                              <Copy className="h-4 w-4" /> Copy
                            </Button>
                          </div>
                        )}

                        {shown.length > 0 && (
                          <ul className="space-y-1.5">
                            {shown.map(k => {
                              const state = keyState(k);
                              return (
                                <li key={k.id} className="flex items-center justify-between gap-2 rounded-md bg-muted/30 pl-2.5 pr-1 py-1.5">
                                  <div className="min-w-0 flex-1 text-xs space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono text-sm">{k.prefix}…</span>
                                      {state === 'active' && <Badge className="text-[10px] font-normal bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100">In use</Badge>}
                                      {state === 'ending' && <Badge variant="outline" className="text-[10px] font-normal border-amber-300 text-amber-800">Works until {fmtDate(k.expiresAt)}</Badge>}
                                      {state === 'expired' && <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">Expired {fmtDate(k.expiresAt)}</Badge>}
                                      {state === 'revoked' && <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">Revoked {fmtDate(k.revokedAt)}</Badge>}
                                    </div>
                                    <p className="text-muted-foreground">
                                      Created {fmtDate(k.createdAt)} · {k.lastUsedAt ? `last used ${fmtDateTime(k.lastUsedAt)}` : 'never used'}
                                    </p>
                                  </div>
                                  {isUsable(k) && (
                                    <Button
                                      variant="ghost"
                                      className="min-h-11 text-destructive hover:text-destructive shrink-0"
                                      disabled={busyKeyId === k.id || busyKind !== null}
                                      onClick={() => setConfirm({ action: 'revoke', key: k })}
                                      aria-label={`Revoke ${info.secretName} ${k.prefix}`}
                                    >
                                      {busyKeyId === k.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                                      Revoke
                                    </Button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {old.length > 0 && (
                          <Button
                            variant="link"
                            className="min-h-11 h-auto px-0 text-xs text-muted-foreground"
                            onClick={() => setShowOld(s => ({ ...s, [info.kind]: !s[info.kind] }))}
                          >
                            {showOld[info.kind] ? 'Hide old secrets' : `Show ${old.length} old secret${old.length === 1 ? '' : 's'}`}
                          </Button>
                        )}
                      </div>
                    );
                  })}

                  <div className="px-3 py-3 flex flex-wrap items-center justify-between gap-2" data-testid="lucha-base-url">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-medium">HASI_BASE_URL</p>
                      <p className="font-mono text-xs text-muted-foreground break-all">{HASI_BASE_URL}</p>
                    </div>
                    <Button variant="outline" className="min-h-11 shrink-0" onClick={() => void copy(HASI_BASE_URL, 'HASI_BASE_URL')}>
                      <Copy className="h-4 w-4" /> Copy
                    </Button>
                  </div>
                </div>
              </section>

              {/* ── Address ── */}
              <section className="space-y-2" aria-labelledby="lucha-url-heading">
                <Label id="lucha-url-heading" htmlFor="lucha-url" className="text-sm font-semibold flex items-center gap-2">
                  <Globe className="h-4 w-4 text-muted-foreground" /> Lucha's address
                </Label>
                <p className="text-xs text-muted-foreground">Hasi sends case updates here. Leave it empty to stop sending.</p>
                <form
                  className="flex flex-col sm:flex-row gap-2"
                  onSubmit={e => { e.preventDefault(); void saveUrl(); }}
                  noValidate
                >
                  <Input
                    id="lucha-url"
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://lucha.example.com"
                    className="h-11 font-mono text-sm"
                    value={url}
                    aria-invalid={!!urlMessage}
                    aria-describedby={urlMessage ? 'lucha-url-error' : undefined}
                    disabled={urlSaving}
                    onChange={e => { setUrl(e.target.value); setUrlError(null); }}
                    onBlur={() => setUrlTouched(true)}
                  />
                  <Button type="submit" className="min-h-11 shrink-0" disabled={urlSaving || !urlChanged}>
                    {urlSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Save address
                  </Button>
                </form>
                {urlMessage && (
                  <p id="lucha-url-error" className="text-xs text-destructive flex items-center gap-1.5" role="alert">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {urlMessage}
                  </p>
                )}
              </section>

              {/* ── AI coordinator ── */}
              <section className="space-y-2" aria-labelledby="lucha-ai-heading">
                <Label id="lucha-ai-heading" htmlFor="lucha-ai-mode" className="text-sm font-semibold flex items-center gap-2">
                  <Bot className="h-4 w-4 text-muted-foreground" /> AI coordinator
                </Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Select value={mode} onValueChange={v => setMode(v as AiMode)} disabled={modeSaving}>
                    <SelectTrigger id="lucha-ai-mode" className="h-11 sm:max-w-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {AI_MODES.map(m => <SelectItem key={m.value} value={m.value} className="min-h-11">{m.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button className="min-h-11 shrink-0" disabled={modeSaving || mode === savedMode} onClick={() => void saveMode()}>
                    {modeSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Save mode
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{modeInfo.detail}</p>
              </section>

              {/* ── Hands-off offers ── */}
              <section className="flex items-start justify-between gap-4 rounded-lg border bg-muted/30 px-3 py-3" aria-labelledby="lucha-handsoff-heading" data-testid="lucha-hands-off">
                <div className="min-w-0">
                  <Label id="lucha-handsoff-heading" htmlFor="lucha-hands-off" className="text-sm font-semibold flex items-center gap-2">
                    <Send className="h-4 w-4 text-muted-foreground" /> Hands-off offers
                  </Label>
                  <p id="lucha-handsoff-detail" className="mt-1 text-xs text-muted-foreground">
                    Hasi offers Lucha's jobs on WhatsApp to one provider at a time and moves on when nobody answers; admins only get notices.
                  </p>
                </div>
                <div className="flex min-h-11 items-center gap-2 shrink-0">
                  {handsOffSaving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
                  <Switch
                    id="lucha-hands-off"
                    className="relative after:absolute after:-inset-3 after:content-['']"
                    aria-describedby="lucha-handsoff-detail"
                    checked={org.handsOff ?? false}
                    disabled={handsOffSaving}
                    onCheckedChange={checked => void saveHandsOff(checked)}
                  />
                </div>
              </section>
            </>
          )}
        </CardContent>
      </Card>

      {/* ── Confirm replace / revoke ── */}
      <AlertDialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(null); }}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">{confirmCopy?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmCopy?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={`min-h-11 ${confirm?.action === 'revoke' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''}`}
              onClick={() => {
                const c = confirm;
                setConfirm(null);
                if (!c) return;
                if (c.action === 'replace') void issue(c.kind, true);
                else void revoke(c.key);
              }}
            >
              {confirmCopy?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── New secret, shown once ── */}
      <AlertDialog open={!!revealed} onOpenChange={open => { if (!open) closeRevealed(); }}>
        <AlertDialogContent className="max-w-lg">
          {revealed && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>New {kindInfo(revealed.kind).secretName}</AlertDialogTitle>
                <AlertDialogDescription className="text-foreground">
                  Paste it into Lucha's Replit Secrets as <span className="font-mono font-semibold">{kindInfo(revealed.kind).secretName}</span> now; Hasi cannot show it again.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="space-y-2">
                <div className="rounded-md border bg-muted/40 px-3 py-2.5 font-mono text-sm break-all select-all" data-testid="lucha-secret-value">
                  {revealed.secret}
                </div>
                <Button variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => void copy(revealed.secret, kindInfo(revealed.kind).secretName)}>
                  <Copy className="h-4 w-4" /> Copy secret
                </Button>
                {kindInfo(revealed.kind).keyIdName && (
                  <div className="rounded-md border bg-muted/20 px-3 py-2.5 space-y-2" data-testid="lucha-secret-key-id">
                    <p className="text-sm">
                      Also add <span className="font-mono font-semibold">{kindInfo(revealed.kind).keyIdName}</span> = <span className="font-mono break-all">{revealed.id}</span>
                    </p>
                    <Button variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => void copy(revealed.id, kindInfo(revealed.kind).keyIdName!)}>
                      <Copy className="h-4 w-4" /> Copy key ID
                    </Button>
                  </div>
                )}
                {revealed.replaced && (
                  <p className="text-xs text-muted-foreground">
                    {revealed.kind === 'api_key'
                      ? 'The old API key has stopped working.'
                      : 'The old secret keeps working for 7 more days.'}
                  </p>
                )}
              </div>
              <AlertDialogFooter>
                <AlertDialogAction className="min-h-11" onClick={closeRevealed}>I've saved it in Lucha</AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
