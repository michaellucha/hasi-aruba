import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthImage } from './auth-image';
import { useAuth } from '@/contexts/auth-context';

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'm4v', 'qt']);

/** Returns true when the URL's file extension is a known video format. */
export function isVideoPath(src: string): boolean {
  const ext = src.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXTENSIONS.has(ext);
}

interface MediaItemProps {
  /**
   * Object path WITHOUT the leading `/objects/` prefix (same convention as
   * AuthImage), or a local `blob:` URL for newly-selected files.
   */
  src: string;
  alt?: string;
  className?: string;
  /**
   * Explicit MIME type. When provided, takes precedence over extension
   * detection. Useful for blob URLs that have no file extension.
   */
  mimeType?: string;
  fallback?: React.ReactNode;
}

/**
 * Renders an authenticated image or video depending on the file type.
 * Detects video by URL extension or the `mimeType` prop; falls back to
 * AuthImage for everything else.
 */
export function MediaItem({ src, alt = '', className = '', mimeType, fallback }: MediaItemProps) {
  const isVideo = mimeType?.startsWith('video/') || isVideoPath(src);

  if (!isVideo) {
    return <AuthImage src={src} alt={alt} className={className} fallback={fallback} />;
  }

  return <AuthVideo src={src} className={className} fallback={fallback} />;
}

/** Internal component: fetches a protected video object and renders <video controls>. */
function AuthVideo({
  src,
  className,
  fallback,
}: {
  src: string;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const { token } = useAuth();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const prevUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!src) return;

    // Blob and external URLs are usable directly — no auth fetch needed.
    if (src.startsWith('blob:') || src.startsWith('http://') || src.startsWith('https://')) {
      setBlobUrl(src);
      return;
    }

    if (!token) return;

    let cancelled = false;
    setError(false);

    fetch(`/api/storage/objects/${src}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => { if (!r.ok) throw new Error('fetch failed'); return r.blob(); })
      .then(blob => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        setBlobUrl(url);
        if (prevUrl.current) URL.revokeObjectURL(prevUrl.current);
        prevUrl.current = url;
      })
      .catch(() => { if (!cancelled) setError(true); });

    return () => { cancelled = true; };
  }, [src, token]);

  // Revoke blob URL on unmount
  useEffect(() => {
    return () => {
      if (prevUrl.current) URL.revokeObjectURL(prevUrl.current);
    };
  }, []);

  if (error) return <>{fallback ?? null}</>;
  if (!blobUrl) {
    return (
      <div className={`bg-muted flex items-center justify-center ${className}`}>
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <video
      src={blobUrl}
      controls
      playsInline
      className={className}
    />
  );
}
