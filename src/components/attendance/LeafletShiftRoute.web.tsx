import { useEffect, useRef } from 'react';
import { circleMarker, featureGroup, map, polyline, tileLayer, type LatLngTuple } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { ShiftRouteMapProps } from './ShiftRouteMap.types';

export default function LeafletShiftRoute({ segments, lowAccuracy, start, end }: ShiftRouteMapProps) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!element.current) return;
    const instance = map(element.current, { scrollWheelZoom: false });
    tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(instance);
    const route = featureGroup().addTo(instance);
    for (const segment of segments) {
      const coordinates = segment.map(({ lat, lng }): LatLngTuple => [lat, lng]);
      if (coordinates.length > 1) polyline(coordinates, { color: '#1659a5' }).addTo(route);
      else if (coordinates[0]) circleMarker(coordinates[0], { radius: 3, color: '#1659a5' }).addTo(route);
    }
    for (const point of lowAccuracy) {
      circleMarker([point.lat, point.lng], { radius: 3, stroke: false, fillColor: '#697384', fillOpacity: 0.85 })
        .addTo(route).bindTooltip('Low accuracy');
    }
    if (end) circleMarker([end.lat, end.lng], { radius: 10, color: '#a62938', fillOpacity: 0.9 }).addTo(route).bindTooltip('Clock-out');
    circleMarker([start.lat, start.lng], { radius: 6, color: '#175f43', fillOpacity: 0.95 }).addTo(route).bindTooltip('Clock-in');
    instance.fitBounds(route.getBounds(), { padding: [28, 28], maxZoom: 16 });
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(element.current);
    return () => { resize.disconnect(); instance.remove(); };
  }, [segments, lowAccuracy, start, end]);
  return <div ref={element} aria-label="Map of shift locations" role="region" style={{ height: 340, width: '100%', position: 'relative', zIndex: 0 }} />;
}
