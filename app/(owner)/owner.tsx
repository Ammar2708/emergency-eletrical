import { useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { AppVersion } from '@/components/AppVersion';
import { EmployeeStatusBadge } from '@/components/owner/EmployeeStatusBadge';
import { Feedback } from '@/components/owner/Feedback';
import { ownerStyles, PageHeading } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { getEmployees, type EmployeeSummary } from '@/lib/employees';
import { useOwnerResource } from '@/lib/useOwnerResource';
import { usePullRefresh } from '@/lib/usePullRefresh';

function EmployeeCard({ employee, onPress }: { employee: EmployeeSummary; onPress: () => void }) {
  const name = employee.full_name || employee.email || 'Unnamed employee';
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return <Pressable accessibilityRole="button" accessibilityLabel={`View employee ${name}`} onPress={onPress}
    style={({ pressed }) => [styles.employee, pressed && styles.pressed]}>
    <View style={styles.employeeTop}>
      <View style={styles.avatar}><Text style={styles.initials}>{initials}</Text></View>
      <Text style={styles.employeeName}>{name}</Text>
      <EmployeeStatusBadge status={employee.status} />
    </View>
    <View style={styles.contact}>
      <Text style={styles.contactText}>{employee.phone || 'No phone number'}</Text>
      <Text style={styles.contactText}>{employee.email || 'No email address'}</Text>
    </View>
    <View style={styles.employeeBottom}>
      <Text style={styles.deviceCount}>{employee.active_device_count === null ? 'Device count unavailable'
        : `${employee.active_device_count} active ${employee.active_device_count === 1 ? 'device' : 'devices'}`}</Text>
      <Text style={styles.viewDetails}>View details ›</Text>
    </View>
  </Pressable>;
}

export default function OwnerHome() {
  const router = useRouter();
  const params = useLocalSearchParams<{ filter?: string }>();
  const filter = params.filter === 'disabled' ? 'disabled' : 'active';
  const [search, setSearch] = useState('');
  const resource = useOwnerResource('employees', getEmployees);
  const wide = useWindowDimensions().width >= 700;
  const employees = resource.data ?? [];
  const deviceWarning = employees.find((employee) => employee.deviceWarning)?.deviceWarning;
  const refresh = () => { if (!resource.loading && !resource.refreshing) void resource.reload(true); };
  const pull = usePullRefresh(refresh, resource.refreshing || resource.loading);
  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase();
    const digits = text.replace(/\D/g, '');
    return (resource.data ?? []).filter((employee) => {
      if (employee.active !== (filter === 'active')) return false;
      return !text || [employee.full_name, employee.phone, employee.email].some((value) => value?.toLowerCase().includes(text))
        || Boolean(digits && employee.phone?.replace(/\D/g, '').includes(digits));
    });
  }, [resource.data, filter, search]);

  return <SafeAreaView edges={['bottom', 'left', 'right']} style={ownerStyles.safe}>
    <FlatList data={filtered} keyExtractor={(employee) => employee.id}
      contentContainerStyle={[ownerStyles.content, styles.listContent]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      onScroll={pull.onScroll} scrollEventThrottle={16} {...pull.touchProps}
      refreshControl={<RefreshControl refreshing={resource.refreshing} onRefresh={refresh} enabled={!resource.loading} tintColor={colors.primary} colors={[colors.primary]} />}
      ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
      ListHeaderComponent={<View style={styles.toolbar}>
        {pull.pullDistance > 0 && <Text role="status" style={ownerStyles.subtitle}>{pull.pullDistance >= 70 ? 'Release to refresh' : 'Pull to refresh'}</Text>}
        <View style={[styles.titleRow, !wide && styles.stacked]}>
          <PageHeading title="Employees" subtitle="Manage your team and their device access." />
          <Button label="Add employee" onPress={() => router.push('/(owner)/employees/add')} />
        </View>
        <TextInput accessibilityLabel="Search employees" value={search} onChangeText={setSearch}
          placeholder="Search name, phone or email" placeholderTextColor={colors.muted}
          autoCapitalize="none" autoCorrect={false} style={styles.search} />
        <View style={ownerStyles.row}>
          <View role="tablist" accessibilityLabel="Employee status filter" style={styles.filters}>
            {(['active', 'disabled'] as const).map((value) => <Pressable key={value} accessibilityRole="tab"
              accessibilityLabel={value === 'active' ? 'Active' : 'Disabled'} accessibilityState={{ selected: filter === value }} aria-selected={filter === value}
              onPress={() => router.setParams({ filter: value })} style={[styles.filter, filter === value && styles.selectedFilter]}>
              <Text style={[styles.filterText, filter === value && styles.selectedFilterText]}>
                {value === 'active' ? 'Active' : 'Disabled'} ({employees.filter((employee) => employee.active === (value === 'active')).length})
              </Text>
            </Pressable>)}
          </View>
          <Button compact secondary label="Refresh" accessibilityLabel="Refresh employees" loading={resource.refreshing} loadingLabel="Refreshing…"
            disabled={resource.loading} onPress={refresh} />
        </View>
        {resource.error && <Feedback message={resource.error} />}
        {deviceWarning && <Feedback message={deviceWarning} />}
        {resource.loading && <View style={styles.loading}><ActivityIndicator color={colors.primary} /><Text role="status" style={ownerStyles.subtitle}>Loading employees…</Text></View>}
        {!resource.loading && <Text style={styles.resultCount}>{filtered.length} {filtered.length === 1 ? 'employee' : 'employees'}</Text>}
      </View>}
      ListEmptyComponent={!resource.loading ? <View style={ownerStyles.empty}>
        <Text role="heading" style={ownerStyles.sectionTitle}>{resource.error ? 'Unable to load employees' : search.trim() ? 'No employees match your search' : filter === 'disabled' ? 'No disabled employees' : 'No active employees yet'}</Text>
        <Text style={ownerStyles.subtitle}>{resource.error ? 'Refresh to try again.' : search.trim() ? 'Try a different name, phone number or email.' : filter === 'disabled' ? 'Removed employees will stay here with their history.' : 'Add your first employee to get started.'}</Text>
        {Boolean(search.trim()) && <Button compact secondary label="Clear search" onPress={() => setSearch('')} />}
      </View> : undefined}
      renderItem={({ item }) => <EmployeeCard employee={item} onPress={() => router.push({ pathname: '/(owner)/employees/[employeeId]', params: { employeeId: item.id } })} />}
      ListFooterComponent={AppVersion}
    />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  listContent: { gap: 0 },
  toolbar: { gap: 18, marginBottom: 20 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 20 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  search: { minHeight: 54, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 14, color: colors.text, fontSize: 16 },
  filters: { flexDirection: 'row', backgroundColor: colors.mutedSurface, padding: 4, borderRadius: 12, gap: 4 },
  filter: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 15, paddingVertical: 10, borderRadius: 9 },
  selectedFilter: { backgroundColor: colors.primary },
  filterText: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  selectedFilterText: { color: colors.onPrimary },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  resultCount: { color: colors.muted, fontSize: 13, marginBottom: 4 },
  employee: { borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 20, gap: 15, backgroundColor: colors.surface },
  pressed: { backgroundColor: colors.accentSurface },
  employeeTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.accentSurface, alignItems: 'center', justifyContent: 'center' },
  initials: { color: colors.primary, fontSize: 14, fontWeight: '700' },
  employeeName: { color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '700', flex: 1 },
  contact: { gap: 5 },
  contactText: { color: colors.muted, fontSize: 15, lineHeight: 22, flexShrink: 1 },
  employeeBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
  deviceCount: { color: colors.muted, fontSize: 13 },
  viewDetails: { color: colors.primary, fontSize: 14, fontWeight: '600' },
});
