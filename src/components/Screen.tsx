import type { PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors } from '@/config/theme';

type Props = PropsWithChildren<{ title: string; description: string; eyebrow?: string }>;

export function Screen({ title, description, eyebrow, children }: Props) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.content}>
            <View style={styles.brand} accessibilityElementsHidden>
              <Text style={styles.brandText}>⚡︎</Text>
            </View>
            {eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}
            <Text role="heading" style={styles.title}>{title}</Text>
            <Text style={styles.description}>{description}</Text>
            <View style={styles.card}>{children}</View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  content: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 12 },
  brand: { width: 56, height: 56, borderRadius: 14, backgroundColor: colors.primary, borderBottomWidth: 4, borderBottomColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  brandText: { color: colors.accent, fontSize: 32, fontWeight: '700' },
  eyebrow: { color: colors.primary, fontSize: 12, letterSpacing: 2, fontWeight: '700' },
  title: { color: colors.text, fontSize: 30, lineHeight: 38, fontWeight: '700' },
  description: { color: colors.muted, fontSize: 16, lineHeight: 24 },
  card: { padding: 24, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderTopWidth: 4, borderTopColor: colors.accent, gap: 18, marginTop: 16 },
});
