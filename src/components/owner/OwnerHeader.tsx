import { View } from 'react-native';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { WorkspaceTabs } from '@/components/WorkspaceTabs';

export function OwnerHeader() {
  return <View>
    <WorkspaceHeader role="owner" />
    <WorkspaceTabs items={[
      { title: 'Employees', path: '/owner', selected: (path) => path === '/owner' || path.startsWith('/employees') },
      { title: 'Attendance', path: '/attendance', selected: (path) => path === '/attendance' },
      { title: 'Tasks', path: '/tasks', selected: (path) => path.startsWith('/tasks') },
      { title: 'Reports', path: '/reports', selected: (path) => path === '/reports' || path === '/settings' },
    ]} />
  </View>;
}
