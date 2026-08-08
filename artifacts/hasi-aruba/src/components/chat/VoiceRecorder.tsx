/**
 * WhatsApp-style voice recorder overlay.
 *
 * Gesture model (holding mode):
 *   - Slide LEFT  → swipe-to-cancel (cancels on release if past threshold)
 *   - Slide UP    → locks recording (hands-free; releases pointer hold)
 *   - Release     → send (if not in cancel zone)
 *
 * Locked mode:
 *   - Trash button → cancel
 *   - Send button  → send
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Mic, X, Send, Lock, Trash2 } from 'lucide-react';

// ── MediaRecorder MIME type detection ─────────────────────────────────────────

function getSupportedMimeType(): string {
  const types = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const t of types) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

function formatTime(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface VoiceRecorderProps {
  /** Called when the user finalises the recording */
  onSend: (blob: Blob, mimeType: string, durationSeconds: number) => void;
  /** Called when the user cancels */
  onCancel: () => void;
  /** Pointer ID of the touch that started recording (for capture) */
  startPointerId: number;
  /** X coordinate of the initial touch (for swipe detection) */
  startX: number;
  /** Y coordinate of the initial touch (for swipe detection) */
  startY: number;
  /**
   * When true, start in locked mode immediately — shows Send / Cancel buttons
   * without requiring a hold-and-release gesture. Set for touch devices where
   * pointer capture transfer is unreliable.
   */
  autoLock?: boolean;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function VoiceRecorder({ onSend, onCancel, startPointerId, startX, startY, autoLock = false }: VoiceRecorderProps) {
  const [duration, setDuration] = useState(0);
  const [isLocked, setIsLocked] = useState(autoLock);
  /** 0–1: how far the cancel swipe has progressed */
  const [cancelProgress, setCancelProgress] = useState(0);
  /** waveform bar heights (animated) */
  const [bars, setBars] = useState<number[]>(() => Array.from({ length: 32 }, () => 20 + Math.random() * 80));

  const containerRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeTypeRef = useRef('');
  const durationRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const waveRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const doneRef = useRef(false); // prevent double send/cancel

  // ── Start recording on mount ───────────────────────────────────────────────
  useEffect(() => {
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;

        const mimeType = getSupportedMimeType();
        mimeTypeRef.current = mimeType;

        const mr = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        mediaRecorderRef.current = mr;
        chunksRef.current = [];

        mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
        mr.start(100);

        timerRef.current = setInterval(() => {
          durationRef.current += 1;
          setDuration(durationRef.current);
        }, 1000);

        waveRef.current = setInterval(() => {
          setBars(Array.from({ length: 32 }, () => 10 + Math.random() * 90));
        }, 120);
      } catch {
        // Mic permission denied or unavailable
        onCancel();
      }
    }

    start();

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (waveRef.current) clearInterval(waveRef.current);
      stopStream();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  // ── Capture the pointer that started the recording ─────────────────────────
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try { el.setPointerCapture(startPointerId); } catch { /* pointer may have ended */ }
  }, [startPointerId]);

  // ── Send helper ────────────────────────────────────────────────────────────
  const doSend = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (timerRef.current) clearInterval(timerRef.current);
    if (waveRef.current) clearInterval(waveRef.current);

    const mr = mediaRecorderRef.current;
    const dur = durationRef.current;
    const mime = mimeTypeRef.current || 'audio/webm';

    if (!mr || mr.state === 'inactive') { stopStream(); return; }

    mr.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime });
      stopStream();
      onSend(blob, mime, dur);
    };
    mr.stop();
  }, [onSend]);

  // ── Cancel helper ──────────────────────────────────────────────────────────
  const doCancel = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (timerRef.current) clearInterval(timerRef.current);
    if (waveRef.current) clearInterval(waveRef.current);
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') mr.stop();
    stopStream();
    onCancel();
  }, [onCancel]);

  // ── Gesture handlers ───────────────────────────────────────────────────────
  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (isLocked) return;
      const dx = e.clientX - startX;
      const dy = startY - e.clientY;

      if (dy > 55) {
        // Slide up → lock
        setIsLocked(true);
        setCancelProgress(0);
        return;
      }

      if (dx < 0) {
        const progress = Math.min(1, Math.abs(dx) / 130);
        setCancelProgress(progress);
      } else {
        setCancelProgress(0);
      }
    },
    [isLocked, startX, startY],
  );

  const handlePointerUp = useCallback(
    (_e: React.PointerEvent) => {
      if (isLocked) return;
      if (cancelProgress >= 0.7) {
        doCancel();
      } else {
        doSend();
      }
    },
    [isLocked, cancelProgress, doCancel, doSend],
  );

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div
      ref={containerRef}
      className="flex items-center gap-2 px-3 py-2 bg-background"
      style={{ touchAction: 'none', userSelect: 'none' }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={doCancel}
    >
      {/* LEFT: cancel hint (holding) or trash button (locked) */}
      {isLocked ? (
        <button
          type="button"
          onPointerDown={(e) => { e.stopPropagation(); doCancel(); }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50 hover:bg-red-100 text-red-500 transition-colors"
          aria-label="Cancel voice message"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      ) : (
        <div
          className="flex items-center gap-1 shrink-0 min-w-[80px] transition-opacity duration-100"
          style={{ opacity: Math.min(1, cancelProgress * 2 + 0.15) }}
        >
          <span className="text-[11px] text-muted-foreground whitespace-nowrap">← Slide to cancel</span>
        </div>
      )}

      {/* CENTER: pulsing dot + waveform + timer */}
      <div className="flex-1 flex items-center gap-2 overflow-hidden min-w-0">
        {/* Pulsing red dot */}
        <div className="shrink-0 h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />

        {/* Animated waveform */}
        <div
          className="flex-1 flex items-center gap-[2px] overflow-hidden"
          style={{ height: 28, opacity: Math.max(0.4, 1 - cancelProgress * 0.7) }}
        >
          {bars.map((h, i) => (
            <div
              key={i}
              className="flex-1 rounded-full bg-secondary/60"
              style={{
                height: `${h}%`,
                minWidth: 2,
                maxWidth: 4,
                transition: 'height 0.1s ease',
              }}
            />
          ))}
        </div>

        {/* Timer */}
        <span className="shrink-0 text-xs font-mono text-muted-foreground w-10 text-right tabular-nums">
          {formatTime(duration)}
        </span>
      </div>

      {/* RIGHT: lock icon (holding) or send button (locked) */}
      {isLocked ? (
        <button
          type="button"
          onPointerDown={(e) => { e.stopPropagation(); doSend(); }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground hover:bg-secondary/90 transition-colors"
          aria-label="Send voice message"
        >
          <Send className="h-4 w-4" />
        </button>
      ) : (
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-muted transition-all duration-100"
          style={{
            opacity: Math.max(0.25, 1 - cancelProgress * 1.2),
            transform: `translateY(${Math.max(-8, -cancelProgress * 0) }px)`,
          }}
          title="Slide up to lock"
        >
          <Lock className="h-4 w-4 text-muted-foreground" />
        </div>
      )}
    </div>
  );
}

// ── Mic button (shown in composer when text field is empty) ────────────────────

interface MicButtonProps {
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
}

export function MicButton({ onPointerDown, disabled }: MicButtonProps) {
  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      disabled={disabled}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground hover:bg-secondary/90 transition-colors disabled:opacity-40"
      aria-label="Hold to record voice message"
      style={{ touchAction: 'none' }}
    >
      <Mic className="h-4 w-4" />
    </button>
  );
}
