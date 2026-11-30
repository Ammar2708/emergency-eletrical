import { Redirect } from 'expo-router';

import { LoadingScreen } from '@/components/LoadingScreen';
import { useAuth } from '@/lib/auth';

export default function Index() {
  const { session, profile, isLoading, error } = useAuth();
  if (isLoading) return <LoadingScreen />;
  if (error) return <Redirect href="/access" />;
  if (!session) return <Redirect href="/(auth)/sign-in" />;
  if (profile?.role === 'owner') return <Redirect href="/(owner)/owner" />;
  if (profile?.role === 'employee') return <Redirect href="/(employee)/employee" />;
  return <LoadingScreen />;
}
