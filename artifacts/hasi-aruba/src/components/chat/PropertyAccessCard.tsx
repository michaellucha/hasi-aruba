/**
 * PropertyAccessCard — renders inside a chat bubble when messageType === 'property_access'.
 *
 * For the assigned provider (isSelf=false): auto-fetches credentials from the server on mount.
 * For admins (isSelf=true): shows property info and a Revoke button.
 *
 * SECURITY:
 *   - Credentials are NEVER logged to the browser console.
 *   - Credentials are not stored in component state beyond the session render.
 *   - The card never caches credentials in localStorage or sessionStorage.
 */
import React, { useEffect, useState } from 'react';
import { MapPin, Key, Clock, ShieldOff, Loader2, Eye, ExternalLink } from 'lucide-react';
import { format, isPast } from 'date-fns';

interface PropertyAccessBody {
  grantId: string;
  propertyName: string;
  address: string;
  mapLink: string | null;
  accessInstructions: string | null;
  expiresAt: string;
}

interface Credentials {
  smartLockCode: string | null;
  keyboxCode: string | null;
  alarmCode: string | null;
  sensitiveNotes: string | null;
}

interface PropertyAccessCardProps {
  /** Parsed message body JSON */
  body: PropertyAccessBody;
  /** Conversation UUID — used for API calls */
  conversationId: string;
  /** True when the current viewer sent this message (admin), false for provider */
  isSelf: boolean;
  /** Auth headers (JWT Bearer) */
  authHeaders?: Record<string, string>;
  /** Called after admin revokes the grant */
  onRevoked?: () => void;
  /**
   * When true, the grant has been revoked externally (e.g. via SSE event).
   * The card immediately clears credentials and shows the revoked state.
   */
  forceRevoked?: boolean;
}

type CardState = 'loading' | 'show_credentials' | 'expired' | 'revoked' | 'unauthorized' | 'no_credentials';

