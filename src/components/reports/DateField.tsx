import { FormField } from '@/components/owner/FormField';
import type { DateFieldProps } from './DateField.types';
export function DateField({ label, value, onChange, disabled }: DateFieldProps) {
  return <FormField label={label} value={value} onChangeText={onChange} editable={!disabled} placeholder="YYYY-MM-DD" autoCapitalize="none" autoCorrect={false} maxLength={10} />;
}
