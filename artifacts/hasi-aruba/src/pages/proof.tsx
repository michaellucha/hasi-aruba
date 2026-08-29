/**
 * Public completion proof page — /proof/:token
 * No login required. Accessible to anyone with the unguessable link or QR code.
 * Shows before photos, after photos, and completion videos.
 * Handles revoked / not-found states gracefully.
 */
import { useParams } from 'wouter';
import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  PlayCircle, AlertCircle, ShieldOff, CalendarDays, Building2, Hash,
  Download, X, ImageIcon, ChevronLeft, ChevronRight, UserCheck, FileText,
  Wrench, HardHat, Home, ArrowRight, Users,
} from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ProofMedia {
  label: string;
  proxyUrl: string;
}

interface ActiveProvider {
  companyName: string | null;
  providerName: string;
}

interface ProofData {
  assignmentNumber: string;
  propertyName: string;
  title: string | null;
  description: string | null;
  completionDescription: string | null;
  serviceDate: string | null;
  orgName: string | null;
  providerName: string | null;
  providerCompanyName: string | null;
  activeProviders: ActiveProvider[];
  pdfProxyUrl: string | null;
  beforePhotos: ProofMedia[];
  afterPhotos: ProofMedia[];
  videos: ProofMedia[];
  operationalSnapshot: OperationalSnapshot | null;
}

interface OperationalSnapshot {
  statusLabel: string;
  occupancy: string;
  serviceWindow: string | null;
  capturedAt: string;
}

interface InvoiceProofJob {
  assignmentNumber: string;
  propertyName: string;
  title: string | null;
  completionDescription: string | null;
  serviceDate: string | null;
  providerName: string | null;
  providerCompanyName: string | null;
  proofUrl: string | null;
  beforePhotos: ProofMedia[];
  afterPhotos: ProofMedia[];
  videos: ProofMedia[];
  operationalSnapshot: OperationalSnapshot | null;
}

interface InvoiceProofData {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  providerName: string | null;
  providerCompanyName: string | null;
  clientOrgName: string | null;
  activeProviders: ActiveProvider[];
  pdfProxyUrl: string | null;
  jobs: InvoiceProofJob[];
}

interface LightboxState {
  items: ProofMedia[];
  index: number;
}

// ─── Download helper ──────────────────────────────────────────────────────────
// Fetches through the proxy (so revocation is enforced), then saves as a file.

