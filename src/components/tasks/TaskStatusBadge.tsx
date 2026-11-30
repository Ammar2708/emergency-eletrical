import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/config/theme';
import { TASK_LABELS } from '@/lib/taskForms';
import type { TaskStatus } from '@/types/tasks';

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <View style={[styles.badge, status === 'completed' && styles.completed, status === 'in_progress' && styles.progress]}>
    <Text style={styles.text}>{TASK_LABELS[status]}</Text>
  </View>;
}
const styles = StyleSheet.create({
  badge: { alignSelf: 'flex-start', backgroundColor: colors.mutedSurface, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20 },
  completed: { backgroundColor: colors.successSurface },
  progress: { backgroundColor: colors.accentSurface },
  text: { fontSize: 14, color: colors.primary, fontWeight: '700' },
});
