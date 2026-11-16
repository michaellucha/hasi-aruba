import { useState, useEffect, useRef } from 'react';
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
import { Textarea } from '@/components/ui/textarea';
import { VerificationBadges } from '@/components/verification-badges';
import { AuthImage } from '@/components/auth-image';
import { MediaItem } from '@/components/media-item';
import { useToast } from '@/hooks/use-toast';
import type { Category, Area } from '@workspace/api-client-react';

interface GoogleStatus { googleConnected: boolean; hasPassword: boolean; canDisconnect: boolean; }
interface WorkPhoto { id: string; url: string; caption: string | null; }

function useGoogleStatus(token: string | null) {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const fetch_ = () => {
    if (!token) return;
    fetch('/api/auth/google/status', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: GoogleStatus | null) => { if (d) setStatus(d); })
      .catch(() => {});
  };
  useEffect(fetch_, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  return { status, refetch: fetch_ };
}

function useWorkPhotos(token: string | null) {
  const [photos, setPhotos] = useState<WorkPhoto[]>([]);
  const load = () => {
    if (!token) return Promise.resolve();
    return fetch('/api/provider/me/work-photos', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((d: WorkPhoto[]) => setPhotos(d))
      .catch(() => {});
  };
  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  return { photos, reload: load };
}

/**
 * Prove the WhatsApp number on the profile: get a one-time code here (signed in) and send it from
 * that WhatsApp to Hasi. Only a verified number can act for the provider on WhatsApp once Hasi
 * switches verification on.
 */
function WhatsappVerify({ token, verified, hasNumber, onDone }: { token: string | null; verified: boolean; hasNumber: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState<{ message: string; waLink: string | null } | null>(null);
  if (!hasNumber) return null;
  if (verified) return <div className="text-xs text-emerald-700 mt-1">✓ {t('profile.wa.verified')}</div>;
  const getCode = async () => {
    if (!token) return;
    setBusy(true); setFailed(false);
    try {
      const r = await fetch('/api/provider/me/whatsapp/verify-code', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error('failed');
      const d = await r.json() as { message: string; waLink: string | null };
      setCode({ message: d.message, waLink: d.waLink });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs space-y-2">
      <div className="font-medium text-amber-900">{t('profile.wa.notVerified')}</div>
      {!code ? (
        <Button size="sm" variant="outline" className="min-h-[44px]" onClick={getCode} disabled={busy}>
          {busy ? t('profile.wa.getting') : t('profile.wa.getCode')}
        </Button>
      ) : (
        <div className="space-y-2">
          <div className="text-amber-900">{t('profile.wa.sendHint')}</div>
          <div className="font-mono text-sm bg-white border rounded px-2 py-1 select-all break-all">{code.message}</div>
          {code.waLink && (
            <a href={code.waLink} target="_blank" rel="noreferrer"
              className="inline-flex min-h-[44px] items-center rounded-md bg-emerald-600 px-3 text-white font-medium">
              {t('profile.wa.open')}
            </a>
          )}
          <div className="text-muted-foreground">{t('profile.wa.expires')}</div>
          <button type="button" className="underline min-h-[44px]" onClick={onDone}>{t('profile.wa.check')}</button>
        </div>
      )}
      {failed && <div className="text-red-700">{t('profile.error')}</div>}
    </div>
  );
}

export default function ProviderProfilePage() {
  const { data: profile, isLoading, refetch } = useGetMyProviderProfile();
  const { token } = useAuth();
  const { t, lang } = useI18n();
  const { status: googleStatus, refetch: refetchGoogle } = useGoogleStatus(token);
  const { photos: workPhotos, reload: reloadPhotos } = useWorkPhotos(token);
  const { toast } = useToast();
  const [, setLocation] = useLocation();

  // All-categories and all-areas for the multi-selects
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [allAreas, setAllAreas] = useState<Area[]>([]);

  // Raw profile data (with IDs for categories/areas)
  const [rawCategoriesServed, setRawCategoriesServed] = useState<string[]>([]);
  const [rawAreasServed, setRawAreasServed] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/categories').then((r) => r.json()).then(setAllCategories).catch(() => {});
    fetch('/api/areas').then((r) => r.json()).then(setAllAreas).catch(() => {});
  }, []);

  // Load raw IDs from the profile endpoint
  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/me/profile', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { categoriesServed?: string[]; areasServed?: string[] } | null) => {
        if (d) {
          setRawCategoriesServed(d.categoriesServed ?? []);
          setRawAreasServed(d.areasServed ?? []);
        }
      })
      .catch(() => {});
  }, [token, profile]);

  // Edit mode state
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [legalFirstName, setLegalFirstName] = useState('');
  const [legalLastName, setLegalLastName] = useState('');
  const [bio, setBio] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [minimumCallout, setMinimumCallout] = useState('');
  const [quotesFromPhotos, setQuotesFromPhotos] = useState(false);
  const [editCategories, setEditCategories] = useState<string[]>([]);
  const [editAreas, setEditAreas] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const startEdit = () => {
    if (!profile) return;
    setDisplayName(profile.displayName ?? '');
    setCompanyName((profile as unknown as Record<string,string>).companyName ?? profile.displayName ?? '');
    setLegalFirstName((profile as unknown as Record<string,string>).legalFirstName ?? '');
    setLegalLastName((profile as unknown as Record<string,string>).legalLastName ?? '');
    setBio(profile.bio ?? '');
    setWhatsapp(profile.whatsapp ?? '');
    setMinimumCallout(profile.minimumCallout != null ? String(profile.minimumCallout) : '');
    setQuotesFromPhotos(profile.quotesFromPhotos ?? false);
    setEditCategories([...rawCategoriesServed]);
    setEditAreas([...rawAreasServed]);
    setEditing(true);
  };

  const handleSave = async () => {
    if (!token) return;
    if (!companyName.trim()) { toast({ title: lang === 'es' ? 'Nombre de empresa requerido' : 'Company name is required', variant: 'destructive' }); return; }
    if (!legalFirstName.trim()) { toast({ title: lang === 'es' ? 'Nombre legal requerido' : 'Legal first name is required', variant: 'destructive' }); return; }
    if (!legalLastName.trim()) { toast({ title: lang === 'es' ? 'Apellido legal requerido' : 'Legal last name is required', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const res = await fetch('/api/provider/me/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          displayName: displayName || undefined,
          companyName: companyName.trim(),
          legalFirstName: legalFirstName.trim(),
          legalLastName: legalLastName.trim(),
          bio: bio || undefined,
          whatsapp: whatsapp || undefined,
          minimumCallout: minimumCallout ? parseFloat(minimumCallout) : undefined,
          quotesFromPhotos,
          categoriesServed: editCategories,
          areasServed: editAreas,
        }),
      });
      if (!res.ok) throw new Error('Failed');
      setRawCategoriesServed(editCategories);
      setRawAreasServed(editAreas);
      await refetch();
      setEditing(false);
      toast({ title: t('profile.saved') });
    } catch {
      toast({ title: t('profile.error'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  // Work photo upload
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoUpload = async (file: File) => {
    if (!token) return;
    setUploadingPhoto(true);
    try {
      // 1. Get presigned upload URL via provider-authenticated endpoint
      const metaRes = await fetch('/api/provider/me/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
      });
      if (!metaRes.ok) throw new Error('Failed to get upload URL');
      const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as { uploadURL: string; objectPath: string; uploadTokenId: string };

      // 2. Upload directly to storage
      const uploadRes = await fetch(uploadURL, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
      if (!uploadRes.ok) throw new Error('Upload failed');

      // 3. Save to work photos (include token to prove ownership of this upload)
      const saveRes = await fetch('/api/provider/me/work-photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: objectPath, uploadTokenId }),
      });
      if (!saveRes.ok) {
        const body = await saveRes.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Failed to save photo');
      }

      // Await reload so the Add button only re-enables once the fresh list is known.
      await reloadPhotos();
      toast({ title: t('profile.photos.saved') });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast({ title: msg || t('common.error'), variant: 'destructive' });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDeletePhoto = async (photoId: string) => {
    if (!token) return;
    try {
      await fetch(`/api/provider/me/work-photos/${photoId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      reloadPhotos();
      toast({ title: t('profile.photos.deleted') });
    } catch {
      toast({ title: t('common.error'), variant: 'destructive' });
    }
  };

  // ── Invoice Template state ───────────────────────────────────────────────────
  interface InvoiceTemplate {
    legalName: string | null; kvkNumber: string | null; persoonsnummer: string | null;
    invoiceEmail: string | null; invoicePhone: string | null;
    accountHolderName: string | null; bankName: string | null; bankAccountNumber: string | null;
    defaultCurrency: string; logoUrl: string | null; businessAddress: string | null;
    invoiceColor: string; invoicePrefix: string; startingInvoiceNumber: number;
    paymentInstructions: string | null; invoiceNotes: string | null;
  }
  const [invoiceTmpl, setInvoiceTmpl] = useState<InvoiceTemplate | null>(null);
  const [invoiceTmplLoaded, setInvoiceTmplLoaded] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState(false);
  const [invoiceForm, setInvoiceForm] = useState<InvoiceTemplate>({
    legalName: '', kvkNumber: '', persoonsnummer: '', invoiceEmail: '', invoicePhone: '',
    accountHolderName: '', bankName: '', bankAccountNumber: '', defaultCurrency: 'AWG',
    logoUrl: '', businessAddress: '', invoiceColor: '#1a56db',
    invoicePrefix: 'INV', startingInvoiceNumber: 1,
    paymentInstructions: '', invoiceNotes: '',
  });
  const [savingInvoice, setSavingInvoice] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const logoFileInputRef = useRef<HTMLInputElement>(null);

  const handleLogoUpload = async (file: File) => {
    if (!token) return;
    setLogoUploading(true);
    try {
      const metaRes = await fetch('/api/provider/me/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type }),
      });
      if (!metaRes.ok) throw new Error('Failed to get upload URL');
      const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as { uploadURL: string; objectPath: string; uploadTokenId: string };
      const uploadRes = await fetch(uploadURL, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
      if (!uploadRes.ok) throw new Error('Upload failed');
      const confirmRes = await fetch('/api/provider/me/invoice-logo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ objectPath, uploadTokenId }),
      });
      if (!confirmRes.ok) throw new Error('Failed to confirm upload');
      const { logoUrl } = await confirmRes.json() as { logoUrl: string };
      setInvoiceForm(f => ({ ...f, logoUrl }));
      // Also update invoiceTmpl so the view mode shows the new logo immediately
      // (without this, saving the form afterwards could overwrite invoiceTmpl with
      // a stale DB response if the save races ahead of the /invoice-logo confirmation)
      setInvoiceTmpl(prev => prev ? { ...prev, logoUrl } : null);
      toast({ title: t('profile.photos.saved') });
    } catch {
      toast({ title: t('common.error'), variant: 'destructive' });
    } finally {
      setLogoUploading(false);
    }
  };

  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/me/invoice-template', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : null)
      .then((d: InvoiceTemplate | null) => { setInvoiceTmpl(d); setInvoiceTmplLoaded(true); })
      .catch(() => setInvoiceTmplLoaded(true));
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const startEditInvoice = () => {
    setInvoiceForm({
      legalName: invoiceTmpl?.legalName ?? '',
      kvkNumber: invoiceTmpl?.kvkNumber ?? '',
      persoonsnummer: '', // always clear sensitive fields; user must re-enter to update
      invoiceEmail: invoiceTmpl?.invoiceEmail ?? '',
      invoicePhone: invoiceTmpl?.invoicePhone ?? '',
      accountHolderName: invoiceTmpl?.accountHolderName ?? '',
      bankName: invoiceTmpl?.bankName ?? '',
      bankAccountNumber: '', // always clear sensitive fields
      defaultCurrency: invoiceTmpl?.defaultCurrency ?? 'AWG',
      logoUrl: invoiceTmpl?.logoUrl ?? '',
      businessAddress: invoiceTmpl?.businessAddress ?? '',
      invoiceColor: invoiceTmpl?.invoiceColor ?? '#1a56db',
      invoicePrefix: invoiceTmpl?.invoicePrefix ?? 'INV',
      startingInvoiceNumber: invoiceTmpl?.startingInvoiceNumber ?? 1,
      paymentInstructions: invoiceTmpl?.paymentInstructions ?? '',
      invoiceNotes: invoiceTmpl?.invoiceNotes ?? '',
    });
    setEditingInvoice(true);
  };

  const handleSaveInvoice = async () => {
    if (!token) return;
    setSavingInvoice(true);
    try {
      const res = await fetch('/api/provider/me/invoice-template', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ...invoiceForm,
          persoonsnummer: invoiceForm.persoonsnummer || undefined,
          bankAccountNumber: invoiceForm.bankAccountNumber || undefined,
        }),
      });
      if (!res.ok) throw new Error('Failed');
      const updated = await res.json() as InvoiceTemplate;
      setInvoiceTmpl(updated);
      setEditingInvoice(false);
      toast({ title: t('invoice.template.saved') });
    } catch {
      toast({ title: t('invoice.template.saveError'), variant: 'destructive' });
    } finally {
      setSavingInvoice(false);
    }
  };

  const ivField = (k: keyof InvoiceTemplate) =>
    (v: string) => setInvoiceForm(f => ({ ...f, [k]: v }));

  // Password change state
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const handleChangePassword = async () => {
    if (newPassword.length < 8) { toast({ title: t('profile.password.error.short'), variant: 'destructive' }); return; }
    if (newPassword !== confirmPassword) { toast({ title: t('profile.password.error.mismatch'), variant: 'destructive' }); return; }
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
        setShowPasswordForm(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
        refetchGoogle();
      } else {
        const data = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: data.error ?? t('common.error'), variant: 'destructive' });
      }
    } catch { toast({ title: t('common.error'), variant: 'destructive' }); }
    finally { setPasswordSaving(false); }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('success') === 'google_linked') {
      toast({ title: 'Google connected', description: 'Your Google account has been linked.' });
      refetchGoogle(); setLocation('/provider/profile', { replace: true });
    } else if (params.get('error') === 'google_already_linked') {
      toast({ title: 'Already linked', description: 'That Google account is already connected to another provider.', variant: 'destructive' });
      setLocation('/provider/profile', { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleConnectGoogle = async () => {
    if (!token) return;
    const res = await fetch('/api/auth/google/link-init', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) { toast({ title: 'Error', description: 'Could not start Google connection.', variant: 'destructive' }); return; }
    const { redirectUrl } = await res.json() as { redirectUrl: string };
    window.location.href = redirectUrl;
  };

  const handleDisconnectGoogle = async () => {
    if (!token) return;
    setDisconnecting(true);
    try {
      const res = await fetch('/api/auth/google/unlink', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { toast({ title: 'Google disconnected' }); refetchGoogle(); }
      else { const d = await res.json().catch(() => ({})); toast({ title: 'Error', description: (d as {error?:string}).error ?? 'Something went wrong', variant: 'destructive' }); }
    } catch { toast({ title: 'Error', description: 'Something went wrong', variant: 'destructive' }); }
    finally { setDisconnecting(false); }
  };

  // Declared before the early returns below so the hook order stays stable.
  const [linkCopied, setLinkCopied] = useState(false);

  if (isLoading) {
    return (
      <ProviderLayout>
        <div className="space-y-6">
          <h1 className="font-display text-3xl font-bold">{t('provider.profile')}</h1>
          <Card className="animate-pulse"><CardContent className="p-12"><div className="h-4 bg-muted rounded w-1/2 mb-3" /><div className="h-4 bg-muted rounded w-3/4" /></CardContent></Card>
        </div>
      </ProviderLayout>
    );
  }

  if (!profile) return null;

  const initials = profile.displayName.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);

  // Profile completion
  const completionChecks = [
    { label: t('profile.completion.displayName'), done: !!profile.displayName },
    { label: t('profile.completion.bio'), done: !!profile.bio },
    { label: t('profile.completion.whatsapp'), done: !!profile.whatsapp },
    { label: t('profile.completion.photo'), done: workPhotos.length > 0 },
    { label: t('profile.completion.categories'), done: rawCategoriesServed.length > 0 },
    { label: t('profile.completion.areas'), done: rawAreasServed.length > 0 },
  ];
  const completedCount = completionChecks.filter(c => c.done).length;
  const completionPct = Math.round((completedCount / completionChecks.length) * 100);

  const profileSlug = profile.profileSlug;
  const shareUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/providers/${profileSlug || profile.id}`
    : `/providers/${profileSlug || profile.id}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareUrl).then(() => {
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    }).catch(() => {});
  };

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.profile')}</h1>
            <p className="text-sm text-muted-foreground mt-1">{t('profile.subtitle')}</p>
          </div>
          <a
            href={`/providers/${profileSlug || profile.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-secondary/30 text-secondary bg-[#EAF9F7] hover:bg-secondary/20 transition-colors"
          >
            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
            {t('profile.viewPublic')}
          </a>
        </div>

        {/* ── Share card ── */}
        <Card className="border-secondary/20 bg-gradient-to-r from-[#EAF9F7] to-white">
          <CardContent className="p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-[#062B4F]">{t('profile.share.title')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{t('profile.share.subtitle')}</p>
                <p className="text-xs font-mono mt-1.5 truncate text-secondary">{shareUrl}</p>
              </div>
              <Button
                size="sm"
                variant={linkCopied ? 'default' : 'outline'}
                onClick={handleCopyLink}
                className="shrink-0 gap-1.5 transition-all"
              >
                {linkCopied ? (
                  <>
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    {t('profile.share.copied')}
                  </>
                ) : (
                  <>
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                    {t('profile.share.copy')}
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Completion bar */}
        {completionPct < 100 && (
          <Card className="border-secondary/20 bg-[#EAF9F7]">
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-2">
                <p className="text-sm font-semibold text-secondary">{t('profile.completion.title')}</p>
                <span className="text-sm font-bold text-secondary">{completionPct}%</span>
              </div>
              <div className="h-2 rounded-full bg-secondary/20 overflow-hidden mb-3">
                <div className="h-full rounded-full bg-secondary transition-all" style={{ width: `${completionPct}%` }} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {completionChecks.map(c => (
                  <span key={c.label} className={`text-xs flex items-center gap-1 ${c.done ? 'text-secondary' : 'text-muted-foreground'}`}>
                    {c.done ? '✓' : '○'} {c.label}
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* ── Profile Info ── */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-lg">{t('profile.section.info')}</CardTitle>
            {!editing && (
              <Button variant="outline" size="sm" onClick={startEdit}>{t('profile.edit')}</Button>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-start gap-5">
              <Avatar className="h-20 w-20 shrink-0">
                {profile.logoUrl && <AvatarImage src={profile.logoUrl} />}
                <AvatarFallback className="bg-primary text-primary-foreground font-semibold text-xl">{initials}</AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                {editing ? (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-company">{lang === 'es' ? 'Nombre de empresa o negocio' : 'Company or business name'} <span className="text-destructive">*</span></Label>
                      <Input id="edit-company" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder={lang === 'es' ? 'p.ej. Renovaciones García' : 'e.g. Garcia Renovations'} />
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="edit-legal-first">{lang === 'es' ? 'Nombre legal' : 'Legal first name'} <span className="text-destructive">*</span></Label>
                        <Input id="edit-legal-first" value={legalFirstName} onChange={(e) => setLegalFirstName(e.target.value)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="edit-legal-last">{lang === 'es' ? 'Apellido legal' : 'Legal last name'} <span className="text-destructive">*</span></Label>
                        <Input id="edit-legal-last" value={legalLastName} onChange={(e) => setLegalLastName(e.target.value)} />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-name">{t('profile.field.displayName')}</Label>
                      <Input id="edit-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                      <p className="text-xs text-muted-foreground">{lang === 'es' ? 'Nombre que ven los clientes en tu perfil público' : 'Name customers see on your public profile'}</p>
                    </div>
                  </div>
                ) : (
                  <>
                    <h2 className="font-display text-2xl font-bold mb-1">{(profile as unknown as Record<string,string>).companyName || profile.displayName}</h2>
                    {(profile as unknown as Record<string,string>).legalFirstName && (
                      <div className="text-sm text-muted-foreground mb-1">
                        {lang === 'es' ? 'Persona de contacto' : 'Contact person'}: {(profile as unknown as Record<string,string>).legalFirstName} {(profile as unknown as Record<string,string>).legalLastName}
                      </div>
                    )}
                    <div className="text-sm text-muted-foreground mb-2">
                      {profile.isCompany ? (lang === 'es' ? 'Empresa' : 'Business') : (lang === 'es' ? 'Individual' : 'Individual')} · {profile.status}
                    </div>
                    <VerificationBadges badges={profile.badges} />
                  </>
                )}
              </div>
            </div>

            {editing ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-bio">{t('profile.field.bio')}</Label>
                  <Textarea id="edit-bio" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-wa">{t('profile.field.whatsapp')}</Label>
                    <Input id="edit-wa" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-callout">{t('profile.field.minimumCallout')}</Label>
                    <Input id="edit-callout" type="number" min={0} step={5} value={minimumCallout} onChange={(e) => setMinimumCallout(e.target.value)} />
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-4">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input type="checkbox" className="rounded" checked={quotesFromPhotos} onChange={(e) => setQuotesFromPhotos(e.target.checked)} />
                    <span className="text-sm">{t('profile.field.quotesFromPhotos')}</span>
                  </label>
                </div>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" onClick={handleSave} disabled={saving}>{saving ? t('common.loading') : t('profile.save')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {profile.bio && (
                  <div>
                    <div className="text-sm font-semibold mb-1">{t('profile.field.bio')}</div>
                    <p className="text-muted-foreground text-sm">{profile.bio}</p>
                  </div>
                )}
                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="font-semibold mb-0.5">Email</div>
                    <div className="text-muted-foreground">{profile.email || '—'}</div>
                  </div>
                  <div>
                    <div className="font-semibold mb-0.5">{t('profile.field.whatsapp')}</div>
                    <div className="text-muted-foreground">{profile.whatsapp || '—'}</div>
                    <WhatsappVerify
                      token={token}
                      hasNumber={!!profile.whatsapp}
                      verified={!!(profile as unknown as { whatsappVerified?: boolean }).whatsappVerified}
                      onDone={() => { refetch(); }}
                    />
                  </div>
                  {profile.minimumCallout != null && (
                    <div>
                      <div className="font-semibold mb-0.5">{t('profile.field.minimumCallout')}</div>
                      <div className="text-muted-foreground">AWG {profile.minimumCallout}</div>
                    </div>
                  )}
                  <div>
                    <div className="font-semibold mb-0.5">{t('profile.field.quotesFromPhotos')}</div>
                    <div className="text-muted-foreground">{profile.quotesFromPhotos ? (lang === 'es' ? 'Sí' : 'Yes') : (lang === 'es' ? 'No' : 'No')}</div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Services & Areas ── */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-lg">{t('profile.section.services')}</CardTitle>
            {!editing && (
              <Button variant="outline" size="sm" onClick={startEdit}>{t('profile.edit')}</Button>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            <div>
              <div className="text-sm font-semibold mb-2">{t('profile.categories.title')}</div>
              {allCategories.length === 0 ? (
                <p className="text-sm text-muted-foreground">—</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {allCategories.map((cat) => {
                    const active = editing ? editCategories.includes(cat.id) : rawCategoriesServed.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        disabled={!editing}
                        onClick={() => {
                          if (!editing) return;
                          setEditCategories((prev) =>
                            prev.includes(cat.id) ? prev.filter((id) => id !== cat.id) : [...prev, cat.id]
                          );
                        }}
                        className={[
                          'px-3 py-1 rounded-full text-sm border transition-colors',
                          active
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-background text-muted-foreground border-border',
                          editing ? 'cursor-pointer hover:opacity-80' : 'cursor-default',
                        ].join(' ')}
                      >
                        {lang === 'es' ? cat.nameEs : cat.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <div className="text-sm font-semibold mb-2">{t('profile.areas.title')}</div>
              {allAreas.length === 0 ? (
                <p className="text-sm text-muted-foreground">—</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {allAreas.map((area) => {
                    const active = editing ? editAreas.includes(area.id) : rawAreasServed.includes(area.id);
                    return (
                      <button
                        key={area.id}
                        type="button"
                        disabled={!editing}
                        onClick={() => {
                          if (!editing) return;
                          setEditAreas((prev) =>
                            prev.includes(area.id) ? prev.filter((id) => id !== area.id) : [...prev, area.id]
                          );
                        }}
                        className={[
                          'px-3 py-1 rounded-full text-sm border transition-colors',
                          active
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-background text-muted-foreground border-border',
                          editing ? 'cursor-pointer hover:opacity-80' : 'cursor-default',
                        ].join(' ')}
                      >
                        {lang === 'es' ? area.nameEs : area.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {editing && (
              <div className="flex gap-2 pt-1">
                <Button size="sm" onClick={handleSave} disabled={saving}>{saving ? t('common.loading') : t('profile.save')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Work Photos ── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('profile.photos.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
              {workPhotos.map((photo) => (
                <div key={photo.id} className="relative group aspect-square rounded-lg overflow-hidden border bg-muted">
                  <MediaItem
                    src={photo.url.replace(/^\/objects\//, '')}
                    alt={photo.caption ?? 'Work photo'}
                    mimeType={(photo as typeof photo & { mediaType?: string }).mediaType === 'video' ? 'video/mp4' : undefined}
                    className="w-full h-full object-cover"
                    fallback={
                      <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs p-2 text-center">
                        {photo.caption || 'Photo'}
                      </div>
                    }
                  />
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleDeletePhoto(photo.id)}
                    >
                      {t('profile.photos.delete')}
                    </Button>
                  </div>
                </div>
              ))}

              {!uploadingPhoto && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingPhoto}
                  className="aspect-square rounded-lg border-2 border-dashed border-border flex flex-col items-center justify-center gap-2 text-muted-foreground hover:border-primary hover:text-primary transition-colors disabled:opacity-50"
                >
                  {uploadingPhoto ? (
                    <span className="text-xs">{t('profile.photos.uploading')}</span>
                  ) : (
                    <>
                      <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                      <span className="text-xs font-medium">{t('profile.photos.upload')}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,video/x-m4v"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) { handlePhotoUpload(file); e.target.value = ''; }
              }}
            />
          </CardContent>
        </Card>

        {/* ── Invoice Template ── */}
        {invoiceTmplLoaded && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <div>
                <CardTitle className="text-lg">{t('invoice.template.title')}</CardTitle>
                <p className="text-sm text-muted-foreground mt-0.5">{t('invoice.template.subtitle')}</p>
              </div>
              {!editingInvoice && (
                <Button variant="outline" size="sm" onClick={startEditInvoice}>
                  {invoiceTmpl ? t('invoice.template.edit') : t('invoice.template.setup')}
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {!editingInvoice && !invoiceTmpl && (
                <div className="rounded-lg border border-dashed border-border bg-muted/30 p-6 text-center">
                  <p className="text-sm font-medium text-muted-foreground">{t('invoice.template.missing')}</p>
                  <p className="text-xs text-muted-foreground mt-1">{t('invoice.template.missingDetail')}</p>
                  <Button size="sm" className="mt-4" onClick={startEditInvoice}>{t('invoice.template.setup')}</Button>
                </div>
              )}

              {!editingInvoice && invoiceTmpl && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
                  {invoiceTmpl.logoUrl && (
                    <div className="sm:col-span-2 mb-2">
                      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('invoice.template.logo')}</span>
                      <div className="mt-1">
                        <AuthImage
                          src={invoiceTmpl.logoUrl.replace(/^\/objects\//, '')}
                          endpoint="/api/storage/invoice-logo/"
                          alt="Invoice logo"
                          className="h-12 w-auto object-contain rounded"
                          fallback={<div className="h-12 w-24 rounded bg-muted animate-pulse" />}
                        />
                      </div>
                    </div>
                  )}
                  {invoiceTmpl.invoiceColor && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('invoice.template.accentColor')}</span>
                      <div className="inline-flex items-center gap-2 mt-0.5">
                        <div className="h-5 w-5 rounded border" style={{ backgroundColor: invoiceTmpl.invoiceColor }} />
                        <span className="font-medium text-sm">{invoiceTmpl.invoiceColor}</span>
                      </div>
                    </div>
                  )}
                  {(
                    [
                      [t('invoice.template.legalName'), invoiceTmpl.legalName],
                      [t('invoice.template.kvkNumber'), invoiceTmpl.kvkNumber],
                      [t('invoice.template.persoonsnummer'), invoiceTmpl.persoonsnummer
                        ? <span className="text-muted-foreground italic">{invoiceTmpl.persoonsnummer} <span className="text-xs">({t('invoice.template.sensitive')})</span></span>
                        : null],
                      [t('invoice.template.email'), invoiceTmpl.invoiceEmail],
                      [t('invoice.template.phone'), invoiceTmpl.invoicePhone],
                      [t('invoice.template.bankName'), invoiceTmpl.bankName],
                      [t('invoice.template.accountHolder'), invoiceTmpl.accountHolderName],
                      [t('invoice.template.bankAccount'), invoiceTmpl.bankAccountNumber
                        ? <span className="text-muted-foreground italic">{invoiceTmpl.bankAccountNumber} <span className="text-xs">({t('invoice.template.sensitive')})</span></span>
                        : null],
                      [t('invoice.template.currency'), invoiceTmpl.defaultCurrency],
                      [t('invoice.template.prefix'), invoiceTmpl.invoicePrefix],
                      [t('invoice.template.startNumber'), String(invoiceTmpl.startingInvoiceNumber)],
                    ] as Array<[string, React.ReactNode] | null>
                  ).filter((item): item is [string, React.ReactNode] => item !== null && !!item[1]).map(([label, value]) => (
                    <div key={String(label)}>
                      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{label}</span>
                      <div className="mt-0.5 font-medium">{value}</div>
                    </div>
                  ))}
                </div>
              )}

              {editingInvoice && (
                <div className="space-y-4">
                  <p className="text-xs text-muted-foreground bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    {t('invoice.template.sensitiveHint')}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.legalName')}</Label>
                      <Input value={invoiceForm.legalName ?? ''} onChange={e => ivField('legalName')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.email')}</Label>
                      <Input type="email" value={invoiceForm.invoiceEmail ?? ''} onChange={e => ivField('invoiceEmail')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.phone')}</Label>
                      <Input value={invoiceForm.invoicePhone ?? ''} onChange={e => ivField('invoicePhone')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.kvkNumber')}</Label>
                      <Input value={invoiceForm.kvkNumber ?? ''} onChange={e => ivField('kvkNumber')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.persoonsnummer')}</Label>
                      <Input
                        value={invoiceForm.persoonsnummer ?? ''}
                        onChange={e => ivField('persoonsnummer')(e.target.value)}
                        placeholder={invoiceTmpl?.persoonsnummer ? t('invoice.template.sensitiveHint') : ''}
                      />
                      {invoiceTmpl?.persoonsnummer && !invoiceForm.persoonsnummer && (
                        <p className="text-xs text-muted-foreground">{t('invoice.template.sensitive')}</p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.bankName')}</Label>
                      <Input value={invoiceForm.bankName ?? ''} onChange={e => ivField('bankName')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.accountHolder')}</Label>
                      <Input value={invoiceForm.accountHolderName ?? ''} onChange={e => ivField('accountHolderName')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.bankAccount')}</Label>
                      <Input
                        value={invoiceForm.bankAccountNumber ?? ''}
                        onChange={e => ivField('bankAccountNumber')(e.target.value)}
                        placeholder={invoiceTmpl?.bankAccountNumber ? t('invoice.template.sensitiveHint') : ''}
                      />
                      {invoiceTmpl?.bankAccountNumber && !invoiceForm.bankAccountNumber && (
                        <p className="text-xs text-muted-foreground">{t('invoice.template.sensitive')}</p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.currency')}</Label>
                      <Input value={invoiceForm.defaultCurrency} onChange={e => ivField('defaultCurrency')(e.target.value)} placeholder="AWG" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.prefix')}</Label>
                      <Input value={invoiceForm.invoicePrefix} onChange={e => ivField('invoicePrefix')(e.target.value)} placeholder="INV" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.startNumber')}</Label>
                      <Input
                        type="number" min={1} step={1}
                        value={invoiceForm.startingInvoiceNumber}
                        onChange={e => setInvoiceForm(f => ({ ...f, startingInvoiceNumber: parseInt(e.target.value) || 1 }))}
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label>{t('invoice.template.address')}</Label>
                      <Textarea rows={2} value={invoiceForm.businessAddress ?? ''} onChange={e => ivField('businessAddress')(e.target.value)} />
                    </div>
                  </div>

                  {/* Optional fields */}
                  <div className="grid grid-cols-1 gap-4">
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.logo')}</Label>
                      <div className="flex items-center gap-3">
                        {invoiceForm.logoUrl && (
                          <AuthImage
                            src={invoiceForm.logoUrl.replace(/^\/objects\//, '')}
                            endpoint="/api/storage/invoice-logo/"
                            alt="Logo preview"
                            className="h-10 w-auto object-contain rounded border bg-muted/30"
                            fallback={<div className="h-10 w-16 rounded border bg-muted animate-pulse" />}
                          />
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={logoUploading}
                          onClick={() => logoFileInputRef.current?.click()}
                        >
                          {logoUploading
                            ? t('invoice.template.logoUploading')
                            : invoiceForm.logoUrl
                              ? t('invoice.template.logoChangeHint')
                              : t('invoice.template.logoUpload')}
                        </Button>
                        {invoiceForm.logoUrl && !logoUploading && (
                          <button
                            type="button"
                            className="text-xs text-destructive hover:underline"
                            onClick={async () => {
                              if (!token) return;
                              try {
                                await fetch('/api/provider/me/invoice-logo', {
                                  method: 'DELETE',
                                  headers: { Authorization: `Bearer ${token}` },
                                });
                              } catch { /* non-fatal */ }
                              setInvoiceForm(f => ({ ...f, logoUrl: '' }));
                              setInvoiceTmpl(prev => prev ? { ...prev, logoUrl: null } : null);
                            }}
                          >
                            {t('common.delete')}
                          </button>
                        )}
                      </div>
                      <input
                        ref={logoFileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={e => {
                          const file = e.target.files?.[0];
                          if (file) { handleLogoUpload(file); e.target.value = ''; }
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.accentColor')}</Label>
                      <div className="flex items-center gap-3">
                        <input
                          type="color"
                          value={invoiceForm.invoiceColor}
                          onChange={e => setInvoiceForm(f => ({ ...f, invoiceColor: e.target.value }))}
                          className="h-9 w-14 rounded border cursor-pointer p-0.5"
                        />
                        <span className="text-sm font-mono text-muted-foreground">{invoiceForm.invoiceColor}</span>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.paymentInstructions')}</Label>
                      <Textarea rows={2} value={invoiceForm.paymentInstructions ?? ''} onChange={e => ivField('paymentInstructions')(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label>{t('invoice.template.notes')}</Label>
                      <Textarea rows={2} value={invoiceForm.invoiceNotes ?? ''} onChange={e => ivField('invoiceNotes')(e.target.value)} />
                    </div>
                  </div>

                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={handleSaveInvoice} disabled={savingInvoice || logoUploading}>
                      {savingInvoice ? t('common.loading') : t('profile.save')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingInvoice(false)}>{t('common.cancel')}</Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* ── Sign-in Methods ── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('profile.section.signIn')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Password */}
            <div className="border-b pb-4">
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center text-muted-foreground text-sm font-bold">🔑</div>
                  <div>
                    <div className="text-sm font-medium">{lang === 'es' ? 'Contraseña' : 'Password'}</div>
                    <div className="text-xs text-muted-foreground">{googleStatus?.hasPassword ? t('profile.password.enabled') : t('profile.password.notSet')}</div>
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={() => setShowPasswordForm((v) => !v)}>
                  {googleStatus?.hasPassword ? t('profile.password.change') : t('profile.password.set')}
                </Button>
              </div>
              {showPasswordForm && (
                <div className="mt-2 rounded-lg border bg-muted/30 p-4 space-y-3">
                  {googleStatus?.hasPassword && (
                    <div className="space-y-1.5">
                      <Label htmlFor="current-pw">{t('profile.password.current')}</Label>
                      <Input id="current-pw" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="new-pw">{t('profile.password.new')}</Label>
                    <Input id="new-pw" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-pw">{t('profile.password.confirm')}</Label>
                    <Input id="confirm-pw" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={handleChangePassword} disabled={passwordSaving}>{passwordSaving ? t('common.loading') : t('profile.password.save')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setShowPasswordForm(false)}>{t('common.cancel')}</Button>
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
                  <div className="text-xs text-muted-foreground">{googleStatus?.googleConnected ? (lang === 'es' ? 'Conectado' : 'Connected') : (lang === 'es' ? 'No conectado' : 'Not connected')}</div>
                </div>
              </div>
              {googleStatus && (
                googleStatus.googleConnected ? (
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-secondary/10 text-secondary">{lang === 'es' ? 'Conectado' : 'Connected'}</span>
                    <Button variant="outline" size="sm" onClick={handleDisconnectGoogle} disabled={disconnecting || !googleStatus.canDisconnect}>
                      {disconnecting ? (lang === 'es' ? 'Desconectando…' : 'Disconnecting…') : (lang === 'es' ? 'Desconectar' : 'Disconnect')}
                    </Button>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" onClick={handleConnectGoogle}>{lang === 'es' ? 'Conectar Google' : 'Connect Google'}</Button>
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
