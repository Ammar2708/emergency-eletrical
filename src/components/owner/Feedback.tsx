import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/config/theme';

export function Feedback({ message, success = false }: { message: string; success?: boolean }) {
  return <View style={[styles.box, success && styles.success]}>
    <Text role={success ? 'status' : 'alert'} style={[styles.text, success && styles.successText]}>{message}</Text>
  </View>;
}

const styles = StyleSheet.create({
  box: { padding: 16, borderRadius: 12, backgroundColor: colors.errorSurface, borderLeftWidth: 4, borderLeftColor: colors.error },
  text: { color: colors.error, fontSize: 15, lineHeight: 23 },
  success: { backgroundColor: colors.successSurface, borderLeftColor: colors.success },
  successText: { color: colors.success },
});
