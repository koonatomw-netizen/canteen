import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

export type AppRole = 'admin' | 'manager' | 'front' | 'kitchen' | 'auditor' | 'coliving';

export interface AppMember {
  user_id: string;
  email: string | null;
  display_name: string;
  role: AppRole;
  active: boolean;
}

interface AuthState {
  configured: boolean;
  loading: boolean;
  memberLoading: boolean;
  session: Session | null;
  member: AppMember | null;
  memberError: string | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [member, setMember] = useState<AppMember | null>(null);
  const [memberLoading, setMemberLoading] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const currentUserId = useRef<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      if (error) setMemberError(error.message);
      currentUserId.current = data.session?.user.id ?? null;
      setSession(data.session);
      setMemberLoading(Boolean(data.session));
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      // Supabase also fires this when the tab regains focus or the token
      // refreshes. Only a different user needs the member profile reloaded;
      // otherwise the whole app would flash a loading screen and drop open forms.
      const nextUserId = nextSession?.user.id ?? null;
      if (nextUserId !== currentUserId.current) {
        currentUserId.current = nextUserId;
        setMember(null);
        setMemberLoading(Boolean(nextSession));
        setMemberError(null);
      }
      setSession(nextSession);
      setLoading(false);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!supabase || !userId) {
      setMember(null);
      setMemberLoading(false);
      return;
    }
    let alive = true;
    setMemberLoading(true);
    void supabase
      .from('app_members')
      .select('user_id, email, display_name, role, active')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return;
        setMember(data as AppMember | null);
        setMemberError(error?.message ?? null);
        setMemberLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  const value = useMemo<AuthState>(
    () => ({
      configured: isSupabaseConfigured,
      loading,
      memberLoading,
      session,
      member,
      memberError,
      signOut: async () => {
        if (supabase) await supabase.auth.signOut();
      },
    }),
    [loading, memberLoading, session, member, memberError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider.');
  return value;
}
