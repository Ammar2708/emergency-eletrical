import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { WorkspaceTabs } from '@/components/WorkspaceTabs';
import { AttendanceProvider } from '@/lib/AttendanceProvider';
import { PhotoQueueProvider } from '@/lib/PhotoQueueProvider';
import { COMPANY_NAME } from '@/config/company';
import { colors } from '@/config/theme';

export default function EmployeeLayout() {
  // The root Stack.Protected guards every screen in this group.
  return <AttendanceProvider><PhotoQueueProvider><View style={{ flex: 1, backgroundColor: colors.background }}>
    <StatusBar style="light" />
    <WorkspaceHeader role="employee" />
    <WorkspaceTabs items={[
      { title: 'Attendance', path: '/employee', selected: (path) => path === '/employee' },
      { title: 'My tasks', path: '/my-tasks', selected: (path) => path.startsWith('/my-tasks') },
      { title: 'My hours', path: '/my-hours', selected: (path) => path === '/my-hours' },
    ]} />
    <Stack screenOptions={{ title: COMPANY_NAME, headerShown: false }} />
  </View></PhotoQueueProvider></AttendanceProvider>;
}
