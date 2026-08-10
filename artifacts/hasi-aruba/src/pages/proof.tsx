/**
 * Public video proof page — /proof/:token
 * No login required. Accessible to anyone with the unguessable link or QR code.
 * Shows job context + signed video links. Handles revoked / not-found states.
 */
import { useParams } from 'wouter';
import { useEffect, useState } from 'react';
import { PlayCircle, AlertCircle, ShieldOff, CalendarDays, Building2, Hash } from 'lucide-react';

interface ProofData {
  assignmentNumber: string;
  propertyName: string;
  serviceDate: string | null;
  orgName: string | null;
  videos: { label: string; proxyUrl: string }[];
}

export default function ProofPage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<ProofData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = params.token;
    if (!token) { setError('Invalid link'); setLoading(false); return; }
    fetch(`/api/proof/${token}`)
      .then(async (res) => {
        if (res.status === 410) { setRevoked(true); return; }
        if (!res.ok) { setError('Proof not found'); return; }
        const d = await res.json();
        setData(d);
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
            Access to this video proof has been revoked by the property manager.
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

  return (
    <div className="min-h-screen bg-gray-50 py-10 px-4">
      <div className="max-w-lg mx-auto space-y-6">

        {/* HASI branding header */}
        <div className="flex items-center gap-2 mb-2">
          <span className="font-bold text-lg text-blue-700 tracking-tight">HASI</span>
          <span className="text-gray-400 text-sm">· Video Proof</span>
        </div>

        {/* Job metadata card */}
        <div className="bg-white rounded-xl shadow-sm border p-5 space-y-3">
          <h1 className="text-base font-semibold text-gray-900">Completion Video Proof</h1>
          <div className="grid grid-cols-1 gap-2">
            <div className="flex items-start gap-2 text-sm">
              <Hash className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
              <span className="text-gray-700">
                <span className="font-medium">Job:</span> {data.assignmentNumber}
              </span>
            </div>
            <div className="flex items-start gap-2 text-sm">
              <Building2 className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
              <span className="text-gray-700">
                <span className="font-medium">Property:</span> {data.propertyName}
              </span>
            </div>
            {data.orgName && (
              <div className="flex items-start gap-2 text-sm">
                <Building2 className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
                <span className="text-gray-700">
                  <span className="font-medium">Organization:</span> {data.orgName}
                </span>
              </div>
            )}
            {data.serviceDate && (
              <div className="flex items-start gap-2 text-sm">
                <CalendarDays className="h-4 w-4 text-gray-400 mt-0.5 shrink-0" />
                <span className="text-gray-700">
                  <span className="font-medium">Completed:</span> {data.serviceDate}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Videos */}
        {data.videos.length === 0 ? (
          <div className="bg-white rounded-xl shadow-sm border p-6 text-center">
            <PlayCircle className="mx-auto h-10 w-10 text-gray-300 mb-3" />
            <p className="text-sm text-gray-500">No videos are attached to this proof.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide px-1">
              {data.videos.length} {data.videos.length === 1 ? 'video' : 'videos'}
            </p>
            {data.videos.map((v, i) => (
              <div key={i} className="bg-white rounded-xl shadow-sm border overflow-hidden">
                {/* Inline video player — proxy URL checks revocation on every access */}
                <video
                  className="w-full aspect-video bg-black"
                  controls
                  preload="metadata"
                  src={v.proxyUrl}
                >
                  Your browser does not support the video element.
                </video>
                <div className="px-4 py-3 flex items-center gap-2">
                  <PlayCircle className="h-4 w-4 text-blue-600 shrink-0" />
                  <span className="text-sm font-medium text-gray-800">{v.label}</span>
                  <a
                    href={v.proxyUrl}
                    className="ml-auto text-xs text-blue-600 underline"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Footer */}
        <p className="text-center text-xs text-gray-400 pb-4">
          Provided by HASI Aruba · hasiaruba.com
        </p>
      </div>
    </div>
  );
}
