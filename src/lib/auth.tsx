import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, Platform } from 'react-native';

import { purgeLocalSession,supabase } from '@/lib/supabase';
import { signOutCurrentDevice, useDevicePresence } from '@/lib/devicePresence';
import { stopShiftTracking } from '@/lib/shiftTracking';
import type { Profile } from '@/types/database';

type SessionState = {
  session: Session | null;
  loading: boolean;
  error: string | null;
};

type ProfileResult = {
  accessToken: string;
  profile: Profile | null;
  error: string | null;
};

type AuthContextValue = {
  session: Session | null;
  profile: Profile | null;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
  signOut: () => Promise<void>;
  notice:string|null;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [sessionState, setSessionState] = useState<SessionState>({
    session: null,
    loading: Boolean(supabase),
    error: null,
  });
  const [profileResult, setProfileResult] = useState<ProfileResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [notice,setNotice]=useState<string|null>(null);
  const clearSession=useCallback(async(message?:string)=>{
    const stopping = stopShiftTracking().catch(() => {});
    setProfileResult(null);setSessionState({session:null,loading:false,error:null});
    if(message) setNotice(message);
    try { await purgeLocalSession(); await stopping; } catch {
      setSessionState({session:null,loading:false,error:'Local sign-out could not be completed. Please try again before signing in.'});
    }
  },[]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;

    let disposed = false;
    let receivedAuthEvent = false;
    let unsubscribe = () => {};
    const timeout = setTimeout(() => {
      if (!disposed && !receivedAuthEvent) setSessionState({session:null,loading:false,error:'Your session could not be restored. Please try again.'});
    }, 15000);
    try {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      // Keep this synchronous: querying Supabase inside this callback can lock auth.
      receivedAuthEvent = true;
      if (!disposed) {
        if (!session) {
          setProfileResult(null);
          if (_event === 'SIGNED_OUT') void stopShiftTracking().catch(() => {});
        }
        setSessionState({ session, loading: false, error: null });
      }
    });
    unsubscribe = () => subscription.unsubscribe();

    void client.auth.getSession().then(({ data, error }) => {
      clearTimeout(timeout);
      if (!disposed && (error || !receivedAuthEvent)) {
        setSessionState({
          session: error ? null : data.session,
          loading: false,
          error: error ? 'Your session could not be restored. Please try again.' : null,
        });
      }
    }).catch(() => {
      clearTimeout(timeout);
      if (!disposed) {
        setSessionState({ session: null, loading: false, error: 'Your session could not be restored. Please try again.' });
      }
    });
    } catch {
      clearTimeout(timeout);
      void Promise.resolve().then(() => {
        if (!disposed) setSessionState({session:null,loading:false,error:'Your session could not be restored. Please try again.'});
      });
    }

    return () => {
      disposed = true;
      clearTimeout(timeout);
      unsubscribe();
    };
  }, []);

  const session = sessionState.session;
  const accessToken = session?.access_token;
  const userId = session?.user.id;

  useEffect(() => {
    const client = supabase;
    if (!client || !accessToken || !userId) return;

    let disposed = false;
    const profileClient = client;
    const currentToken = accessToken;
    const currentUserId = userId;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    async function loadProfile() {
      try {
        const [profileResponse,validSession] = await Promise.all([profileClient
          .from('profiles')
          .select('id, role, active, must_change_password')
          .eq('id', currentUserId)
          .abortSignal(controller.signal)
          .maybeSingle(),profileClient.rpc('app_session_valid').abortSignal(controller.signal)]);
        const {data,error}=profileResponse;

        if (disposed) return;
        if(validSession.data===false || data?.active===false) {
          await clearSession('Your account or session is no longer available. Contact your owner or sign in again.');
        } else if (error || validSession.error || validSession.data!==true) {
          setProfileResult({ accessToken: currentToken, profile: null, error: 'Your access could not be checked. Please try again.' });
        } else if (!data || !['owner', 'employee'].includes(data.role) || data.active!==true || typeof data.must_change_password!=='boolean') {
          // Missing/unknown roles never receive a default or access to either group.
          setProfileResult({ accessToken: currentToken, profile: null, error: 'Your account does not have an assigned role. Contact your administrator.' });
        } else {
          setProfileResult({ accessToken: currentToken, profile: data, error: null });
        }
      } catch {
        if (!disposed) {
          setProfileResult({ accessToken: currentToken, profile: null, error: 'Your access could not be checked. Please try again.' });
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    // This effect runs outside onAuthStateChange, after the auth lock is released.
    void loadProfile();
    return () => {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [accessToken, userId, attempt,clearSession]);

  useEffect(()=>{
    if(!session) return;
    const check=()=>{if(Platform.OS==='web' ? document.visibilityState==='visible':AppState.currentState==='active') setAttempt((n)=>n+1);};
    const interval=setInterval(check,15000);
    const listener=AppState.addEventListener('change',check);
    if(Platform.OS==='web') {window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);}
    return ()=>{clearInterval(interval);listener.remove();if(Platform.OS==='web') {window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);}};
  },[session]);

  useEffect(() => {
    const client = supabase;
    if (!client || Platform.OS === 'web') return;

    const updateRefresh = (state: typeof AppState.currentState) => {
      void (state === 'active' ? client.auth.startAutoRefresh() : client.auth.stopAutoRefresh()).catch(() => {
        setSessionState({session:null,loading:false,error:'Your session could not be restored. Please try again.'});
      });
    };
    updateRefresh(AppState.currentState);
    const listener = AppState.addEventListener('change', updateRefresh);
    return () => {
      listener.remove();
      void client.auth.stopAutoRefresh().catch(() => {});
    };
  }, []);

  const retry = useCallback(() => {
    setProfileResult(null);
    setAttempt((previous) => previous + 1);
    if(supabase) void supabase.auth.getSession().then(({data,error})=>setSessionState({session:data.session,loading:false,error:error ? 'Your session could not be restored. Please try again.':null})).catch(()=>setSessionState({session:null,loading:false,error:'Your session could not be restored. Please try again.'}));
  }, []);

  const employeeId = profileResult?.profile?.role === 'employee' && profileResult.profile.id === userId ? userId : undefined;
  useDevicePresence(employeeId);

  const signOut = useCallback(async () => {
    if (employeeId) await signOutCurrentDevice();
    await clearSession();
  }, [clearSession, employeeId]);

  // A prior account/token's profile must never unlock a new session's screens.
  const currentProfile = session && profileResult?.accessToken === accessToken ? profileResult : null;
  const isLoading = sessionState.loading || Boolean(session && !currentProfile);

  return (
    <AuthContext.Provider value={{
      session,
      profile: currentProfile?.profile ?? null,
      isLoading,
      error: sessionState.error ?? currentProfile?.error ?? null,
      retry,
      signOut,
      notice,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider.');
  return context;
}
