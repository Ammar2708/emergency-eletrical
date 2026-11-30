export type CreateEmployeeInput = { email: string; password: string; full_name: string; phone: string };
export type AddressSuggestion = { id: string; address: string; lat: number; lng: number };
export type AddressAutocompleteResult = { suggestions: AddressSuggestion[] };
export type AddressSearchSuggestion = { label: string; lat: number; lng: number; source?: 'google' };
export type GeocoderProvider = 'photon' | 'openrouteservice' | 'mygeocode';
export type AddressSearchResult = { suggestions: AddressSearchSuggestion[]; provider: GeocoderProvider };
export type GoogleAddressPrediction = { label: string; place_id: string; selection: string };
export type AddressLookupResult = AddressSearchResult | { suggestions: GoogleAddressPrediction[]; provider: 'google' };
export type AddressResolveResult =
  | { provider: 'google'; resolved: AddressSearchSuggestion }
  | AddressSearchResult;
export type CreateEmployeeResult = { employee_id: string };
export type RemoveEmployeeInput = { employee_id: string };
export type RemoveEmployeeResult = { employee_id: string; active: false; revoked_sessions: number };
export type ResetEmployeePasswordInput = { employee_id: string; new_password: string };
export type ResetEmployeePasswordResult = { employee_id: string; revoked_sessions: number };
// device_id is the UUID primary key devices.id, not the hardware device_id field.
export type SignoutDeviceInput = { device_id: string };
export type SignoutDeviceResult = {
  device_id: string;
  employee_id: string;
  revoked_sessions: number;
  scope: 'employee_all_sessions';
};
export type TravelTimeInput = { dest_lat: number; dest_lng: number; traffic?: boolean };
export type TravelTimeEmployee = {
  employee_id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  lat: number;
  lng: number;
  last_location_at: string;
  location_age_seconds: number;
  straight_line_distance_meters: number;
  distance_meters: number;
  duration_seconds: number;
  estimated: boolean;
  routing_source: 'google' | 'openrouteservice' | 'osrm' | 'estimated';
  estimate_reason?: 'provider_not_configured' | 'routing_unavailable' | 'routing_timeout';
};
export type TravelTimeResult = {
  destination: { lat: number; lng: number };
  generated_at: string;
  employees: TravelTimeEmployee[];
};
