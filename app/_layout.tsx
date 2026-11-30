import { useEffect, useState, type ComponentType } from 'react';
import type { ErrorBoundaryProps } from 'expo-router';

import { LoadingScreen } from '@/components/LoadingScreen';
import type { StartupIssue } from '@/lib/supabaseSetup';
import { RecoverableBoundary } from '@/components/RecoverableBoundary';
import { StartupErrorScreen } from '@/components/StartupErrorScreen';
import '@/lib/registerShiftTask';

function Startup() {
  const [attempt, setAttempt] = useState(0);
  const [startup, setStartup] = useState<{ App?: ComponentType; issue?: StartupIssue }>({});
  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      if (active) setStartup({ issue: { kind: 'startup', message: 'Opening sign-in took too long. Please try again.' } });
      active = false;
    }, 15000);
    void (async () => {
      const { initializeSupabase } = await import('@/lib/supabase');
      const issue = await initializeSupabase();
      if (issue) return { issue };
      const { default: App } = await import('@/components/AppNavigator');
      return { App };
    })().then((result) => {
      clearTimeout(timeout);
      if (active) setStartup(result);
    }).catch(() => {
      clearTimeout(timeout);
      if (active) setStartup({ issue: { kind: 'startup', message: 'The sign-in service could not start. Please try again.' } });
    });
    return () => { active = false; clearTimeout(timeout); };
  }, [attempt]);
  if (startup.issue) return <StartupErrorScreen issue={startup.issue} onRetry={() => { setStartup({}); setAttempt((value) => value + 1); }} />;
  const App = startup.App;
  return App ? <App /> : <LoadingScreen />;
}

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return <StartupErrorScreen onRetry={() => { void retry(); }} />;
}

export default function RootLayout() {
  return <RecoverableBoundary global><Startup /></RecoverableBoundary>;
}
