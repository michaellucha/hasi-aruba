import { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/contexts/auth-context';

interface AuthImageProps {
  src: string;
  alt?: string;
  className?: string;
  fallback?: React.ReactNode;
  /** Override the API path used to serve the image. Defaults to /api/storage/objects/ */
  endpoint?: string;
}

/**
 * Displays an image that requires authentication to access.
 * Fetches the image with the auth token and renders it as a blob URL.
 */
export function AuthImage({ src, alt = '', className, fallback, endpoint = '/api/storage/objects/' }: AuthImageProps) {
  const { token } = useAuth();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const prevBlobUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!src || !token) return;
    let cancelled = false;
    setError(false);

    fetch(`${endpoint}${src}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => {
        if (!r.ok) throw new Error('Failed');
        return r.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        setBlobUrl(url);
        if (prevBlobUrl.current) URL.revokeObjectURL(prevBlobUrl.current);
        prevBlobUrl.current = url;
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => { cancelled = true; };
  }, [src, token]);

  useEffect(() => {
    return () => {
      if (prevBlobUrl.current) URL.revokeObjectURL(prevBlobUrl.current);
    };
  }, []);

  if (error || !blobUrl) return <>{fallback ?? null}</>;
  return <img src={blobUrl} alt={alt} className={className} />;
}
