import { Text, View } from 'react-native';
import { fieldStyles } from '@/components/owner/FormField';
import { colors } from '@/config/theme';
import type { DateFieldProps } from './DateField.types';
export function DateField({ label, value, onChange, disabled }: DateFieldProps) {
  return <View style={fieldStyles.field}>
    <Text style={fieldStyles.label}>{label}</Text>
    <input type="date" aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}
      style={{ width: '100%', minWidth: 0, minHeight: 52, boxSizing: 'border-box', padding: '12px 14px', border: `1px solid ${colors.border}`, borderRadius: 12, backgroundColor: colors.surface, color: colors.text, font: 'inherit', fontSize: 16 }} />
  </View>;
}
