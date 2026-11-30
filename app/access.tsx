import { StyleSheet, Text } from 'react-native';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { SignOutButton } from '@/components/SignOutButton';
import { colors } from '@/config/theme';
import { useAuth } from '@/lib/auth';

export default function Access() {
  const { session, error, retry } = useAuth();
  return (
    <Screen title="Unable to open your workspace" description="We need to confirm your access before continuing.">
      <Text role="alert" style={styles.message}>{error}</Text>
      <Button label="Try again" onPress={retry} />
      {session && <SignOutButton />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  message: { color: colors.error, fontSize: 15, lineHeight: 23 },
});
