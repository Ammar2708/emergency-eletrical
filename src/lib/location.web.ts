import { SafeError } from '@/lib/SafeError';
import type { LocationSample } from '@/types/attendance';

export const LOCATION_HELP = 'On iPhone, enable Settings → Privacy & Security → Location Services → Safari Websites, and allow Location in Safari’s website settings. On Android, allow Location in your browser’s site settings. Then try again.';

// Use the browser API directly: Safari does not consistently implement the Permissions API.
export async function currentLocation(requestPermission: boolean): Promise<LocationSample> {
  if (!window.isSecureContext || !navigator.geolocation) throw new SafeError('Location requires HTTPS (or localhost). Open the secure website and try again.');
  if (!requestPermission) {
    // Only request a new permission from a user action.
    let state: PermissionState | null = null;
    try {
      const permission = await navigator.permissions.query({ name: 'geolocation' });
      state = permission.state;
    } catch {
      // Browsers without permission-query support have already granted access at clock-in.
      // getCurrentPosition still enforces the browser's permission decision.
    }
    if (state !== null && state !== 'granted') throw new SafeError(`Location permission is required. ${LOCATION_HELP}`);
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy, captured_at: new Date(timestamp).toISOString() }),
      (error) => reject(new SafeError(error.code === 1 ? `Location permission is required. ${LOCATION_HELP}` : `Could not get your GPS location. Move to an open area and try again. ${LOCATION_HELP}`)),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  });
}
