import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, SIGNED_OUT_EVENT } from '@/lib/api';
import { untilConnected } from '@/lib/connection';
import { clearLocalAppData } from '@/lib/consent';
import type { SessionUser } from '@/lib/types';
import { deviceTimeZone } from '@shared/dates';
import type { SignInInput, SignUpInput } from '@shared/contracts';

type Session = { user: SessionUser };
type AuthState = {
  session: Session | null;
  loading: boolean;
  signIn: (input: SignInInput) => Promise<void>;
  signUp: (input: SignUpInput) => Promise<void>;
  signOut: () => Promise<{ serverError: unknown }>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const lastUserId = useRef<string | null>(null);

  const apply = useCallback(
    (user: SessionUser | null) => {
      // A different account (or none) must never see the previous account's cached data.
      if (lastUserId.current !== (user?.id ?? null)) queryClient.clear();
      lastUserId.current = user?.id ?? null;
      setSession(user ? { user } : null);
    },
    [queryClient],
  );

  useEffect(() => {
    let active = true;
    const load = async (): Promise<SessionUser | null> => {
      try {
        return (await api<{ user: SessionUser | null }>('GET', '/auth/me')).user;
      } catch (err) {
        // No answer says nothing about who is signed in: wait, then ask again.
        if (!(err instanceof ApiError && err.code === 'server_unreachable')) return null;
        await untilConnected();
        return active ? load() : null;
      }
    };
    void load().then((user) => {
      if (!active) return;
      apply(user);
      setLoading(false);
    });
    const onSignedOut = () => apply(null);
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => {
      active = false;
      window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
    };
  }, [apply]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      loading,
      signIn: async (input) => apply((await api<Session>('POST', '/auth/login', input)).user),
      signUp: async (input) =>
        apply((await api<Session>('POST', '/auth/signup', { ...input, timezone: deviceTimeZone() })).user),
      signOut: async () => {
        // End this session on the server, then clear everything cached in this browser.
        const serverError = await api('POST', '/auth/logout').then(
          () => null,
          (err: unknown) => err,
        );
        clearLocalAppData();
        apply(null);
        return { serverError };
      },
    }),
    [session, loading, apply],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
