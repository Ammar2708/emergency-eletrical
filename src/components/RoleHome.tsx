import { StyleSheet, Text } from 'react-native';

import { Screen } from '@/components/Screen';
import { SignOutButton } from '@/components/SignOutButton';
import { COMPANY_NAME } from '@/config/company';
import { colors } from '@/config/theme';
import { useAuth } from '@/lib/auth';
import type { Role } from '@/types/database';

export function RoleHome({ role }: { role: Role }) {
  const { session } = useAuth();
  const label = role === 'owner' ? 'Owner' : 'Employee';

  return (
    <Screen eyebrow={`${label.toUpperCase()} WORKSPACE`} title={COMPANY_NAME} description="Your workspace is ready.">
      <Text style={styles.label}>Signed in as</Text>
      <Text style={styles.email}>{session?.user.email ?? 'Team member'}</Text>
      <Text style={styles.description}>You have {label.toLowerCase()} access. Features will appear here as they are added.</Text>
      <SignOutButton />
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.muted, fontSize: 13 },
  email: { color: colors.text, fontSize: 18, fontWeight: '600' },
  description: { color: colors.muted, fontSize: 15, lineHeight: 23 },
});
