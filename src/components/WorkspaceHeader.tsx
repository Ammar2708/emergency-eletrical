import { Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SignOutButton } from '@/components/SignOutButton';
import { APP_VERSION, COMPANY_NAME } from '@/config/company';
import { colors } from '@/config/theme';

export function WorkspaceHeader({ role }: { role: 'owner' | 'employee' }) {
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.safe}>
      <View style={styles.header}>
        <View style={styles.mark} accessibilityElementsHidden><Text style={styles.bolt}>⚡︎</Text></View>
        <View style={styles.brand}>
          <Text style={styles.eyebrow}>{role.toUpperCase()} WORKSPACE</Text>
          <Text role="heading" style={styles.title}>{COMPANY_NAME}</Text>
          {Platform.OS !== 'web' && <Text style={styles.version}>Version {APP_VERSION}</Text>}
        </View>
        <View style={styles.signout}><SignOutButton compact /></View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { backgroundColor: colors.primary, borderBottomWidth: 3, borderBottomColor: colors.accent },
  header: { width: '100%', maxWidth: 1120, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 18 },
  mark: { width: 36, height: 42, borderRadius: 10, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  bolt: { color: colors.primary, fontSize: 26, fontWeight: '700' },
  brand: { flex: 1, gap: 5 },
  eyebrow: { color: colors.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  title: { color: colors.onPrimary, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  version: { color: colors.onPrimary, fontSize: 12 },
  signout: { maxWidth: 125, gap: 4 },
});
