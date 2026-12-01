import { SafeError } from '@/lib/SafeError';
import type { LocationSample } from '@/types/attendance';

export const LOCATION_HELP = 'On iPhone, enable Settings → Privacy & Security → Location Services → Safari Websites, and allow Location in Safari’s settings for this website. On other browsers, allow Location in this website’s settings. Then try again.';

function requestPosition(geolocation: Geolocation, enableHighAccuracy: boolean, timeout: number) {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy, maximumAge: 0, timeout });
  });
}

function positionErrorCode(error: unknown) {
  return (error as { code?: number } | null)?.code;
}

function locationError(error?: unknown) {
  switch (positionErrorCode(error)) {
    case 1: return new SafeError(`Location permission is required. ${LOCATION_HELP}`);
    case 3: return new SafeError('GPS timed out. Move to an open area and try again.');
    default: return new SafeError('Could not get your GPS location. Check that Location Services are on, move to an open area and try again.');
  }
}

export async function currentLocation(_requestPermission: boolean, retryWithStandardAccuracy = false): Promise<LocationSample> {
  if (!window.isSecureContext) throw new SafeError('Location requires HTTPS (or localhost). Open the secure website and try again.');
  const geolocation = navigator.geolocation;
  if (!geolocation) throw new SafeError('Location is unavailable in this browser. Open the app in a browser that supports location.');

  // Start the first request in the tap handler. The browser handles permission.
  const { coords, timestamp } = await requestPosition(geolocation, true, retryWithStandardAccuracy ? 10_000 : 20_000).catch((error: unknown) => {
    const code = positionErrorCode(error);
    if (!retryWithStandardAccuracy || (code !== 2 && code !== 3)) throw locationError(error);
    return requestPosition(geolocation, false, 10_000).catch((fallbackError: unknown) => { throw locationError(fallbackError); });
  });
  const capturedAt = new Date(timestamp);
  if (!Number.isFinite(capturedAt.getTime()) || !Number.isFinite(coords.latitude) || Math.abs(coords.latitude) > 90 ||
      !Number.isFinite(coords.longitude) || Math.abs(coords.longitude) > 180) {
    throw locationError();
  }
  return { lat: coords.latitude, lng: coords.longitude, accuracy_m: coords.accuracy, captured_at: capturedAt.toISOString() };
}
