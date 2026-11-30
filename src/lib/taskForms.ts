import { SafeError } from '@/lib/SafeError';
import type { TaskInput, TaskStatus } from '@/types/tasks';

export const TASK_LABELS: Record<TaskStatus, string> = { pending: 'Pending', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' };
export const PHOTO_LONG_SIDE = 1600;
export function coordinates(latText: string, lngText: string) {
  const lat = Number(latText); const lng = Number(lngText);
  if (!latText.trim() || !lngText.trim() || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new SafeError('This destination has invalid coordinates. Choose a different map pin or Maps link.');
  }
  return { lat, lng };
}
export function extractMapsCoordinates(text: string) {
  let url: URL;
  try { url = new URL(text.trim()); } catch { throw new SafeError('Paste a full Google Maps link, starting with https://.'); }
  if (!['https:', 'http:'].includes(url.protocol) || !/^(?:(?:www|maps)\.)?google\.(?:com|ae|co\.uk|com\.au|ca|co\.in)$/.test(url.hostname)) {
    if (['maps.app.goo.gl', 'goo.gl'].includes(url.hostname)) throw new SafeError('This is a short Maps link. Open it and copy the full browser URL with the destination pin.');
    throw new SafeError('Use a full Google Maps link with the destination pin, or choose the destination on the map.');
  }
  let decoded: string;
  try { decoded = decodeURIComponent(url.href); } catch { throw new SafeError('This Maps link is invalid. Copy it again or choose the destination on the map.'); }
  const number = '(-?\\d+(?:\\.\\d+)?)';
  const pin = decoded.match(new RegExp(`!3d${number}!4d${number}`));
  if (pin) return { ...coordinates(pin[1], pin[2]), approximate: false };
  for (const key of ['destination', 'daddr', 'query', 'q', 'll']) {
    const match = url.searchParams.get(key)?.match(new RegExp(`^(?:loc:)?\\s*${number}\\s*,\\s*${number}(?:\\s|$)`));
    if (match) return { ...coordinates(match[1], match[2]), approximate: key === 'll' };
  }
  const view = decoded.match(new RegExp(`@${number},${number}(?:,|/|$)`));
  if (view) return { ...coordinates(view[1], view[2]), approximate: true };
  const path = url.pathname.match(new RegExp(`/(?:search|place)/${number},\\s*${number}(?:/|$)`));
  if (path) return { ...coordinates(path[1], path[2]), approximate: false };
  throw new SafeError('No destination pin found. Copy the full Maps URL with a pin, or choose the destination on the map.');
}
export function taskDestination(lat: string, lng: string, mapsLink = '') {
  if (mapsLink.trim()) return extractMapsCoordinates(mapsLink);
  if (!lat.trim() && !lng.trim()) return null;
  return { ...coordinates(lat, lng), approximate: false };
}
export function validateTask(form: { title: string; description: string; assignedTo: string; address: string; destination: { label: string; lat: number; lng: number } | null }): TaskInput {
  if (!form.title.trim() || form.title.trim().length > 200) throw new SafeError('Enter a task title of 1–200 characters.');
  if (form.description.length > 5000) throw new SafeError('Keep the description under 5000 characters.');
  if (!form.assignedTo) throw new SafeError('Select an active employee.');
  const destination = form.destination;
  if (form.address.trim() && (!destination || destination.label !== form.address ||
    !Number.isFinite(destination.lat) || Math.abs(destination.lat) > 90 ||
    !Number.isFinite(destination.lng) || Math.abs(destination.lng) > 180)) {
    throw new SafeError('Please choose an address from the list');
  }
  if (destination && !form.address.trim()) throw new SafeError('Please choose an address from the list');
  if (form.address.length > 1000) throw new SafeError('Keep the address under 1000 characters.');
  return { title: form.title.trim(), description: form.description.trim() || null, assigned_to: form.assignedTo, dest_address: form.address.trim() || null, dest_lat: destination?.lat ?? null, dest_lng: destination?.lng ?? null };
}