export function PropertyAccessCard({
  body,
  conversationId,
  isSelf,
  authHeaders,
  onRevoked,
  forceRevoked = false,
}: PropertyAccessCardProps) {
  const { grantId, propertyName, address, mapLink, accessInstructions, expiresAt } = body;
  const isExpiredClientSide = isPast(new Date(expiresAt));

  // Provider-side state
  const [cardState, setCardState] = useState<CardState>(
    isSelf ? 'show_credentials' : isExpiredClientSide ? 'expired' : 'loading',
  );
  const [credentials, setCredentials] = useState<Credentials | null>(null);

  // Admin-side revoke state
  const [revokeLoading, setRevokeLoading] = useState(false);
  const [revokedLocally, setRevokedLocally] = useState(false);

  // When the grant is revoked externally (SSE event or reassignment), immediately
  // clear any displayed credentials and transition to the revoked state.
  useEffect(() => {
    if (!forceRevoked) return;
    setCredentials(null); // security: clear credentials from memory
    if (!isSelf) setCardState('revoked');
    else setRevokedLocally(true);
  }, [forceRevoked, isSelf]);

  // Expiry-boundary timer — clears credentials exactly when the grant expires.
  // Uses a recursive scheduler to handle grants of any duration, since setTimeout
  // is unreliable for values > 2^31 - 1 ms (~24.8 days). The timer re-schedules
  // in safe chunks until the actual expiry boundary is reached.
  useEffect(() => {
    if (isSelf) return; // Admin view — no credential to clear

    const MAX_SAFE_TIMEOUT = 2_147_483_647; // 2^31 - 1 ms ≈ 24.8 days

    let timerId: ReturnType<typeof setTimeout>;

    function scheduleExpiry() {
      const msRemaining = new Date(expiresAt).getTime() - Date.now();
      if (msRemaining <= 0) {
        setCredentials(null); // security: clear credentials from memory
        setCardState('expired');
        return;
      }
      // Schedule for the lesser of remaining time or the max safe setTimeout value.
      // When the timer fires, call scheduleExpiry again — it will either clear
      // credentials (expired) or schedule the next chunk (still valid).
      timerId = setTimeout(scheduleExpiry, Math.min(msRemaining, MAX_SAFE_TIMEOUT));
    }

    const initialMs = new Date(expiresAt).getTime() - Date.now();
    if (initialMs <= 0) return; // already expired — handled by mount state
    timerId = setTimeout(scheduleExpiry, Math.min(initialMs, MAX_SAFE_TIMEOUT));

    return () => clearTimeout(timerId);
  }, [isSelf, expiresAt]);

  // Fetch credentials for the provider on mount
  useEffect(() => {
    if (isSelf) return; // Admin — no credential fetch
    if (isExpiredClientSide || forceRevoked) { setCardState(forceRevoked ? 'revoked' : 'expired'); return; }

    let cancelled = false;

    async function fetchCredentials() {
      try {
        const res = await fetch(
          `/api/jobs/${conversationId}/chat/property-access/${grantId}/credentials`,
          { headers: { 'Content-Type': 'application/json', ...(authHeaders ?? {}) } },
        );
        if (cancelled) return;
        if (res.ok) {
          const data: Credentials = await res.json();
          setCredentials(data);
          setCardState('show_credentials');
        } else if (res.status === 403) {
          const data = await res.json().catch(() => ({}));
          const reason: string = (data as { reason?: string }).reason ?? 'expired';
          setCardState(reason === 'revoked' ? 'revoked' : reason === 'unauthorized' ? 'unauthorized' : 'expired');
        } else {
          setCardState('expired'); // fallback
        }
      } catch {
        if (!cancelled) setCardState('expired');
      }
    }

    fetchCredentials();
    return () => { cancelled = true; };
  }, [isSelf, isExpiredClientSide, conversationId, grantId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRevoke = async () => {
    if (revokeLoading || revokedLocally) return;
    setRevokeLoading(true);
    try {
      const res = await fetch(
        `/api/jobs/${conversationId}/chat/property-access/${grantId}/revoke`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(authHeaders ?? {}) },
        },
      );
      if (res.ok) {
        setRevokedLocally(true);
        onRevoked?.();
      }
    } catch {
      // Silently fail
    } finally {
      setRevokeLoading(false);
    }
  };

  const expiresDate = new Date(expiresAt);
  const isExpired = isPast(expiresDate) || revokedLocally;

  // ── Expired / revoked / unauthorized state ──────────────────────────────────
  if (!isSelf && (cardState === 'expired' || cardState === 'revoked' || cardState === 'unauthorized')) {
    return (
      <div className="rounded-xl border border-muted bg-muted/30 px-4 py-3 space-y-1 max-w-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <ShieldOff className="h-4 w-4 shrink-0" />
          <span className="text-xs font-semibold uppercase tracking-wide">Property access expired</span>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          This access information is no longer available. Contact HASI if access is still required.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-teal-200/60 bg-teal-50/40 overflow-hidden max-w-xs w-full">
      {/* Header */}
      <div className="bg-teal-600/10 px-3.5 pt-3 pb-2.5 border-b border-teal-200/40">
        <div className="flex items-center gap-2">
          <Key className="h-4 w-4 text-teal-700 shrink-0" />
          <span className="text-xs font-bold text-teal-800 uppercase tracking-wide">Property Access</span>
        </div>
        <p className="mt-1 font-semibold text-sm text-gray-900 leading-snug">{propertyName}</p>
        <p className="text-xs text-gray-600 leading-snug">{address}</p>
      </div>

      {/* Body */}
      <div className="px-3.5 py-2.5 space-y-2.5">
        {/* Map link */}
        {mapLink && (
          <a
            href={mapLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-teal-700 font-medium hover:text-teal-800 hover:underline"
          >
            <MapPin className="h-3.5 w-3.5" />
            View Map
            <ExternalLink className="h-3 w-3" />
          </a>
        )}

        {/* Access instructions (non-sensitive) */}
        {accessInstructions && (
          <p className="text-xs text-gray-700 leading-relaxed">{accessInstructions}</p>
        )}

        {/* Credentials section */}
        {!isSelf && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
              <Eye className="h-3.5 w-3.5" />
              Access Credentials
            </div>
            {cardState === 'loading' && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading...
              </div>
            )}
            {cardState === 'show_credentials' && credentials && (
              <div className="space-y-1 bg-white/60 rounded-lg px-2.5 py-2 text-xs">
                {credentials.smartLockCode && (
                  <div className="flex gap-2">
                    <span className="text-muted-foreground w-20 shrink-0">Smart Lock</span>
                    <span className="font-mono font-bold text-gray-900">{credentials.smartLockCode}</span>
                  </div>
                )}
                {credentials.keyboxCode && (
                  <div className="flex gap-2">
                    <span className="text-muted-foreground w-20 shrink-0">Key Box</span>
                    <span className="font-mono font-bold text-gray-900">{credentials.keyboxCode}</span>
                  </div>
                )}
                {credentials.alarmCode && (
                  <div className="flex gap-2">
                    <span className="text-muted-foreground w-20 shrink-0">Alarm</span>
                    <span className="font-mono font-bold text-gray-900">{credentials.alarmCode}</span>
                  </div>
                )}
                {credentials.sensitiveNotes && (
                  <div className="pt-1 border-t border-gray-100">
                    <p className="text-gray-700 leading-relaxed">{credentials.sensitiveNotes}</p>
                  </div>
                )}
                {!credentials.smartLockCode && !credentials.keyboxCode && !credentials.alarmCode && !credentials.sensitiveNotes && (
                  <p className="text-muted-foreground italic">No access codes stored for this property.</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Admin: revoke button */}
        {isSelf && (
          <div className="pt-1">
            {revokedLocally ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-destructive font-medium">
                <ShieldOff className="h-3.5 w-3.5" />
                Access revoked
              </span>
            ) : (
              <button
                type="button"
                onClick={handleRevoke}
                disabled={revokeLoading}
                className="inline-flex items-center gap-1.5 text-xs text-destructive hover:text-destructive/80 font-medium disabled:opacity-50 transition-colors"
              >
                {revokeLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldOff className="h-3.5 w-3.5" />
                )}
                Revoke Access
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer — expiry */}
      <div className={`px-3.5 py-1.5 border-t text-[10px] flex items-center gap-1.5 ${
        isExpired ? 'border-red-200/40 bg-red-50/30 text-red-500' : 'border-teal-200/40 bg-teal-50/20 text-teal-700'
      }`}>
        <Clock className="h-3 w-3 shrink-0" />
        {isExpired
          ? `Expired ${format(expiresDate, 'MMM d, h:mm a')}`
          : `Valid until ${format(expiresDate, 'MMM d, h:mm a')}`}
      </div>
    </div>
  );
}
