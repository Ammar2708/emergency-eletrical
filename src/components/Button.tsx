import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { colors } from '@/config/theme';

type Props = {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  secondary?: boolean;
  danger?: boolean;
  compact?: boolean;
  accessibilityLabel?: string;
  loadingLabel?: string;
};

export function Button({ label, onPress, loading = false, disabled = false, secondary = false, danger = false, compact = false, accessibilityLabel, loadingLabel }: Props) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [styles.button, secondary && styles.secondary, danger && styles.danger, compact && styles.compact, (disabled || loading || pressed) && styles.dimmed]}
    >
      {loading && <ActivityIndicator color={secondary && !danger ? colors.primary : colors.onPrimary} />}
      <Text style={[styles.label, secondary && !danger && styles.secondaryLabel, compact && styles.compactLabel]}>{loading ? loadingLabel ?? label : label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 56, paddingHorizontal: 18, paddingVertical: 16, borderRadius: 12, borderBottomWidth: 3, borderBottomColor: colors.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, flexDirection: 'row', gap: 8 },
  secondary: { backgroundColor: colors.accentSurface },
  danger: { backgroundColor: colors.error, borderBottomColor: colors.error },
  compact: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 10 },
  compactLabel: { fontSize: 14 },
  dimmed: { opacity: 0.6 },
  label: { color: colors.onPrimary, fontSize: 17, fontWeight: '700' },
  secondaryLabel: { color: colors.onAccent },
});
