import { View } from 'react-native';
import { Button } from '@/components/Button';
import { DeferredFeature } from '@/components/DeferredFeature';
import { Feedback } from '@/components/owner/Feedback';
import type { ShiftRouteMapProps } from './ShiftRouteMap.types';

const loadMap = () => import('./LeafletShiftRoute.web');
export function ShiftRouteMap(props: ShiftRouteMapProps) {
  return <DeferredFeature load={loadMap} featureProps={props} fallback={(retry) => <View style={{ gap: 8 }}>
    <Feedback message="The route map could not be loaded." />
    <Button compact secondary label="Retry map" onPress={retry} />
  </View>} />;
}
