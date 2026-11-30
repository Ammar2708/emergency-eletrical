import { Stack } from 'expo-router';
import { COMPANY_NAME } from '@/config/company';

export default function AuthLayout() {
  return <Stack screenOptions={{ title: COMPANY_NAME, headerShown: false }} />;
}
