import { SafeError } from '@/lib/SafeError';
import { COMPANY_NAME } from '@/config/company';
import type { LocationSample } from '@/types/attendance';

export const LOCATION_HELP = `Enable Location Services on your phone and allow location for ${COMPANY_NAME} in app settings, then try again.`;

export async function currentLocation(requestPermission: boolean, highestAccuracy = false): Promise<LocationSample> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const Location = await import('expo-location');
        const permission = requestPermission ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
        if (!permission.granted) throw new SafeError(`Location permission is required. ${LOCATION_HELP}`);
        if (!await Location.hasServicesEnabledAsync()) throw new SafeError(`Location Services are off. ${LOCATION_HELP}`);
        const position = await Location.getCurrentPositionAsync({
          accuracy: highestAccuracy ? Location.Accuracy.BestForNavigation : Location.Accuracy.High,
        });
        return { lat: position.coords.latitude, lng: position.coords.longitude, accuracy_m: position.coords.accuracy, captured_at: new Date(position.timestamp).toISOString() };
      })(),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new SafeError(`GPS timed out. Move to an open area and try again. ${LOCATION_HELP}`)), 20000); }),
    ]);
  } catch (error) {
    if (error instanceof SafeError && error.message.includes(LOCATION_HELP)) throw error;
    throw new SafeError(`Could not get your GPS location. Move to an open area and try again. ${LOCATION_HELP}`);
  } finally { clearTimeout(timeout); }
}
