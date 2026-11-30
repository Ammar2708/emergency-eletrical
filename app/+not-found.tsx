import { Redirect, usePathname, useRouter } from 'expo-router';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';

export default function NotFound() {
  const router = useRouter();
  const path = usePathname();
  if (path.startsWith('/employee-settings/')) return <Redirect href="/" />;
  return (
    <Screen title="Page not found" description="This page is unavailable.">
      <Button label="Go to workspace" onPress={() => router.replace('/')} />
    </Screen>
  );
}
