import { Text, View } from 'react-native';
import { ownerStyles } from '@/components/owner/OwnerPage';
import type { AttendanceMapProps } from './AttendanceMap.types';

export function AttendanceMap(_props: AttendanceMapProps) {
  return <View style={ownerStyles.card}><Text style={ownerStyles.sectionTitle}>Employee locations</Text>
    <Text style={ownerStyles.subtitle}>Use the live list below to open each location in Google Maps.</Text>
  </View>;
}
