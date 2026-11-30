import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { colors } from '@/config/theme';

type Props = TextInputProps & { label: string; error?: string };
export function FormField({ label, error, style, ...props }: Props) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} style={[styles.input, error && styles.invalid, style]} {...props} />
    {error && <Text role="alert" style={styles.error}>{error}</Text>}
  </View>;
}
export const fieldStyles = StyleSheet.create({
  field: { gap: 8 },
  label: { color: colors.text, fontSize: 14, fontWeight: '600' },
  input: { minHeight: 52, paddingHorizontal: 14, paddingVertical: 13, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface, color: colors.text, fontSize: 16 },
  invalid: { borderColor: colors.error },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
});
const styles = fieldStyles;
