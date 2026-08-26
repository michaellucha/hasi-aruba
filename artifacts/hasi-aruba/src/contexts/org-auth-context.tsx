/**
 * Org user auth context — Property Operations portal.
 *
 * Stores the org JWT in localStorage under `hasi-token-org`.
 * Decodes orgId, orgRole, sub, and email from the JWT claims.
 * Exposes login / logout / isAuthenticated.
 *
 * A RequireOrgAuth guard redirects unauthenticated users to /org/login.
 */
import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  ReactNode,
} from 'react';
import { useLocation } from 'wouter';

const ORG_TOKEN_KEY = 'hasi-token-org';

// ── JWT helpers ───────────────────────────────────────────────────────────────

function decodeOrgToken(token: string): {
  sub: string;
  email: string;
  orgId: string;
  orgRole: string;
  role: string;
} | null {
  try {
    const segment = token.split('.')[1];
    const json = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as Record<string, unknown>;
    return {
      sub: String(payload.sub ?? ''),
      email: String(payload.email ?? ''),
      orgId: String(payload.orgId ?? ''),
      orgRole: String(payload.orgRole ?? 'agent'),
      role: String(payload.role ?? ''),
    };
  } catch {
    return null;
  }
}

function isTokenExpired(token: string): boolean {
  try {
    const segment = token.split('.')[1];
    const json = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as Record<string, unknown>;
    return (
      typeof payload.exp === 'number' &&
      payload.exp < Math.floor(Date.now() / 1000)
    );
  } catch {
    return true;
  }
}

// ── Context ───────────────────────────────────────────────────────────────────

interface OrgAuthContextValue {
  token: string | null;
  sub: string | null;
  email: string | null;
  orgId: string | null;
  orgRole: string | null;
  isAuthenticated: boolean;
  login: (token: string) => void;
  logout: () => void;
}

const OrgAuthContext = createContext<OrgAuthContextValue | undefined>(
  undefined,
);

export function OrgAuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => {
    const stored = localStorage.getItem(ORG_TOKEN_KEY);
    if (!stored || isTokenExpired(stored)) {
      if (stored) localStorage.removeItem(ORG_TOKEN_KEY);
      return null;
    }
    return stored;
  });

  const claims = token ? decodeOrgToken(token) : null;

  const login = useCallback((newToken: string) => {
    localStorage.setItem(ORG_TOKEN_KEY, newToken);
    setToken(newToken);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(ORG_TOKEN_KEY);
    setToken(null);
  }, []);

  return (
    <OrgAuthContext.Provider
      value={{
        token,
        sub: claims?.sub ?? null,
        email: claims?.email ?? null,
        orgId: claims?.orgId ?? null,
        orgRole: claims?.orgRole ?? null,
        isAuthenticated: !!token,
        login,
        logout,
      }}
    >
      {children}
    </OrgAuthContext.Provider>
  );
}

export function useOrgAuth() {
  const ctx = useContext(OrgAuthContext);
  if (!ctx) throw new Error('useOrgAuth must be used within OrgAuthProvider');
  return ctx;
}

// ── RequireOrgAuth ────────────────────────────────────────────────────────────

interface RequireOrgAuthProps {
  children: ReactNode;
  redirectTo?: string;
}

export function RequireOrgAuth({
  children,
  redirectTo = '/org/login',
}: RequireOrgAuthProps) {
  const { isAuthenticated } = useOrgAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!isAuthenticated) {
      const currentPath =
        window.location.pathname + window.location.search;
      const loginUrl =
        currentPath && currentPath !== '/' && currentPath !== redirectTo
          ? `${redirectTo}?redirect=${encodeURIComponent(currentPath)}`
          : redirectTo;
      setLocation(loginUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, redirectTo, setLocation]);

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="text-center">
          <div className="mx-auto h-7 w-7 rounded-full border-2 border-muted border-t-primary animate-spin" />
          <p className="mt-3 text-sm text-muted-foreground">Checking organization access…</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
