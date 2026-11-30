import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LoadingScreen } from '@/components/LoadingScreen';
import { COMPANY_NAME } from '@/config/company';
import { colors } from '@/config/theme';
import { AuthProvider, useAuth } from '@/lib/auth';

function RootNavigator() {
  const { session, profile, isLoading, error } = useAuth();
  if (isLoading) return <LoadingScreen />;
  return <Stack screenOptions={{ title: COMPANY_NAME, headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="index" />
    <Stack.Protected guard={!session && !error}><Stack.Screen name="(auth)" /></Stack.Protected>
    <Stack.Protected guard={Boolean(error)}><Stack.Screen name="access" /></Stack.Protected>
    <Stack.Protected guard={Boolean(session && profile?.active && profile?.role === 'owner')}><Stack.Screen name="(owner)" /></Stack.Protected>
    <Stack.Protected guard={Boolean(session && profile?.active && profile?.role === 'employee')}><Stack.Screen name="(employee)" /></Stack.Protected>
    <Stack.Screen name="+not-found" />
  </Stack>;
}

export default function AppNavigator() {
  return <SafeAreaProvider><AuthProvider><StatusBar style="dark" /><RootNavigator /></AuthProvider></SafeAreaProvider>;
}
