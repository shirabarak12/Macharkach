import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { clearLocalAppData } from '@/lib/consent';

type AuthState = {
  session: Session | null;
  loading: boolean;
  /** True after the user opened a password-reset link (PASSWORD_RECOVERY). */
  recovery: boolean;
  signOut: () => Promise<{ serverError: unknown }>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(false);
  const lastUserId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const apply = (next: Session | null) => {
      const nextId = next?.user.id ?? null;
      // A different account (or none) must never see the previous account's cached data.
      if (lastUserId.current !== nextId) queryClient.clear();
      lastUserId.current = nextId;
      setSession(next);
    };

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) apply(data.session);
      })
      .catch(() => {
        if (active) apply(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setRecovery(false);
      apply(next);
      setLoading(false);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [queryClient]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      loading,
      recovery,
      signOut: async () => {
        // Revoke this session on the server, then clear everything cached on this device.
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        queryClient.clear();
        clearLocalAppData();
        lastUserId.current = null;
        setSession(null);
        setRecovery(false);
        return { serverError: error };
      },
    }),
    [session, loading, recovery, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
