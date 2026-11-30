import { StyleSheet, Text } from 'react-native';
import { APP_VERSION } from '@/config/company';
import { colors } from '@/config/theme';

export function AppVersion() {
  return <Text style={styles.version}>Version {APP_VERSION}</Text>;
}

const styles = StyleSheet.create({
  version: { color: colors.muted, fontSize: 13, textAlign: 'center', marginTop: 12 },
});
