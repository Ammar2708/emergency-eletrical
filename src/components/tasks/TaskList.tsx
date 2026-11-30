import { useMemo, useState } from 'react';
import { router, type Href } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { FormField } from '@/components/owner/FormField';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge';
import { QueuedPhotos } from '@/components/tasks/QueuedPhotos';
import { colors } from '@/config/theme';
import { getTasks, taskTime } from '@/lib/tasks';
import { TASK_LABELS } from '@/lib/taskForms';
import { useOwnerResource } from '@/lib/useOwnerResource';
import type { TaskStatus } from '@/types/tasks';

export function TaskList({ owner }: { owner: boolean }) {
  const resource = useOwnerResource(owner ? 'owner-tasks' : 'my-tasks', getTasks);
  const [filter, setFilter] = useState<'all' | TaskStatus>('all');
  const [search, setSearch] = useState('');
  const tasks = useMemo(() => {
    const text = search.trim().toLowerCase();
    const order: Record<TaskStatus, number> = { in_progress: 0, pending: 1, completed: 2, cancelled: 3 };
    return (resource.data ?? []).filter((task) => (filter === 'all' || task.status === filter) &&
      (!text || [task.title, task.description, task.dest_address, task.assignee?.full_name].some((value) => value?.toLowerCase().includes(text))))
      .sort((a,b) => order[a.status] - order[b.status] || b.created_at.localeCompare(a.created_at));
  }, [resource.data, search, filter]);
  return <OwnerPage title={owner ? 'Tasks' : 'My tasks'} subtitle={owner ? 'Assign work and follow each job through to completion.' : 'Start a task, record BEFORE and AFTER photos, then complete it.'}
    refreshing={resource.refreshing} onRefresh={() => void resource.reload(true)}>
    {owner && <Button label="Create task" onPress={() => router.push('/tasks/new' as Href)} />}
    {!owner && <QueuedPhotos />}
    <FormField label="Search tasks" placeholder="Search title, description or destination" value={search} onChangeText={setSearch} />
    <View role="tablist" accessibilityLabel="Task status filters" style={styles.filters}>
      {(['all', 'pending', 'in_progress', 'completed', 'cancelled'] as const).map((value) => <Pressable key={value} accessibilityRole="tab" accessibilityLabel={value === 'all' ? 'All tasks' : TASK_LABELS[value]}
        accessibilityState={{ selected: filter === value }} aria-selected={filter === value} onPress={() => setFilter(value)} style={[styles.filter, filter === value && styles.selected]}>
        <Text style={[styles.filterText, filter === value && styles.selectedText]}>{value === 'all' ? 'All' : TASK_LABELS[value]}</Text>
      </Pressable>)}
    </View>
    <Button compact secondary label="Refresh tasks" loading={resource.refreshing} onPress={() => void resource.reload(true)} />
    {resource.loading && !resource.data && <ActivityIndicator accessibilityLabel="Loading tasks" color={colors.primary} />}
    {resource.error && <Feedback message={resource.error} />}
    {resource.data && !tasks.length && <View style={ownerStyles.empty}><Text style={ownerStyles.subtitle}>No tasks match this view.</Text></View>}
    {tasks.map((task) => <Pressable key={task.id} accessibilityRole="button" accessibilityLabel={`View task ${task.title}`} onPress={() => router.push(`${owner ? '/tasks' : '/my-tasks'}/${task.id}` as Href)} style={ownerStyles.card}>
      <View style={ownerStyles.row}><Text style={styles.title}>{task.title}</Text><TaskStatusBadge status={task.status} /></View>
      {owner && <Text style={styles.body}>{task.assignee?.full_name ?? 'Unassigned employee'}</Text>}
      {Boolean(task.dest_address) && <Text style={ownerStyles.subtitle}>{task.dest_address}</Text>}
      <Text style={ownerStyles.subtitle}>Assigned {taskTime(task.assigned_at)}</Text>
      <Text style={styles.open}>View task ›</Text>
    </Pressable>)}
  </OwnerPage>;
}
const styles = StyleSheet.create({
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.mutedSurface },
  selected: { backgroundColor: colors.primary },
  filterText: { fontSize: 14, color: colors.primary, fontWeight: '600' },
  selectedText: { color: colors.onPrimary },
  title: { fontSize: 20, lineHeight: 28, color: colors.primary, fontWeight: '700', flexShrink: 1 },
  body: { fontSize: 16, color: colors.text },
  open: { color: colors.primary, fontSize: 15, fontWeight: '700' },
});
