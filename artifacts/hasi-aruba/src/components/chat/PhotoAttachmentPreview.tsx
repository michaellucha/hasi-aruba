import { useState, useEffect, useRef } from 'react';
import { Loader2, ImageIcon, X } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';

interface PhotoAttachmentPreviewProps {
  /**
   * Storage key (e.g. /objects/<uuid>) — resolved via the authenticated
   * /api/storage/chat-objects/ endpoint.
   */
  storageKey?: string;
  /** Local blob URL — used during upload preview before storageKey is set */
  localUrl?: string;
  /** Guest-token for customer auth on the chat-objects endpoint */
  guestToken?: string;
  /** Provider/admin auth headers (Authorization: Bearer ...) */
  authHeaders?: Record<string, string>;
  uploading?: boolean;
  progress?: number;
  onRemove?: () => void;
  className?: string;
  /** When true, opens a fullscreen modal on tap */
  expandable?: boolean;
  /** MIME type — required to detect video for local blob URLs that have no extension */
  mimeType?: string;
}

/** Fetches a chat attachment image with JWT or guest-token auth. */
function useChatImageBlob(
  storageKey: string | undefined,
  guestToken: string | undefined,
  authHeaders: Record<string, string> | undefined,
  jwtToken: string | null,
): { blobUrl: string | null; error: boolean } {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const prevBlobRef = useRef<string | null>(null);

  const authBearerToken = authHeaders?.Authorization ?? (jwtToken ? `Bearer ${jwtToken}` : null);

  useEffect(() => {
    if (!storageKey) return;

    // Strip the /objects/ prefix to build the API path
    const pathPart = storageKey.replace(/^\/objects\//, '');
    if (!pathPart) return;

    const url = `/api/storage/chat-objects/${pathPart}`;
    const headers: Record<string, string> = {};

    if (authBearerToken) {
      headers['Authorization'] = authBearerToken;
    } else if (guestToken) {
      headers['x-guest-token'] = guestToken;
    } else {
      // No auth available — skip
      return;
    }

    let cancelled = false;
    setError(false);

    fetch(url, { headers })
      .then((r) => {
        if (!r.ok) throw new Error('Failed');
        return r.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
        if (prevBlobRef.current) URL.revokeObjectURL(prevBlobRef.current);
        prevBlobRef.current = objectUrl;
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [storageKey, authBearerToken, guestToken]);

  useEffect(() => {
    return () => {
      if (prevBlobRef.current) URL.revokeObjectURL(prevBlobRef.current);
    };
  }, []);

  return { blobUrl, error };
}

const _CHAT_VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v', 'qt']);

function isVideoAttachment(storageKey: string | undefined, localUrl: string | undefined, mimeType: string | undefined): boolean {
  if (mimeType?.startsWith('video/')) return true;
  const src = storageKey ?? localUrl ?? '';
  const ext = src.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  return _CHAT_VIDEO_EXTS.has(ext);
}

export function PhotoAttachmentPreview({
  storageKey,
  localUrl,
  guestToken,
  authHeaders,
  uploading = false,
  progress,
  onRemove,
  className = '',
  expandable = true,
  mimeType,
}: PhotoAttachmentPreviewProps) {
  const { token: jwtToken } = useAuth();
  const [open, setOpen] = useState(false);

  const { blobUrl, error } = useChatImageBlob(
    // Only fetch via authenticated endpoint when there's no local preview blob
    localUrl ? undefined : storageKey,
    guestToken,
    authHeaders,
    jwtToken,
  );

  // The visible source: prefer local blob for upload preview, then fetched blob
  const displaySrc = localUrl ?? blobUrl;
  const isVideo = isVideoAttachment(storageKey, localUrl, mimeType);

  return (
    <>
      <div
        className={`relative rounded-xl overflow-hidden bg-muted ${className}`}
        style={{ maxWidth: 220, maxHeight: 220 }}
      >
        {uploading ? (
          <div className="flex flex-col items-center justify-center w-full h-32 gap-2">
            <Loader2 className="h-5 w-5 text-secondary animate-spin" />
            {progress != null && (
              <div className="w-20 h-1 rounded-full bg-muted-foreground/20">
                <div
                  className="h-1 rounded-full bg-secondary transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}
          </div>
        ) : displaySrc ? (
          isVideo ? (
            <video
              src={displaySrc}
              controls
              playsInline
              className="block w-full h-auto"
              style={{ maxWidth: 220, maxHeight: 220 }}
            />
          ) : (
            <button
              type="button"
              onClick={() => expandable && setOpen(true)}
              className={expandable ? 'cursor-zoom-in' : 'cursor-default'}
              style={{ maxWidth: 220, maxHeight: 220, display: 'block' }}
            >
              <img
                src={displaySrc}
                alt="Photo attachment"
                className="block w-full h-auto object-cover"
              />
            </button>
          )
        ) : error ? (
          <div className="flex items-center justify-center w-full h-32 gap-1 text-muted-foreground/40">
            <ImageIcon className="h-5 w-5" />
          </div>
        ) : (
          <div className="flex items-center justify-center w-full h-32">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground/40" />
          </div>
        )}

        {onRemove && (
          <button
            onClick={onRemove}
            className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors"
            type="button"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Fullscreen modal — images only; videos are inline */}
      {open && displaySrc && !isVideo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setOpen(false)}
        >
          <button
            className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/30"
            onClick={() => setOpen(false)}
          >
            <X className="h-5 w-5" />
          </button>
          <div onClick={(e) => e.stopPropagation()}>
            <img
              src={displaySrc}
              alt="Photo attachment"
              className="max-w-full max-h-full object-contain rounded-lg"
            />
          </div>
        </div>
      )}
    </>
  );
}
