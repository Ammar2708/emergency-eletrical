import type { PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '@/config/theme';
import { usePullRefresh } from '@/lib/usePullRefresh';

export function PageHeading({ title, subtitle, onBack, disabled = false, backLabel = 'Employees' }: { title: string; subtitle: string; onBack?: () => void; disabled?: boolean; backLabel?: string }) {
  return <View style={ownerStyles.heading}>
    {onBack && <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${backLabel.toLowerCase()}`} accessibilityState={{ disabled }} disabled={disabled} onPress={onBack} style={ownerStyles.back}>
      <Text style={ownerStyles.backText}>‹ {backLabel}</Text>
    </Pressable>}
    <Text role="heading" style={ownerStyles.title}>{title}</Text>
    <Text style={ownerStyles.subtitle}>{subtitle}</Text>
  </View>;
}

type Props = PropsWithChildren<{
  title: string; subtitle: string; onBack?: () => void; busy?: boolean; backLabel?: string;
  onRefresh?: () => void; refreshing?: boolean;
}>;

export function OwnerPage({ title, subtitle, children, onBack, busy = false, onRefresh, refreshing = false, backLabel }: Props) {
  const pull = usePullRefresh(() => onRefresh?.(), refreshing || busy);
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={ownerStyles.safe}>
      <KeyboardAvoidingView style={ownerStyles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ownerStyles.content}
          onScroll={pull.onScroll} scrollEventThrottle={16} {...(onRefresh ? pull.touchProps : {})}
          refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} enabled={!busy} tintColor={colors.primary} colors={[colors.primary]} /> : undefined}>
          {pull.pullDistance > 0 && <Text role="status" style={ownerStyles.subtitle}>{pull.pullDistance >= 70 ? 'Release to refresh' : 'Pull to refresh'}</Text>}
          <PageHeading title={title} subtitle={subtitle} onBack={onBack} disabled={busy} backLabel={backLabel} />
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const ownerStyles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 1040, alignSelf: 'center', padding: 20, paddingBottom: 40, gap: 20, flexGrow: 1 },
  heading: { gap: 8 },
  title: { color: colors.text, fontSize: 28, lineHeight: 35, fontWeight: '700' },
  subtitle: { color: colors.muted, fontSize: 15, lineHeight: 23 },
  back: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingRight: 20, marginBottom: 4 },
  backText: { color: colors.primary, fontSize: 16, fontWeight: '600' },
  card: { padding: 22, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 18 },
  sectionTitle: { color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  empty: { padding: 28, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', gap: 10 },
});
