import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/config/theme';
import type { EmployeeStatus } from '@/lib/employees';

export function EmployeeStatusBadge({ status }: { status: EmployeeStatus }) {
  const label = status === 'disabled' ? 'Disabled' : status === 'clocked_in' ? 'Clocked in' : 'Clocked out';
  return <View style={[styles.badge, status === 'clocked_in' && styles.in, status === 'disabled' && styles.disabled]}>
    <Text style={[styles.text, status === 'clocked_in' && styles.inText, status === 'disabled' && styles.disabledText]}>{label}</Text>
  </View>;
}
const styles = StyleSheet.create({
  badge: { backgroundColor: colors.mutedSurface, borderRadius: 30, paddingHorizontal: 12, paddingVertical: 7, alignSelf: 'flex-start' },
  text: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  in: { backgroundColor: colors.successSurface },
  inText: { color: colors.success },
  disabled: { backgroundColor: colors.errorSurface },
  disabledText: { color: colors.error },
});
