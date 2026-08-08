import { useState, useEffect, useRef, useCallback } from 'react';
import { Play, Pause, Loader2, AlertCircle } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';

// ── Waveform helpers ───────────────────────────────────────────────────────────

const BAR_COUNT = 35;

/** Deterministic waveform bar heights from the attachment ID seed */
function generateWaveformHeights(seed: string): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  return Array.from({ length: BAR_COUNT }, (_, i) => {
    const v = Math.abs(((h * (i + 1) * 2246822519) ^ (h >>> 13)) | 0);
    return 20 + (v % 80); // 20–100%
  });
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ── Auth-aware audio blob hook ─────────────────────────────────────────────────

function useAudioBlob(
  storageKey: string,
  guestToken: string | undefined,
  authHeaders: Record<string, string> | undefined,
  jwtToken: string | null,
) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const prevUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const authBearer = authHeaders?.Authorization ?? (jwtToken ? `Bearer ${jwtToken}` : null);
    const pathPart = storageKey.replace(/^\/objects\//, '');
    if (!pathPart) { setLoading(false); return; }

    const headers: Record<string, string> = {};
    if (authBearer) headers['Authorization'] = authBearer;
    else if (guestToken) headers['x-guest-token'] = guestToken;
    else { setLoading(false); return; }

    let cancelled = false;
    setLoading(true);
    setError(false);

    fetch(`/api/storage/chat-objects/${pathPart}`, { headers })
      .then((r) => { if (!r.ok) throw new Error(); return r.blob(); })
      .then((blob) => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        setBlobUrl(url);
        if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = url;
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError(true); setLoading(false); } });

    return () => { cancelled = true; };
  }, [storageKey, jwtToken, guestToken, authHeaders?.Authorization]);

  useEffect(() => () => { if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current); }, []);

  return { blobUrl, loading, error };
}

// ── Component ──────────────────────────────────────────────────────────────────

interface VoiceMessageBubbleProps {
  storageKey: string;
  attachmentId: string;
  /** Pre-stored duration — used before audio metadata loads */
  durationSeconds?: number | null;
  isSelf: boolean;
  guestToken?: string;
  authHeaders?: Record<string, string>;
}

export function VoiceMessageBubble({
  storageKey,
  attachmentId,
  durationSeconds,
  isSelf,
  guestToken,
  authHeaders,
}: VoiceMessageBubbleProps) {
  const { token: jwtToken } = useAuth();
  const { blobUrl, loading, error } = useAudioBlob(storageKey, guestToken, authHeaders, jwtToken);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState<number>(durationSeconds ?? 0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bars = generateWaveformHeights(attachmentId);

  // Create audio element once the blob is ready
  useEffect(() => {
    if (!blobUrl) return;
    const audio = new Audio(blobUrl);
    audioRef.current = audio;

    const onTime = () => setCurrentTime(audio.currentTime);
    const onDuration = () => { if (isFinite(audio.duration)) setAudioDuration(audio.duration); };
    const onEnded = () => { setIsPlaying(false); setCurrentTime(0); audio.currentTime = 0; };
    const onError = () => setIsPlaying(false);

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('durationchange', onDuration);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    // Attempt to load metadata immediately
    audio.load();

    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('durationchange', onDuration);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.pause();
      audio.src = '';
      audioRef.current = null;
    };
  }, [blobUrl]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      audio.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  }, [isPlaying]);

  const progress = audioDuration > 0 ? Math.min(1, currentTime / audioDuration) : 0;

  // Colors depend on self (teal bg) vs incoming (white bg)
  const playedColor = isSelf ? 'rgba(255,255,255,0.95)' : '#0d9488';
  const unplayedColor = isSelf ? 'rgba(255,255,255,0.30)' : '#d1d5db';
  const btnClass = isSelf
    ? 'bg-white/20 hover:bg-white/30 text-white'
    : 'bg-teal-600/10 hover:bg-teal-600/20 text-teal-600';
  const timeClass = isSelf ? 'text-white/70' : 'text-gray-400';

  return (
    <div className="flex items-center gap-2.5 py-0.5" style={{ minWidth: 200, maxWidth: 240 }}>
      {/* Play / Pause */}
      <button
        type="button"
        onClick={togglePlay}
        disabled={loading || error || !blobUrl}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-50 ${btnClass}`}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : error ? (
          <AlertCircle className="h-4 w-4" />
        ) : isPlaying ? (
          <Pause className="h-4 w-4" />
        ) : (
          <Play className="h-4 w-4" style={{ marginLeft: 1 }} />
        )}
      </button>

      {/* Waveform bars */}
      <div className="flex-1 flex items-center gap-[2px]" style={{ height: 28 }}>
        {bars.map((height, i) => {
          const played = progress > 0 && i / BAR_COUNT <= progress;
          return (
            <div
              key={i}
              className="flex-1 rounded-full"
              style={{
                height: `${height}%`,
                minWidth: 2,
                maxWidth: 5,
                backgroundColor: played ? playedColor : unplayedColor,
                transition: 'background-color 0.15s',
              }}
            />
          );
        })}
      </div>

      {/* Time: shows current position while playing, total duration at rest */}
      <span className={`shrink-0 text-[10px] font-mono tabular-nums ${timeClass}`}>
        {formatDuration(isPlaying ? currentTime : audioDuration)}
      </span>
    </div>
  );
}
