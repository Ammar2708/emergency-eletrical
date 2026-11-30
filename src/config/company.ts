import appConfig from '../../app.json';

// Reuse the canonical app name for UI, browser titles, and future PDF reports.
export const COMPANY_NAME = appConfig.expo.name;
export const APP_VERSION = appConfig.expo.version;
export const COMPANY_TIME_ZONE = 'Asia/Dubai';

// Soft focus only: results outside the UAE remain available. Set country to an
// ISO 3166-1 alpha-2 code (for example 'AE') only when a hard filter is wanted.
export const ADDRESS_SEARCH = {
  bias: { lat: 25.2048, lng: 55.2708 },
  country: null as string | null,
};

export const GOOGLE_ROUTING_TRAFFIC = false;
