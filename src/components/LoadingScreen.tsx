import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { CompanyLogo } from '@/components/CompanyLogo';
import { colors } from '@/config/theme';

export function LoadingScreen() {
  return (
    <View style={styles.container}>
      <CompanyLogo size={72} />
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={styles.text} role="status">Opening your workspace…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', gap: 16, padding: 24 },
  text: { color: colors.muted, fontSize: 16 },
});
