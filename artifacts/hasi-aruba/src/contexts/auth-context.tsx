import React, { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react';
import { useLocation } from 'wouter';
import { setAuthTokenGetter } from '@workspace/api-client-react';
import { useToast } from '@/hooks/use-toast';

// ── Portal-namespaced storage ────────────────────────────────────────────────
// Admin and provider portals write to separate localStorage keys so a login
// in one browser tab can never overwrite the other portal's token and cause
// an unexpected logout.  The key is derived from the current URL path on each
// access, so it stays correct even after SPA navigation.

type PortalKey = 'hasi-token-admin' | 'hasi-token-provider' | 'hasi-token-customer' | 'hasi-token-org';

function portalKey(): PortalKey {
  const path = window.location.pathname;
  if (path.includes('/admin')) return 'hasi-token-admin';
  if (path.startsWith('/account')) return 'hasi-token-customer';
  if (path.startsWith('/org')) return 'hasi-token-org';
  return 'hasi-token-provider';
}

// Wire the API client so every generated-hook request uses the correct token
// for the active portal.  The getter closure re-evaluates portalKey() on each
// call, so it always picks the right key regardless of current route.
setAuthTokenGetter(() => localStorage.getItem(portalKey()));

// ── JWT helpers ──────────────────────────────────────────────────────────────

/** Decode the `role` claim from a JWT without verifying the signature. */
function decodeTokenRole(token: string): string | null {
  try {
    const segment = token.split('.')[1];
    const json = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as Record<string, unknown>;
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

/** Returns true if the JWT `exp` claim is in the past (client-side check). */
function isTokenExpired(token: string): boolean {
  try {
    const segment = token.split('.')[1];
    const json = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as Record<string, unknown>;
    return typeof payload.exp === 'number' && payload.exp < Math.floor(Date.now() / 1000);
  } catch {
    return true; // unparseable → treat as expired
  }
}

/**
 * Extract the Authorization header value from a fetch RequestInit, handling
 * the three valid header formats: Headers instance, plain object, and entries
 * array.
 */
function getAuthorizationHeader(init?: RequestInit): string | null {
  const h = init?.headers;
  if (!h) return null;
  if (h instanceof Headers) return h.get('Authorization');
  if (Array.isArray(h)) {
    const pair = (h as string[][]).find(([k]) => k.toLowerCase() === 'authorization');
    return pair ? pair[1] : null;
  }
  const rec = h as Record<string, string>;
  const key = Object.keys(rec).find((k) => k.toLowerCase() === 'authorization');
  return key ? rec[key] : null;
}

// ── Context ──────────────────────────────────────────────────────────────────

interface AuthContextValue {
  token: string | null;
  role: string | null;
  login: (token: string, role: string) => void;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { toast } = useToast();

  const [token, setToken] = useState<string | null>(() => {
    const key = portalKey();
    const stored = localStorage.getItem(key);
    if (!stored || isTokenExpired(stored)) {
      if (stored) localStorage.removeItem(key);
      // One-time migration: clear the old unnamespaced keys on first load.
      localStorage.removeItem('hasi-token');
      localStorage.removeItem('hasi-role');
      return null;
    }
    return stored;
  });

  // Role is always decoded from the JWT itself — never stored as a separate key.
  // This ensures role is always in sync with the token, even across page reloads.
  const role = token ? decodeTokenRole(token) : null;

  const login = useCallback((newToken: string, _legacyRole: string) => {
    const key = portalKey(); // write to the portal key active at login time
    localStorage.setItem(key, newToken);
    // One-time migration: remove old unnamespaced keys.
    localStorage.removeItem('hasi-token');
    localStorage.removeItem('hasi-role');
    setToken(newToken);
  }, []);

  const logout = useCallback(() => {
    // Clear all portal keys so no stale token survives a portal switch.
    localStorage.removeItem('hasi-token-admin');
    localStorage.removeItem('hasi-token-provider');
    localStorage.removeItem('hasi-token-customer');
    localStorage.removeItem('hasi-token-org');
    // Legacy key cleanup.
    localStorage.removeItem('hasi-token');
    localStorage.removeItem('hasi-role');
    setToken(null);
  }, []);

  // ── Global 401 interceptor ────────────────────────────────────────────────
  // Intercepts fetch responses to detect server-rejected tokens.
  // Scoped to authenticated requests only: a 401 only triggers session cleanup
  // when the outgoing Authorization header matches the active portal token.
  // This prevents unrelated 401s (public endpoints, cross-origin calls) from
  // incorrectly clearing a valid session.
  useEffect(() => {
    const originalFetch = window.fetch;

    window.fetch = async function interceptedFetch(
      input: RequestInfo | URL,
      init?: RequestInit,
    ) {
      const response = await originalFetch.call(window, input, init);

      if (response.status === 401) {
        const currentToken = localStorage.getItem(portalKey());
        if (currentToken) {
          const sentAuth = getAuthorizationHeader(init);
          // Only act if this specific request was authenticated with our token.
          if (sentAuth === `Bearer ${currentToken}`) {
            localStorage.removeItem(portalKey());
            localStorage.removeItem('hasi-token');
            localStorage.removeItem('hasi-role');
            setToken(null);

            toast({
              title: 'Session expired',
              description: 'Please log in again to continue.',
              variant: 'destructive',
            });

            const path = window.location.pathname;
            const loginPath = path.includes('/admin/') ? '/admin/login'
              : path.startsWith('/account') ? '/account/login'
              : path.startsWith('/org') ? '/org/login'
              : '/provider/login';
            // Short delay so the toast is visible before the page changes.
            setTimeout(() => { window.location.href = loginPath; }, 800);
          }
        }
      }

      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Patch once on mount; logout + toast refs are stable.

  return (
    <AuthContext.Provider
      value={{ token, role, login, logout, isAuthenticated: !!token }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}

// ── ProtectedRoute ────────────────────────────────────────────────────────────

interface ProtectedRouteProps {
  children: ReactNode;
  requiredRole?: string;
  redirectTo?: string;
}

export function ProtectedRoute({
  children,
  requiredRole,
  redirectTo = '/',
}: ProtectedRouteProps) {
  const { isAuthenticated, role } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!isAuthenticated || (requiredRole && role !== requiredRole)) {
      const currentPath = window.location.pathname + window.location.search;
      const loginUrl =
        currentPath && currentPath !== '/' && currentPath !== redirectTo
          ? `${redirectTo}?redirect=${encodeURIComponent(currentPath)}`
          : redirectTo;
      setLocation(loginUrl);
    }
    // `location` is intentionally NOT in the dependency array.
    // Including it caused the guard to fire on every navigation, turning any
    // brief state inconsistency into a spurious redirect to the login page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, role, requiredRole, redirectTo, setLocation]);

  if (!isAuthenticated || (requiredRole && role !== requiredRole)) {
    return null;
  }

  return <>{children}</>;
}