async function triggerDownload(proxyUrl: string, filename: string, requestInit?: RequestInit) {
  // Opening the PDF window before the async authorization fetch preserves the
  // user gesture that Android/Brave requires for a download or PDF viewer.
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const mobileWindow = isMobile ? window.open('about:blank', '_blank') : null;
  try {
    const res = await fetch(proxyUrl, requestInit);
    if (!res.ok) throw new Error('fetch failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (mobileWindow) {
      mobileWindow.location.href = url;
      mobileWindow.focus();
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    mobileWindow?.close();
    // Fallback: open in new tab
    if (!requestInit?.headers) window.open(proxyUrl, '_blank', 'noopener,noreferrer');
  }
}

function useMediaBlobUrl(proxyUrl: string, requestInit?: RequestInit): string | null {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let currentUrl: string | null = null;
    fetch(proxyUrl, requestInit)
      .then(res => res.ok ? res.blob() : Promise.reject(new Error('media unavailable')))
      .then(blob => {
        currentUrl = URL.createObjectURL(blob);
        if (active) setBlobUrl(currentUrl);
      })
      .catch(() => { if (active) setBlobUrl(null); });
    return () => {
      active = false;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [proxyUrl, requestInit]);

  return blobUrl;
}

function ProofImage({ item, requestInit, className, alt }: {
  item: ProofMedia;
  requestInit?: RequestInit;
  className: string;
  alt: string;
}) {
  const src = useMediaBlobUrl(item.proxyUrl, requestInit);
  return src
    ? <img src={src} alt={alt} className={className} />
    : <div className={`${className} bg-gray-100 animate-pulse`} aria-label={`${alt} unavailable`} />;
}

function ProofVideo({ item, requestInit }: { item: ProofMedia; requestInit?: RequestInit }) {
  const src = useMediaBlobUrl(item.proxyUrl, requestInit);
  if (!src) return <div className="w-full aspect-video bg-gray-100 animate-pulse" />;
  return <video className="w-full aspect-video bg-black" controls preload="metadata" src={src}>Your browser does not support video playback.</video>;
}

// ─── Lightbox ─────────────────────────────────────────────────────────────────

function Lightbox({ state, onClose, requestInit }: { state: LightboxState; onClose: () => void; requestInit?: RequestInit }) {
  const [current, setCurrent] = useState(state.index);
  const item = state.items[current];
  const hasPrev = current > 0;
  const hasNext = current < state.items.length - 1;

  const prev = useCallback(() => hasPrev && setCurrent(c => c - 1), [hasPrev]);
  const next = useCallback(() => hasNext && setCurrent(c => c + 1), [hasNext]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, prev, next]);

  if (!item) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center"
      onClick={onClose}
    >
      {/* Close */}
      <button
        className="absolute top-4 right-4 text-white/80 hover:text-white p-2 rounded-full bg-black/40"
        onClick={onClose}
      >
        <X className="h-6 w-6" />
      </button>

      {/* Label */}
      <span className="absolute top-4 left-4 text-white/70 text-sm font-medium">
        {item.label} · {current + 1} / {state.items.length}
      </span>

      {/* Prev */}
      {hasPrev && (
        <button
          className="absolute left-3 text-white/80 hover:text-white p-3 rounded-full bg-black/40"
          onClick={e => { e.stopPropagation(); prev(); }}
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
      )}

      {/* Image */}
      <div onClick={e => e.stopPropagation()}>
        <ProofImage item={item} requestInit={requestInit} alt={item.label} className="max-h-[85vh] max-w-[92vw] object-contain rounded-lg shadow-2xl" />
      </div>

      {/* Next */}
      {hasNext && (
        <button
          className="absolute right-3 text-white/80 hover:text-white p-3 rounded-full bg-black/40"
          onClick={e => { e.stopPropagation(); next(); }}
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      )}

      {/* Download */}
      <button
        className="absolute bottom-4 right-4 flex items-center gap-2 text-white/80 hover:text-white text-sm px-3 py-2 rounded-full bg-black/40 hover:bg-black/60 transition-colors"
          onClick={e => { e.stopPropagation(); triggerDownload(item.proxyUrl, `${item.label}.jpg`, requestInit); }}
      >
        <Download className="h-4 w-4" />
        Download
      </button>
    </div>
  );
}

// ─── Photo grid section ───────────────────────────────────────────────────────

