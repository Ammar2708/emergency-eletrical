import type { PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { colors } from '@/config/theme';

type Props = PropsWithChildren<{
  visible: boolean; title: string; description: string; confirmLabel: string;
  onConfirm: () => void; onClose: () => void; loading?: boolean; disabled?: boolean;
  confirmDisabled?: boolean;
  destructive?: boolean; error?: string | null;
}>;
export function ActionDialog({ visible, title, description, confirmLabel, children, onConfirm, onClose, loading = false, disabled = false, confirmDisabled = false, destructive = false, error }: Props) {
  if (!visible) return null;
  return <Modal transparent visible={visible} animationType="fade" onRequestClose={() => { if (!loading && !disabled) onClose(); }}>
    <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View role="dialog" accessibilityLabel={title} accessibilityViewIsModal style={styles.dialog}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text role="heading" style={styles.title}>{title}</Text>
          <Text style={styles.description}>{description}</Text>
          {children}
          {error && <Feedback message={error} />}
          <Button label={confirmLabel} loadingLabel="Please wait…" loading={loading} disabled={disabled || confirmDisabled} danger={destructive} onPress={onConfirm} />
          <Button secondary label="Cancel" disabled={loading || disabled} onPress={onClose} />
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', alignItems: 'center', padding: 20 },
  dialog: { width: '100%', maxWidth: 480, maxHeight: '90%', backgroundColor: colors.surface, borderRadius: 20, borderTopWidth: 4, borderTopColor: colors.accent, overflow: 'hidden' },
  content: { padding: 24, gap: 18 },
  title: { color: colors.text, fontSize: 22, lineHeight: 29, fontWeight: '700' },
  description: { color: colors.muted, fontSize: 15, lineHeight: 23 },
});
