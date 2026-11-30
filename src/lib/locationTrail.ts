import { LOCATION_INTERVAL_MS, LOCATION_MAX_ACCURACY_METERS, LOCATION_MAX_SPEED_MPS, LOCATION_MIN_INTERVAL_MS,
  LOCATION_MOVEMENT_METERS, LOCATION_QUEUE_LIMIT } from '../config/locationTrail';
import type { Coordinates, LocationSample, RouteQuality } from '@/types/attendance';

export function distanceMeters(a: Coordinates, b: Coordinates) {
  const radians = Math.PI / 180;
  const lat = (b.lat - a.lat) * radians;
  const lng = (b.lng - a.lng) * radians;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(lng / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function accurateLocation(sample: LocationSample): sample is LocationSample & { accuracy_m: number } {
  return sample.accuracy_m !== null && Number.isFinite(sample.accuracy_m) &&
    sample.accuracy_m >= 0 && sample.accuracy_m <= LOCATION_MAX_ACCURACY_METERS;
}

function shiftRadius(...accuracies: number[]) {
  return Math.max(LOCATION_MOVEMENT_METERS, ...accuracies.map((accuracy) => 2 * accuracy));
}

export function locationDecision(last: LocationSample | undefined, sample: LocationSample, suspect?: LocationSample): {
  point?: LocationSample; suspect?: LocationSample; confirmation?: LocationSample;
} {
  const time = Date.parse(sample.captured_at);
  if (!accurateLocation(sample) || !Number.isFinite(time) || !Number.isFinite(sample.lat) ||
    !Number.isFinite(sample.lng) || Math.abs(sample.lat) > 90 || Math.abs(sample.lng) > 180) return {};
  if (!last) return { point: sample };
  const lastTime = Date.parse(last.captured_at);
  const elapsed = time - lastTime;
  if (elapsed <= 0) return { suspect };
  if (!accurateLocation(last)) return elapsed >= LOCATION_MIN_INTERVAL_MS ? { point: sample } : {};
  const distance = distanceMeters(last, sample);
  const moved = distance > shiftRadius(sample.accuracy_m);
  if (moved && distance > LOCATION_MAX_SPEED_MPS * elapsed / 1000) {
    const suspectTime = suspect ? Date.parse(suspect.captured_at) : 0;
    const confirmed = suspect && accurateLocation(suspect) && suspectTime > lastTime &&
      time - suspectTime > 0 && time - suspectTime <= LOCATION_INTERVAL_MS &&
      distanceMeters(suspect, sample) <= shiftRadius(suspect.accuracy_m, sample.accuracy_m);
    if (confirmed && elapsed >= LOCATION_MIN_INTERVAL_MS) return { point: sample, confirmation: suspect };
    return { suspect: sample };
  }
  if (elapsed < LOCATION_MIN_INTERVAL_MS) return {};
  if (moved) return { point: sample };
  if (elapsed >= LOCATION_INTERVAL_MS) return { point: { ...sample, lat: last.lat, lng: last.lng } };
  return {};
}

// Move only the drawn interior vertices, and only within a small radius.
export function smoothTrail(points: Coordinates[]) {
  return points.map((point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (!before || !after || Math.abs(before.lng - point.lng) >= 180 || Math.abs(after.lng - point.lng) >= 180) return point;
    const lat = (before.lat + after.lat - 2 * point.lat) * 0.15;
    const lng = (before.lng + after.lng - 2 * point.lng) * 0.15;
    const offset = distanceMeters(point, { lat: point.lat + lat, lng: point.lng + lng });
    const scale = offset > 10 ? 10 / offset : 1;
    return { lat: point.lat + lat * scale, lng: point.lng + lng * scale };
  });
}

export function routeDistance(quality: RouteQuality) {
  const count = quality.low_accuracy_count;
  return `Distance (approximate) ${(quality.distance_meters / 1000).toFixed(2)} km · ${count} low-accuracy ${count === 1 ? 'point' : 'points'} excluded`;
}

export function enqueueLocation<T extends LocationSample>(queue: T[], point: T) {
  return [...queue, point].slice(-LOCATION_QUEUE_LIMIT);
}

export type LocationWrite = 'saved' | 'duplicate' | 'ignored' | 'closed' | 'invalid' | 'retry';

export async function drainLocationQueue<T>(
  queue: T[], send: (point: T) => Promise<LocationWrite>, persist: () => Promise<void>, active: () => boolean,
) {
  let invalid = false;
  while (queue.length && active()) {
    const result = await send(queue[0]);
    if (result === 'closed' || result === 'retry') return { result, invalid };
    invalid ||= result === 'invalid';
    queue.shift();
    await persist();
  }
  return { result: 'done' as const, invalid };
}
