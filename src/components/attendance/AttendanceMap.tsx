import { Text, View } from 'react-native';
import { ownerStyles } from '@/components/owner/OwnerPage';
import type { AttendanceMapProps } from './AttendanceMap.types';

export function AttendanceMap(_props: AttendanceMapProps) {
  return <View style={ownerStyles.card}><Text style={ownerStyles.subtitle}>Locations are listed below with Google Maps links.</Text></View>;
}
