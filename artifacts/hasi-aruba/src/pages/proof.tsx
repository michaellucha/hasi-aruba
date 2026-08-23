/**
 * Public completion proof page — /proof/:token
 * No login required. Accessible to anyone with the unguessable link or QR code.
 * Shows before photos, after photos, and completion videos.
 * Handles revoked / not-found states gracefully.
 */
import { useParams } from 'wouter';
import { useEffect, useState, useCallback } from 'react';
import {
  PlayCircle, AlertCircle, ShieldOff, CalendarDays, Building2, Hash,
  Download, X, ImageIcon, ChevronLeft, ChevronRight, UserCheck, FileText,
  Wrench, HardHat, Home, ArrowRight,
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ProofMedia {
  label: string;
  proxyUrl: string;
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
  pdfProxyUrl: string | null;
  beforePhotos: ProofMedia[];
  afterPhotos: ProofMedia[];
  videos: ProofMedia[];
}

interface InvoiceProofJob {
  assignmentNumber: string;
  propertyName: string;
  title: string | null;
  completionDescription: string | null;
  serviceDate: string | null;
  proofUrl: string | null;
  beforePhotos: ProofMedia[];
  afterPhotos: ProofMedia[];
  videos: ProofMedia[];
}

interface InvoiceProofData {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  providerName: string | null;
  clientOrgName: string | null;
  pdfProxyUrl: string | null;
  jobs: InvoiceProofJob[];
}

interface LightboxState {
  items: ProofMedia[];
  index: number;
}

// ─── Download helper ──────────────────────────────────────────────────────────
// Fetches through the proxy (so revocation is enforced), then saves as a file.

async function triggerDownload(proxyUrl: string, filename: string) {
  // Opening the PDF window before the async authorization fetch preserves the
  // user gesture that Android/Brave requires for a download or PDF viewer.
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const mobileWindow = isMobile ? window.open('about:blank', '_blank') : null;
  try {
    const res = await fetch(proxyUrl);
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
    window.open(proxyUrl, '_blank', 'noopener,noreferrer');
  }
}

// ─── Lightbox ─────────────────────────────────────────────────────────────────

function Lightbox({ state, onClose }: { state: LightboxState; onClose: () => void }) {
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
      <img
        src={item.proxyUrl}
        alt={item.label}
        className="max-h-[85vh] max-w-[92vw] object-contain rounded-lg shadow-2xl"
        onClick={e => e.stopPropagation()}
      />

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
        onClick={e => { e.stopPropagation(); triggerDownload(item.proxyUrl, `${item.label}.jpg`); }}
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
}: {
  title: string;
  items: ProofMedia[];
  onOpenLightbox: (items: ProofMedia[], index: number) => void;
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
            <img
              src={item.proxyUrl}
              alt={item.label}
              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
              loading="lazy"
            />
            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
            {/* Download button on hover */}
            <button
              className="absolute bottom-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity bg-black/50 text-white rounded-full p-1.5"
              onClick={e => {
                e.stopPropagation();
                triggerDownload(item.proxyUrl, `${item.label}.jpg`);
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

// ─── Main component ───────────────────────────────────────────────────────────

export default function ProofPage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<ProofData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  useEffect(() => {
    const token = params.token;
    if (!token) { setError('Invalid link'); setLoading(false); return; }
    fetch(`/api/proof/${token}`)
      .then(async res => {
        if (res.status === 410) { setRevoked(true); return; }
        if (!res.ok) { setError('Proof not found'); return; }
        const d = await res.json() as ProofData;
        // Normalize: older API responses may not have the photo arrays
        setData({
          ...d,
          beforePhotos: d.beforePhotos ?? [],
          afterPhotos: d.afterPhotos ?? [],
          videos: d.videos ?? [],
        });
      })
      .catch(() => setError('Failed to load proof'))
      .finally(() => setLoading(false));
  }, [params.token]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-blue-600 border-t-transparent" />
      </div>
    );
  }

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
        <Lightbox state={lightbox} onClose={() => setLightbox(null)} />
      )}

      <div className="max-w-lg mx-auto space-y-5">

        {/* Header */}
        <div className="flex items-center gap-2">
          <span className="font-bold text-lg text-blue-700 tracking-tight">HASI</span>
          <span className="text-gray-400 text-sm">· Completion Proof</span>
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
            {data.providerName && (
              <div className="flex items-center gap-2 text-sm">
                <UserCheck className="h-4 w-4 text-gray-400 shrink-0" />
                <span className="text-gray-700"><span className="font-medium">Provider:</span> {data.providerName}</span>
              </div>
            )}
            {data.serviceDate && (
              <div className="flex items-center gap-2 text-sm">
                <CalendarDays className="h-4 w-4 text-gray-400 shrink-0" />
                <span className="text-gray-700"><span className="font-medium">Completed:</span> {data.serviceDate}</span>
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
                onClick={() => triggerDownload(data.pdfProxyUrl!, `proof-${data.assignmentNumber}.pdf`)}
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
                      <video
                        className="w-full aspect-video bg-black"
                        controls
                        preload="metadata"
                        src={v.proxyUrl}
                      >
                        Your browser does not support video playback.
                      </video>
                      <div className="px-3 py-2.5 flex items-center gap-2 bg-gray-50">
                        <PlayCircle className="h-4 w-4 text-blue-600 shrink-0" />
                        <span className="text-sm font-medium text-gray-800 flex-1">{v.label}</span>
                        <button
                          onClick={() => triggerDownload(v.proxyUrl, `${v.label}.mp4`)}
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

              {/* Headline */}
              <p className="mt-5 text-base font-semibold text-gray-900 leading-snug">
                Property care you can count on.
              </p>

              {/* Body */}
              <p className="mt-2 text-sm text-gray-500 leading-relaxed">
                Hasi Aruba coordinates trusted local professionals, oversees maintenance and
                repairs, and makes sure every service request is handled properly from start
                to finish.
              </p>

              {/* Service indicators */}
              <div className="grid grid-cols-3 gap-2 mt-5 pt-5 border-t border-gray-100">
                {[
                  { icon: Wrench,  label: 'Maintenance', sub: 'Coordinated' },
                  { icon: HardHat, label: 'Repairs',     sub: 'Overseen'    },
                  { icon: Home,    label: 'Property Care', sub: 'Handled'   },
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
                  Discover Hasi Aruba
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}

// ─── Combined invoice proof page ───────────────────────────────────────────────

export function InvoiceProofPage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<InvoiceProofData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  useEffect(() => {
    const token = params.token;
    if (!token) { setError('Invalid link'); setLoading(false); return; }
    fetch(`/api/proof/invoice/${token}`)
      .then(async res => {
        if (res.status === 410) { setRevoked(true); return; }
        if (!res.ok) { setError('Proof not found'); return; }
        const result = await res.json() as InvoiceProofData;
        setData({
          ...result,
          jobs: (result.jobs ?? []).map(job => ({
            ...job,
            beforePhotos: job.beforePhotos ?? [],
            afterPhotos: job.afterPhotos ?? [],
            videos: job.videos ?? [],
          })),
        });
      })
      .catch(() => setError('Failed to load proof'))
      .finally(() => setLoading(false));
  }, [params.token]);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><div className="animate-spin rounded-full h-10 w-10 border-2 border-blue-600 border-t-transparent" /></div>;
  }
  if (revoked || error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="max-w-sm w-full bg-white rounded-xl shadow p-8 text-center">
          {revoked ? <ShieldOff className="mx-auto h-12 w-12 text-gray-400 mb-4" /> : <AlertCircle className="mx-auto h-12 w-12 text-gray-400 mb-4" />}
          <h1 className="text-xl font-semibold text-gray-900 mb-2">{revoked ? 'Proof unavailable' : 'Proof not found'}</h1>
          <p className="text-sm text-gray-500">{revoked ? 'Access to this proof has been revoked by the property manager.' : 'This link is invalid or has expired. Contact the service provider if you need access.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      {lightbox && <Lightbox state={lightbox} onClose={() => setLightbox(null)} />}
      <div className="max-w-lg mx-auto space-y-5">
        <div className="flex items-center gap-2">
          <span className="font-bold text-lg text-blue-700 tracking-tight">HASI</span>
          <span className="text-gray-400 text-sm">· Complete Work Proof</span>
        </div>

        <div className="bg-white rounded-xl shadow-sm border p-5 space-y-3">
          <h1 className="text-lg font-bold text-gray-900">Invoice {data.invoiceNumber ?? 'work proof'}</h1>
          <div className="space-y-2 text-sm text-gray-700">
            {data.providerName && <div className="flex items-center gap-2"><UserCheck className="h-4 w-4 text-gray-400 shrink-0" /><span><span className="font-medium">Provider:</span> {data.providerName}</span></div>}
            {data.clientOrgName && <div className="flex items-center gap-2"><Building2 className="h-4 w-4 text-gray-400 shrink-0" /><span><span className="font-medium">Organization:</span> {data.clientOrgName}</span></div>}
            {data.invoiceDate && <div className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-gray-400 shrink-0" /><span><span className="font-medium">Invoice date:</span> {data.invoiceDate}</span></div>}
          </div>
          {data.pdfProxyUrl && (
            <div className="border-t pt-3">
              <button onClick={() => triggerDownload(data.pdfProxyUrl!, `proof-${data.invoiceNumber ?? 'invoice'}.pdf`)} className="flex items-center gap-2 w-full justify-center rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors px-4 py-2.5 text-sm font-medium text-blue-700">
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
                </div>
                {job.proofUrl && <a href={job.proofUrl} className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-blue-700" target="_blank" rel="noreferrer">Open job <ArrowRight className="h-3.5 w-3.5" /></a>}
              </div>
              {job.completionDescription && <p className="border-t pt-3 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{job.completionDescription}</p>}
              {job.beforePhotos.length > 0 && <PhotoGrid title="Before" items={job.beforePhotos} onOpenLightbox={(items, index) => setLightbox({ items, index })} />}
              {hasAfterContent && (
                <div className="space-y-3">
                  {job.afterPhotos.length > 0 && <PhotoGrid title="Completion" items={job.afterPhotos} onOpenLightbox={(items, index) => setLightbox({ items, index })} />}
                  {job.videos.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-widest px-1">Videos</h3>
                      {job.videos.map(video => <a key={video.proxyUrl} href={video.proxyUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm text-blue-700 hover:bg-blue-50"><PlayCircle className="h-4 w-4" /> {video.label}</a>)}
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
