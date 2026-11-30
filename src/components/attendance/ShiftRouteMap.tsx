import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { colors } from '@/config/theme';
import type { Coordinates } from '@/types/attendance';
import type { ShiftRouteMapProps } from './ShiftRouteMap.types';

export function ShiftRouteMap({ segments, lowAccuracy, start, end }: ShiftRouteMapProps) {
  const [width, setWidth] = useState(0);
  const height = 220;
  const padding = 16;
  const project = (point: Coordinates) => ({
    x: (((point.lng - start.lng + 540) % 360) - 180) * Math.max(0.01, Math.cos(start.lat * Math.PI / 180)),
    y: start.lat - point.lat,
  });
  const bounds = [start, ...(end ? [end] : []), ...lowAccuracy, ...segments.flat()].reduce((box, point) => {
    const { x, y } = project(point);
    return { left: Math.min(box.left, x), right: Math.max(box.right, x), top: Math.min(box.top, y), bottom: Math.max(box.bottom, y) };
  }, { left: 0, right: 0, top: 0, bottom: 0 });
  const scale = Math.max(0, Math.min((width - 2 * padding) / Math.max(0.00001, bounds.right - bounds.left),
    (height - 2 * padding) / Math.max(0.00001, bounds.bottom - bounds.top)));
  const screen = (point: Coordinates) => {
    const { x, y } = project(point);
    return { x: width / 2 + (x - (bounds.left + bounds.right) / 2) * scale,
      y: height / 2 + (y - (bounds.top + bounds.bottom) / 2) * scale };
  };
  function marker(point: Coordinates, key: string, radius: number, color: string, label?: string) {
    const { x, y } = screen(point);
    return <View key={key} accessible={Boolean(label)} accessibilityLabel={label}
      style={{ position: 'absolute', left: x - radius, top: y - radius, width: 2 * radius, height: 2 * radius,
        borderRadius: radius, backgroundColor: color }} />;
  }
  return <View accessibilityLabel="Shift route diagram" style={styles.frame}
    onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {width > 0 && <>
      {segments.flatMap((segment, index) => segment.slice(1).map((point, i) => {
        const a = screen(segment[i]);
        const b = screen(point);
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        return <View key={`${index}-${i}`} style={{ position: 'absolute', left: (a.x + b.x - length) / 2,
          top: (a.y + b.y) / 2, width: length, height: 2, backgroundColor: '#1659a5',
          transform: [{ rotate: `${Math.atan2(b.y - a.y, b.x - a.x)}rad` }] }} />;
      }))}
      {segments.map((segment, index) => segment.length === 1 ? marker(segment[0], `route-${index}`, 3, '#1659a5') : null)}
      {lowAccuracy.map((point, index) => marker(point, `low-${index}`, 3, '#697384'))}
      {end && marker(end, 'end', 8, '#a62938', 'Clock-out')}
      {marker(start, 'start', 5, '#175f43', 'Clock-in')}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  frame: { height: 220, backgroundColor: colors.mutedSurface, borderRadius: 12, overflow: 'hidden' },
});
