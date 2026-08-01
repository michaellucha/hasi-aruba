import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { useLocation } from 'wouter';
import { setAuthTokenGetter } from '@workspace/api-client-react';

// Wire the API client to always read the current token from localStorage.
// This must be done once at module load so all customFetch calls include
// the Bearer token automatically — without this, provider/admin API calls
// that use the generated hooks would send requests with no Authorization header.
setAuthTokenGetter(() => localStorage.getItem('hasi-token'));

interface AuthContextValue {
  token: string | null;
  role: string | null;
  login: (token: string, role: string) => void;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('hasi-token'));
  const [role, setRole] = useState<string | null>(() => localStorage.getItem('hasi-role'));

  const login = (newToken: string, newRole: string) => {
    localStorage.setItem('hasi-token', newToken);
    localStorage.setItem('hasi-role', newRole);
    setToken(newToken);
    setRole(newRole);
  };

  const logout = () => {
    localStorage.removeItem('hasi-token');
    localStorage.removeItem('hasi-role');
    setToken(null);
    setRole(null);
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        role,
        login,
        logout,
        isAuthenticated: !!token,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}

interface ProtectedRouteProps {
  children: ReactNode;
  requiredRole?: string;
  redirectTo?: string;
}

export function ProtectedRoute({ children, requiredRole, redirectTo = '/' }: ProtectedRouteProps) {
  const { isAuthenticated, role } = useAuth();
  const [location, setLocation] = useLocation();

  useEffect(() => {
    if (!isAuthenticated || (requiredRole && role !== requiredRole)) {
      // Preserve the current path so login can return the user here
      const currentPath = window.location.pathname + window.location.search;
      const loginUrl = currentPath && currentPath !== '/' && currentPath !== redirectTo
        ? `${redirectTo}?redirect=${encodeURIComponent(currentPath)}`
        : redirectTo;
      setLocation(loginUrl);
    }
  }, [isAuthenticated, role, requiredRole, redirectTo, setLocation, location]);

  if (!isAuthenticated || (requiredRole && role !== requiredRole)) {
    return null;
  }

  return <>{children}</>;
}
