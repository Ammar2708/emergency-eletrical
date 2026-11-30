import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { FormField } from '@/components/owner/FormField';
import { colors } from '@/config/theme';
import { generateStrongPassword } from '@/lib/employeeForms';

type Props = {
  value: string; onChangeText: (value: string) => void; label?: string; error?: string;
  disabled?: boolean; readOnly?: boolean; onGeneratingChange?: (generating: boolean) => void;
};
export function PasswordField({ value, onChangeText, label = 'Password', error, disabled = false, readOnly = false, onGeneratingChange }: Props) {
  const [visible, setVisible] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const inFlight = useRef(false);
  async function generate() {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    setGenerating(true);
    setGenerationError(null);
    onGeneratingChange?.(true);
    try {
      onChangeText(await generateStrongPassword());
      setVisible(true);
    } catch {
      setGenerationError('A password could not be generated. Enter a strong password instead.');
    } finally {
      inFlight.current = false;
      setGenerating(false);
      onGeneratingChange?.(false);
    }
  }
  return <View style={styles.container}>
    <FormField label={label} value={value} onChangeText={onChangeText} secureTextEntry={!visible}
      editable={!disabled && !generating && !readOnly} autoCapitalize="none" autoCorrect={false}
      autoComplete="new-password" textContentType="newPassword" maxLength={72} error={error} />
    <View style={styles.controls}>
      <Button compact secondary label={visible ? 'Hide password' : 'Show password'} disabled={disabled || generating} onPress={() => setVisible((previous) => !previous)} />
      {!readOnly && <Button compact secondary label="Generate strong password" loadingLabel="Generating…" loading={generating} disabled={disabled} onPress={() => void generate()} />}
    </View>
    {generationError && <Text role="alert" style={styles.error}>{generationError}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  container: { gap: 10 },
  controls: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
});
