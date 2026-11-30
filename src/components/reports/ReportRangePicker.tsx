import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { DateField } from '@/components/reports/DateField';
import { colors } from '@/config/theme';
import { presetRange, reportDate, validateReportRange } from '@/lib/reportDates';
import { SafeError } from '@/lib/SafeError';
import type { ReportRange } from '@/types/reports';

type Props = { range: ReportRange; today: string; disabled: boolean; onChange: (range: ReportRange) => void };
export function ReportRangePicker({ range, today, disabled, onChange }: Props) {
  const [preset, setPreset] = useState<'today' | 'week' | 'month' | 'custom'>('today');
  const [start, setStart] = useState(range.start);
  const [end, setEnd] = useState(range.end);
  const [error, setError] = useState<string | null>(null);
  function select(value: typeof preset) {
    setPreset(value); setError(null);
    if (value === 'custom') { setStart(range.start); setEnd(range.end); return; }
    const next = presetRange(value,today); setStart(next.start); setEnd(next.end); onChange(next);
  }
  function apply() {
    try { onChange(validateReportRange({ start, end })); setError(null); }
    catch (error) { setError(error instanceof SafeError ? error.message : 'Check the dates and try again.'); }
  }
  return <View style={ownerStyles.card}>
    <Text role="heading" style={ownerStyles.sectionTitle}>Date range</Text>
    <View role="tablist" accessibilityLabel="Report date presets" style={styles.options}>
      {([{ value:'today',label:'Today' },{ value:'week',label:'This week' },{ value:'month',label:'This month' },{ value:'custom',label:'Custom' }] as const).map(({ value,label }) =>
        <Pressable key={value} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: preset===value, disabled }} aria-selected={preset===value} disabled={disabled} onPress={() => select(value)} style={[styles.option,preset===value && styles.selected,disabled && styles.dim]}>
          <Text style={[styles.text,preset===value && styles.selectedText]}>{label}</Text>
        </Pressable>)}
    </View>
    {preset==='custom' && <>
      <DateField label="Start date" value={start} onChange={setStart} disabled={disabled} />
      <DateField label="End date" value={end} onChange={setEnd} disabled={disabled} />
      {error && <Feedback message={error} />}
      <Button secondary label="Apply dates" disabled={disabled} onPress={apply} />
    </>}
    <Text style={ownerStyles.subtitle}>{reportDate(range.start)} – {reportDate(range.end)} · Asia/Dubai</Text>
    <Text style={ownerStyles.subtitle}>Weeks start on Monday. Week and month presets run through today. Custom ranges include both dates, up to 366 days.</Text>
  </View>;
}
const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.mutedSurface },
  selected: { backgroundColor: colors.primary },
  text: { color: colors.primary, fontWeight: '600', fontSize: 15 },
  selectedText: { color: colors.onPrimary },
  dim: { opacity: 0.6 },
});
