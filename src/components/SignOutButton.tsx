import { useRef, useState } from 'react';
import { Text } from 'react-native';

import { Button } from '@/components/Button';
import { colors } from '@/config/theme';
import { useAuth } from '@/lib/auth';

export function SignOutButton({ compact = false }: { compact?: boolean }) {
  const { signOut } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function handleSignOut() {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      await signOut();
    } catch {
      setError('Could not sign out. Please try again.');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  return <>
    {error && <Text role="alert" style={{ color: colors.error }}>{error}</Text>}
    <Button label="Sign out" loadingLabel="Signing out…" compact={compact} secondary loading={loading} onPress={() => void handleSignOut()} />
  </>;
}
