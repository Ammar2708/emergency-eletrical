import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { CompanyLogo } from '@/components/CompanyLogo';
import { colors } from '@/config/theme';
import type { StartupIssue } from '@/lib/supabaseSetup';

export function StartupErrorScreen({ issue, onRetry }: { issue?: StartupIssue; onRetry: () => void }) {
  return <View style={styles.screen}>
    <View style={styles.card}>
      <CompanyLogo size={64} />
      <Text role="heading" style={styles.title}>{issue?.kind === 'configuration' ? 'App configuration error' : 'Unable to open the app'}</Text>
      <Text role="alert" style={styles.message}>{issue?.message ?? 'Something went wrong while opening your workspace. Please try again.'}</Text>
      <Button label="Try again" onPress={onRetry} />
    </View>
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'center', padding: 28, paddingTop: 56, backgroundColor: colors.background },
  card: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 20 },
  title: { fontSize: 26, fontWeight: '700', color: colors.text },
  message: { fontSize: 16, lineHeight: 24, color: colors.muted },
});