function PhotoGrid({
  title,
  items,
  onOpenLightbox,
  requestInit,
}: {
  title: string;
  items: ProofMedia[];
  onOpenLightbox: (items: ProofMedia[], index: number) => void;
  requestInit?: RequestInit;
}) {
  if (items.length === 0) return null;
  return (
    <section>
      <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-widest px-1 mb-2">{title}</h2>
      <div className="grid grid-cols-2 gap-2">
        {items.map((item, i) => (
          <div
            key={i}
            className="relative group cursor-pointer rounded-xl overflow-hidden border border-gray-200 bg-gray-100 aspect-[4/3]"
            onClick={() => onOpenLightbox(items, i)}
          >
            <ProofImage item={item} requestInit={requestInit} alt={item.label} className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
            {/* Download button on hover */}
            <button
              className="absolute bottom-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity bg-black/50 text-white rounded-full p-1.5"
              onClick={e => {
                e.stopPropagation();
                triggerDownload(item.proxyUrl, `${item.label}.jpg`, requestInit);
              }}
              title="Download"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function ActiveLuchaProviders({ providers }: { providers: ActiveProvider[] }) {
  if (providers.length === 0) return null;

  return (
    <section className="rounded-xl border border-cyan-100 bg-cyan-50/50 p-4 shadow-sm">
      <div className="flex gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cyan-100 text-cyan-700">
          <Users className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">Active Lucha service providers</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            These providers are approved to work with this organization. Hasi coordinates requests; independent providers perform their own services.
          </p>
        </div>
      </div>
      <ul className="mt-3 space-y-2">
        {providers.map((provider, index) => {
          return (
            <li key={`${provider.companyName}-${provider.providerName}-${index}`} className="flex items-center gap-3 rounded-lg border border-white bg-white px-3 py-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                {(provider.companyName || provider.providerName).slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-900">{provider.companyName || 'Independent provider'}</p>
                <p className="truncate text-xs text-slate-500">Provider: {provider.providerName}</p>
              </div>
              <span className="ml-auto shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">Active</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function LuchaAccessGate({ onVerified }: { onVerified: () => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const requestCode = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/proof/access/request-code', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok && res.status !== 429) throw new Error('request failed');
      setCodeSent(true);
      setMessage('If that address is eligible, a six-digit code is on its way.');
    } catch {
      setMessage('We could not request a code. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/proof/access/verify-code', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null;
        setMessage(body?.error ?? 'That code is invalid or has expired.');
        return;
      }
      onVerified();
    } catch {
      setMessage('We could not verify the code. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="max-w-sm w-full bg-white rounded-2xl shadow-sm border p-7 space-y-5">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 text-blue-700">
            <UserCheck className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold text-gray-900">Private work proof</h1>
          <p className="mt-2 text-sm text-gray-500">Verify your Lucha Aruba email address to continue.</p>
        </div>
        <label className="block text-sm font-medium text-gray-700">
          Lucha Aruba email
          <input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" placeholder="name@luchaaruba.com" className="mt-1.5 w-full rounded-lg border border-gray-300 px-3 py-2.5 text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
        </label>
        {codeSent && (
          <label className="block text-sm font-medium text-gray-700">
            Six-digit code
            <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" className="mt-1.5 w-full rounded-lg border border-gray-300 px-3 py-2.5 tracking-[0.35em] text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </label>
        )}
        {message && <p className="text-sm text-gray-600" role="status">{message}</p>}
        <div className="flex flex-col gap-2">
          {codeSent && <button disabled={busy || code.length !== 6} onClick={verifyCode} className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Verifying…' : 'Verify and continue'}</button>}
          <button disabled={busy || !email} onClick={requestCode} className={codeSent ? 'w-full rounded-lg border border-blue-200 px-4 py-2.5 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50' : 'w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50'}>{busy ? 'Please wait…' : codeSent ? 'Send a new code' : 'Email me a code'}</button>
        </div>
        <p className="text-center text-xs leading-relaxed text-gray-400">Codes expire after 10 minutes and can only be used once. For access help, contact Hasi Aruba.</p>
      </div>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

function ProofPageContent() {
  const params = useParams<{ token: string }>();
  const { token: authToken, role } = useAuth();
  const [data, setData] = useState<ProofData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [needsAccess, setNeedsAccess] = useState(false);
  const [luchaSession, setLuchaSession] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const proofRequest = useMemo<RequestInit>(() => ({
    credentials: 'same-origin',
    headers: role === 'provider' && authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
  }), [authToken, role]);

  const loadProof = useCallback(() => {
    const token = params.token;
    if (!token || !/^[0-9a-f]{64}$/i.test(token)) { setError('Invalid link'); setLoading(false); return; }
    setLoading(true);
    setNeedsAccess(false);
    fetch(`/api/proof/${token}`, proofRequest)
      .then(async res => {
        if (res.status === 410) { setRevoked(true); return; }
        if (res.status === 401) {
          const body = await res.json().catch(() => null) as { code?: string } | null;
          if (body?.code === 'lucha_verification_required') { setNeedsAccess(true); return; }
        }
        if (!res.ok) { setError('Proof not found'); return; }
        const d = await res.json() as ProofData;
        // Normalize: older API responses may not have the photo arrays
        setData({
          ...d,
          providerCompanyName: d.providerCompanyName ?? d.providerName ?? null,
          beforePhotos: d.beforePhotos ?? [],
          afterPhotos: d.afterPhotos ?? [],
          videos: d.videos ?? [],
          activeProviders: d.activeProviders ?? [],
        });
      })
      .catch(() => setError('Failed to load proof'))
      .finally(() => setLoading(false));
  }, [params.token, proofRequest]);

  useEffect(() => { loadProof(); }, [loadProof]);

  useEffect(() => {
    fetch('/api/proof/access/session', { credentials: 'same-origin' })
      .then(res => res.ok ? res.json() : null)
      .then((result: { authenticated?: boolean } | null) => setLuchaSession(!!result?.authenticated))
      .catch(() => setLuchaSession(false));
  }, [data, needsAccess]);

  const signOutLucha = async () => {
    await fetch('/api/proof/access/sign-out', { method: 'POST', credentials: 'same-origin' });
    setLuchaSession(false);
    setData(null);
    loadProof();
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-blue-600 border-t-transparent" />
      </div>
    );
  }

  if (needsAccess) return <LuchaAccessGate onVerified={loadProof} />;

  if (revoked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-sm w-full bg-white rounded-xl shadow p-8 text-center">
          <ShieldOff className="mx-auto h-12 w-12 text-gray-400 mb-4" />
          <h1 className="text-xl font-semibold text-gray-900 mb-2">Proof unavailable</h1>
          <p className="text-sm text-gray-500">
            Access to this proof has been revoked by the property manager.
          </p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-sm w-full bg-white rounded-xl shadow p-8 text-center">
          <AlertCircle className="mx-auto h-12 w-12 text-gray-400 mb-4" />
          <h1 className="text-xl font-semibold text-gray-900 mb-2">Proof not found</h1>
          <p className="text-sm text-gray-500">
            This link is invalid or has expired. Contact the service provider if you need access.
          </p>
        </div>
      </div>
    );
  }

  const hasAfterContent = data.afterPhotos.length > 0 || data.videos.length > 0;

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      {lightbox && (
        <Lightbox state={lightbox} onClose={() => setLightbox(null)} requestInit={proofRequest} />
      )}

      <div className="max-w-lg mx-auto space-y-5">

        {/* Header */}
        <div className="flex items-center gap-2">
          <span className="font-bold text-lg text-blue-700 tracking-tight">HASI</span>
          <span className="text-gray-400 text-sm">· Completion Proof</span>
          {luchaSession && <button onClick={signOutLucha} className="ml-auto text-xs font-medium text-gray-500 hover:text-gray-800">Sign out</button>}
        </div>

        {/* Job metadata card */}
        <div className="bg-white rounded-xl shadow-sm border p-5 space-y-3">
          {/* Title */}
          <h1 className="text-lg font-bold text-gray-900 leading-snug">
            {data.title ?? 'Job Completion Record'}
          </h1>

          {/* Key details grid */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm">
              <Hash className="h-4 w-4 text-gray-400 shrink-0" />
              <span className="text-gray-700"><span className="font-medium">Job:</span> {data.assignmentNumber}</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Building2 className="h-4 w-4 text-gray-400 shrink-0" />
              <span className="text-gray-700"><span className="font-medium">Property:</span> {data.propertyName}</span>
            </div>
            {data.orgName && (
              <div className="flex items-center gap-2 text-sm">
                <Building2 className="h-4 w-4 text-gray-400 shrink-0" />
                <span className="text-gray-700"><span className="font-medium">Organization:</span> {data.orgName}</span>
              </div>
            )}
            {data.providerCompanyName && (
              <div className="flex items-center gap-2 text-sm">
                <UserCheck className="h-4 w-4 text-gray-400 shrink-0" />
                <span className="text-gray-700"><span className="font-medium">Service provider:</span> {data.providerCompanyName}</span>
              </div>
            )}
            {data.providerName && (
              <div className="flex items-center gap-2 text-sm">
                <UserCheck className="h-4 w-4 text-gray-400 shrink-0" />
                <span className="text-gray-700"><span className="font-medium">Completed by:</span> {data.providerName}</span>
              </div>
            )}
            {data.serviceDate && (
              <div className="flex items-center gap-2 text-sm">
                <CalendarDays className="h-4 w-4 text-gray-400 shrink-0" />
                <span className="text-gray-700"><span className="font-medium">Completed:</span> {data.serviceDate}</span>
              </div>
            )}
            {data.operationalSnapshot && (
              <div className="flex items-start gap-2 text-sm">
                <Home className="h-4 w-4 text-gray-400 shrink-0 mt-0.5" />
                <span className="text-gray-700">
                  <span className="font-medium">Operational context at service:</span>{' '}
                  {data.operationalSnapshot.statusLabel}
                  {data.operationalSnapshot.serviceWindow && (
                    <span className="block text-xs text-gray-500 mt-0.5">{data.operationalSnapshot.serviceWindow}</span>
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Job description */}
          {data.description && (
            <div className="border-t pt-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                <FileText className="h-3.5 w-3.5" /> Job description
              </div>
              <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{data.description}</p>
            </div>
          )}

          {/* Completion notes */}
          {data.completionDescription && (
            <div className="border-t pt-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">
                <UserCheck className="h-3.5 w-3.5" /> Provider completion notes
              </div>
              <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{data.completionDescription}</p>
            </div>
          )}

          {/* PDF download */}
          {data.pdfProxyUrl && (
            <div className="border-t pt-3">
              <button
                onClick={() => triggerDownload(data.pdfProxyUrl!, `proof-${data.assignmentNumber}.pdf`, proofRequest)}
                className="flex items-center gap-2 w-full justify-center rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors px-4 py-2.5 text-sm font-medium text-blue-700"
              >
                <Download className="h-4 w-4 shrink-0" />
                Download Proof of Work PDF
              </button>
            </div>
          )}
        </div>

        {/* Before photos */}
        {data.beforePhotos.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border p-4 space-y-3">
            <PhotoGrid
              title="Before"
              items={data.beforePhotos}
              onOpenLightbox={(items, i) => setLightbox({ items, index: i })}
              requestInit={proofRequest}
            />
          </div>
        )}

        {/* After: photos + videos */}
        {hasAfterContent && (
          <div className="bg-white rounded-xl shadow-sm border p-4 space-y-4">
            {data.afterPhotos.length > 0 && (
              <PhotoGrid
                title="After"
                items={data.afterPhotos}
                onOpenLightbox={(items, i) => setLightbox({ items, index: i })}
                requestInit={proofRequest}
              />
            )}

            {data.videos.length > 0 && (
              <section>
                <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-widest px-1 mb-2">
                  {data.afterPhotos.length > 0 ? 'Videos' : 'After — Videos'}
                </h2>
                <div className="space-y-3">
                  {data.videos.map((v, i) => (
                    <div key={i} className="rounded-xl overflow-hidden border border-gray-200">
                      <ProofVideo item={v} requestInit={proofRequest} />
                      <div className="px-3 py-2.5 flex items-center gap-2 bg-gray-50">
                        <PlayCircle className="h-4 w-4 text-blue-600 shrink-0" />
                        <span className="text-sm font-medium text-gray-800 flex-1">{v.label}</span>
                        <button
                          onClick={() => triggerDownload(v.proxyUrl, `${v.label}.mp4`, proofRequest)}
                          className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 transition-colors"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Empty state — nothing at all */}
        {data.beforePhotos.length === 0 && !hasAfterContent && (
          <div className="bg-white rounded-xl shadow-sm border p-8 text-center">
            <ImageIcon className="mx-auto h-10 w-10 text-gray-300 mb-3" />
            <p className="text-sm text-gray-500">No media is attached to this proof.</p>
          </div>
        )}

        {/* Footer — Hasi Aruba signature card */}
        <div className="mx-auto w-full max-w-sm">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            {/* Teal accent line */}
            <div className="h-[3px] bg-[#00B3C7]" />

            <div className="px-6 py-7">
              {/* Identity row */}
              <div className="flex items-center gap-3">
                <img
                  src="/icons/icon-192.svg"
                  alt="Hasi Aruba"
                  className="w-9 h-9 rounded-lg flex-shrink-0"
                />
                <div>
                  <p className="text-xs font-bold tracking-widest text-[#062647] uppercase leading-none">
                    Hasi Aruba
                  </p>
                  <p className="text-[10px] font-semibold tracking-widest text-[#00B3C7] uppercase mt-0.5">
                    Property Care · Aruba
                  </p>
                </div>
              </div>

              <div className="hidden sm:block">
                <p className="mt-5 text-base font-semibold text-gray-900 leading-snug">Property services, made easier.</p>
                <p className="mt-2 text-sm text-gray-500 leading-relaxed">
                  Hasi Aruba helps you find and coordinate local professionals. Independent providers perform their own services; Hasi does not perform, supervise, guarantee, or accept responsibility for that work.
                </p>
              </div>
              <p className="mt-5 text-sm text-gray-500 leading-relaxed sm:hidden">
                Property services, simplified. Find and coordinate local professionals through Hasi Aruba. Find • Connect • Coordinate
              </p>

              <div className="hidden sm:grid grid-cols-3 gap-2 mt-5 pt-5 border-t border-gray-100">
                {[
                  { icon: Wrench,  label: 'Maintenance', sub: 'Find professionals' },
                  { icon: HardHat, label: 'Repairs',     sub: 'Connect with providers' },
                  { icon: Home,    label: 'Property Services', sub: 'Coordinate requests' },
                ].map(({ icon: Icon, label, sub }) => (
                  <div key={label} className="flex flex-col items-center text-center gap-1">
                    <Icon className="h-4 w-4 text-[#00B3C7]" />
                    <span className="text-[11px] font-semibold text-gray-800 leading-tight">{label}</span>
                    <span className="text-[10px] text-gray-400 leading-tight">{sub}</span>
                  </div>
                ))}
              </div>

              {/* CTA */}
              <div className="mt-6 flex justify-center">
                <a
                  href="https://hasiaruba.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm font-medium text-[#084C74] hover:text-[#00B3C7] transition-colors"
                >
                  Discover Hasi Aruba →
                </a>
              </div>
            </div>
          </div>
        </div>

        <ActiveLuchaProviders providers={data.activeProviders} />

      </div>
    </div>
  );
}

// ─── Combined invoice proof page ───────────────────────────────────────────────

function InvoiceProofPageContent() {
  const params = useParams<{ token: string }>();
  const { token: authToken, role } = useAuth();
  const [data, setData] = useState<InvoiceProofData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [needsAccess, setNeedsAccess] = useState(false);
  const [luchaSession, setLuchaSession] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const proofRequest = useMemo<RequestInit>(() => ({
    credentials: 'same-origin',
    headers: role === 'provider' && authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
  }), [authToken, role]);

  const loadProof = useCallback(() => {
    const token = params.token;
    if (!token || !/^[0-9a-f]{64}$/i.test(token)) { setError('Invalid link'); setLoading(false); return; }
    setLoading(true);
    setNeedsAccess(false);
    setError(null);
    fetch(`/api/proof/invoice/${token}`, proofRequest)
      .then(async res => {
        if (res.status === 410) { setRevoked(true); return; }
        if (res.status === 401) {
          const body = await res.json().catch(() => null) as { code?: string } | null;
          if (body?.code === 'lucha_verification_required') { setNeedsAccess(true); return; }
        }
        if (!res.ok) {
          const body = await res.json().catch(() => null) as { code?: string; error?: string } | null;
          setError(body?.code === 'mixed_lucha_invoice_proof_unavailable'
            ? 'This combined proof is unavailable. Use the individual job proof links instead.'
            : 'Proof not found');
          return;
        }
        const result = await res.json() as InvoiceProofData;
        setData({
          ...result,
          jobs: (result.jobs ?? []).map(job => ({
            ...job,
            providerCompanyName: job.providerCompanyName ?? job.providerName ?? null,
            beforePhotos: job.beforePhotos ?? [],
            afterPhotos: job.afterPhotos ?? [],
            videos: job.videos ?? [],
          })),
          activeProviders: result.activeProviders ?? [],
        });
      })
      .catch(() => setError('Failed to load proof'))
      .finally(() => setLoading(false));
  }, [params.token, proofRequest]);

  useEffect(() => { loadProof(); }, [loadProof]);
  useEffect(() => {
    fetch('/api/proof/access/session', { credentials: 'same-origin' })
      .then(res => res.ok ? res.json() : null)
      .then((result: { authenticated?: boolean } | null) => setLuchaSession(!!result?.authenticated))
      .catch(() => setLuchaSession(false));
  }, [data, needsAccess]);

  const signOutLucha = async () => {
    await fetch('/api/proof/access/sign-out', { method: 'POST', credentials: 'same-origin' });
    setLuchaSession(false);
    setData(null);
    loadProof();
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><div className="animate-spin rounded-full h-10 w-10 border-2 border-blue-600 border-t-transparent" /></div>;
  }
  if (needsAccess) return <LuchaAccessGate onVerified={loadProof} />;
  if (revoked || error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-sm w-full bg-white rounded-xl shadow p-8 text-center">
          {revoked ? <ShieldOff className="mx-auto h-12 w-12 text-gray-400 mb-4" /> : <AlertCircle className="mx-auto h-12 w-12 text-gray-400 mb-4" />}
          <h1 className="text-xl font-semibold text-gray-900 mb-2">{revoked ? 'Proof unavailable' : 'Proof not found'}</h1>
          <p className="text-sm text-gray-500">{revoked ? 'Access to this proof has been revoked by the property manager.' : error ?? 'This link is invalid or has expired. Contact the service provider if you need access.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      {lightbox && <Lightbox state={lightbox} onClose={() => setLightbox(null)} requestInit={proofRequest} />}
      <div className="max-w-lg mx-auto space-y-5">
        <div className="flex items-center gap-2">
          <span className="font-bold text-lg text-blue-700 tracking-tight">HASI</span>
          <span className="text-gray-400 text-sm">· Complete Work Proof</span>
          {luchaSession && <button onClick={signOutLucha} className="ml-auto text-xs font-medium text-gray-500 hover:text-gray-800">Sign out</button>}
        </div>

        <div className="bg-white rounded-xl shadow-sm border p-5 space-y-3">
          <h1 className="text-lg font-bold text-gray-900">Invoice {data.invoiceNumber ?? 'work proof'}</h1>
          <div className="space-y-2 text-sm text-gray-700">
            {data.providerCompanyName && <div className="flex items-center gap-2"><UserCheck className="h-4 w-4 text-gray-400 shrink-0" /><span><span className="font-medium">Invoice provider:</span> {data.providerCompanyName}</span></div>}
            {data.clientOrgName && <div className="flex items-center gap-2"><Building2 className="h-4 w-4 text-gray-400 shrink-0" /><span><span className="font-medium">Organization:</span> {data.clientOrgName}</span></div>}
            {data.invoiceDate && <div className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-gray-400 shrink-0" /><span><span className="font-medium">Invoice date:</span> {data.invoiceDate}</span></div>}
          </div>
          {data.pdfProxyUrl && (
            <div className="border-t pt-3">
              <button onClick={() => triggerDownload(data.pdfProxyUrl!, `proof-${data.invoiceNumber ?? 'invoice'}.pdf`, proofRequest)} className="flex items-center gap-2 w-full justify-center rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors px-4 py-2.5 text-sm font-medium text-blue-700">
                <Download className="h-4 w-4 shrink-0" /> Download Complete Proof PDF
              </button>
            </div>
          )}
        </div>

        {data.jobs.map(job => {
          const hasAfterContent = job.afterPhotos.length > 0 || job.videos.length > 0;
          return (
            <section key={job.assignmentNumber} className="bg-white rounded-xl shadow-sm border p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-gray-900">{job.title ?? 'Job completion record'}</h2>
                  <p className="mt-1 text-sm text-gray-600">{job.assignmentNumber} · {job.propertyName}</p>
                  {job.serviceDate && <p className="mt-0.5 text-xs text-gray-500">Completed {job.serviceDate}</p>}
                  {job.operationalSnapshot && (
                    <p className="mt-0.5 text-xs text-purple-700">
                      Service-time context: {job.operationalSnapshot.statusLabel}
                    </p>
                  )}
                   {job.providerCompanyName && <p className="mt-1.5 text-xs font-medium text-slate-700">Service provider: {job.providerCompanyName}</p>}
                   {job.providerName && <p className="mt-0.5 text-xs text-slate-500">Completed by: {job.providerName}</p>}
                </div>
                {job.proofUrl && <a href={job.proofUrl} className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-blue-700" target="_blank" rel="noreferrer">Open job <ArrowRight className="h-3.5 w-3.5" /></a>}
              </div>
              {job.completionDescription && <p className="border-t pt-3 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{job.completionDescription}</p>}
              {job.beforePhotos.length > 0 && <PhotoGrid title="Before" items={job.beforePhotos} onOpenLightbox={(items, index) => setLightbox({ items, index })} requestInit={proofRequest} />}
              {hasAfterContent && (
                <div className="space-y-3">
                  {job.afterPhotos.length > 0 && <PhotoGrid title="Completion" items={job.afterPhotos} onOpenLightbox={(items, index) => setLightbox({ items, index })} requestInit={proofRequest} />}
                  {job.videos.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-widest px-1">Videos</h3>
                      {job.videos.map(video => <div key={video.proxyUrl} className="overflow-hidden rounded-lg border"><ProofVideo item={video} requestInit={proofRequest} /><button onClick={() => triggerDownload(video.proxyUrl, `${video.label}.mp4`, proofRequest)} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-blue-700 hover:bg-blue-50"><PlayCircle className="h-4 w-4" /> Download {video.label}</button></div>)}
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
        <ActiveLuchaProviders providers={data.activeProviders} />
      </div>
    </div>
  );
}

function ProofNoIndexHead({ invoice = false }: { invoice?: boolean }) {
  return (
    <PageHead
      title={invoice ? 'Private Invoice Work Proof | Hasi Aruba' : 'Private Work Proof | Hasi Aruba'}
      description="Private work completion information available only through its secure Hasi Aruba proof link."
      noIndex
    />
  );
}

export default function ProofPage() {
  return (
    <>
      <ProofNoIndexHead />
      <ProofPageContent />
    </>
  );
}

export function InvoiceProofPage() {
  return (
    <>
      <ProofNoIndexHead invoice />
      <InvoiceProofPageContent />
    </>
  );
}
