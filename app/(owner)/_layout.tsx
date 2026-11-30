import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { OwnerHeader } from '@/components/owner/OwnerHeader';
import { COMPANY_NAME } from '@/config/company';
import { colors } from '@/config/theme';

export default function OwnerLayout() {
  // The root Stack.Protected guards every screen in this group.
  return <View style={{ flex: 1, backgroundColor: colors.background }}>
    <StatusBar style="light" />
    <OwnerHeader />
    <Stack screenOptions={{ title: COMPANY_NAME, headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
  </View>;
}
