import type { TravelTimeEmployee, TravelTimeResult } from './contracts.ts';
import { HttpError, type OwnerAction, type OwnerContext } from './auth.ts';
import { GoogleFailure, googleRequest, providerDeadline, PROVIDER_TIMEOUT_MS } from './googleMaps.ts';
import { coordinateInput } from './validation.ts';

type NearbyEmployee = {
  employee_id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  lat: number;
  lng: number;
  updated_at: string;
  distance_meters: number;
};
type Route = Pick<
  TravelTimeEmployee,
  'distance_meters' | 'duration_seconds' | 'estimated' | 'routing_source' | 'estimate_reason'
>;
const PAGE_SIZE = 200;
const ESTIMATED_SPEED_KMH = 40;

function nearbyRows(value: unknown): NearbyEmployee[] {
  if (!Array.isArray(value)) {
    throw new HttpError(500, 'location_lookup_failed', 'Employee locations could not be loaded.');
  }
  return value.map((row: unknown) => {
    const item = row as NearbyEmployee;
    if (
      !item || typeof item.employee_id !== 'string' || !Number.isFinite(item.lat) ||
      Math.abs(item.lat) > 90 ||
      !Number.isFinite(item.lng) || Math.abs(item.lng) > 180 || !Number.isFinite(item.distance_meters) ||
      item.distance_meters < 0 || !Number.isFinite(Date.parse(item.updated_at))
    ) {
      throw new HttpError(500, 'location_lookup_failed', 'Employee locations could not be loaded.');
    }
    return item;
  });
}

async function clockedInEmployees(
  context: OwnerContext,
  lat: number,
  lng: number,
): Promise<NearbyEmployee[]> {
  const eligible: NearbyEmployee[] = [];
  for (let offset = 0;; offset += PAGE_SIZE) {
    const { data, error } = await context.userClient.rpc('nearest_employees', {
      task_lat: lat,
      task_lng: lng,
    })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new HttpError(500, 'location_lookup_failed', 'Employee locations could not be loaded.');
    const nearest = nearbyRows(data);
    if (!nearest.length) break;
    const ids = nearest.map((employee) => employee.employee_id);
    const openIds = new Set<string>();
    // Paginate even if legacy data has multiple open attendance rows per user.
    for (let attendanceOffset = 0;; attendanceOffset += PAGE_SIZE) {
      const attendance = await context.userClient.from('attendance').select('employee_id')
        .in('employee_id', ids).is('clock_out_at', null).range(
          attendanceOffset,
          attendanceOffset + PAGE_SIZE - 1,
        );
      if (attendance.error || !Array.isArray(attendance.data)) {
        throw new HttpError(500, 'attendance_lookup_failed', 'Clocked-in employees could not be checked.');
      }
      for (const row of attendance.data) openIds.add(row.employee_id);
      if (attendance.data.length < PAGE_SIZE) break;
    }
    // Recheck active status after the RPC; a deactivation must not dispatch a user.
    const profiles = await context.userClient.from('profiles').select('id').in('id', ids)
      .eq('role', 'employee').eq('active', true);
    if (profiles.error || !Array.isArray(profiles.data)) {
      throw new HttpError(500, 'employee_lookup_failed', 'Active employees could not be checked.');
    }
    const activeIds = new Set(profiles.data.map((profile) => profile.id));
    eligible.push(
      ...nearest.filter((employee) =>
        openIds.has(employee.employee_id) && activeIds.has(employee.employee_id)
      ),
    );
    if (nearest.length < PAGE_SIZE) break;
  }
  return eligible;
}

function estimate(distance: number, reason: NonNullable<Route['estimate_reason']>): Route {
  return {
    distance_meters: distance,
    duration_seconds: distance / (ESTIMATED_SPEED_KMH * 1000 / 3600),
    estimated: true,
    routing_source: 'estimated',
    estimate_reason: reason,
  };
}

async function routeFor(
  employee: NearbyEmployee,
  lat: number,
  lng: number,
  context: OwnerContext,
  deadline: number,
  traffic: boolean,
  timeoutMs: number,
): Promise<Route> {
  const { runtime } = context;
  const preferred = (runtime.env('ROUTING_PROVIDER') ?? 'openrouteservice').trim().toLowerCase();
  const orsKey = runtime.env('ORS_API_KEY')?.trim();
  const googleKey = runtime.env('GOOGLE_MAPS_API_KEY')?.trim();
  const osrmBase = runtime.env('OSRM_BASE_URL')?.trim();
  let osrmUrl: URL | undefined;
  if (osrmBase) {
    try {
      const base = new URL(osrmBase);
      if (base.protocol === 'https:' && !base.username && !base.password && !base.hash) {
        osrmUrl = new URL(`route/v1/driving/${employee.lng},${employee.lat};${lng},${lat}`, osrmBase.replace(/\/?$/, '/'));
        osrmUrl.search = 'overview=false&steps=false';
      }
    } catch { /* An invalid OSRM URL is unavailable. */ }
  }
  const configured = new Map<string, string | URL | undefined>([['google', googleKey], ['openrouteservice', orsKey], ['osrm', osrmUrl]]);
  // Photon supports address search only. When selected here, use the configured driving providers.
  const order = [...new Set([preferred === 'ors' ? 'openrouteservice' : preferred,
    'openrouteservice', 'google', 'osrm'])].filter((provider) => configured.get(provider));
  let reason: NonNullable<Route['estimate_reason']> = 'provider_not_configured';
  for (const provider of order) {
    const remaining = deadline - runtime.now();
    if (remaining <= 0) return estimate(employee.distance_meters, 'routing_timeout');
    const duration = Math.min(timeoutMs, remaining);
    try {
      if (provider === 'google') return await googleRoute(context, googleKey!, employee, lat, lng, traffic, duration);
      const summary = await providerDeadline(duration, async (signal) => {
        const response = provider === 'osrm'
          ? await runtime.fetch(osrmUrl!, { signal, redirect: 'error' })
          : await runtime.fetch('https://api.heigit.org/openrouteservice/v2/directions/driving-car/json', {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { Authorization: orsKey!, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              coordinates: [[employee.lng, employee.lat], [lng, lat]],
              instructions: false,
              geometry: false,
            }),
          });
        if (!response.ok) throw new Error('Routing unavailable');
        const data = await response.json();
        return provider === 'osrm' ? data.routes?.[0] : data.routes?.[0]?.summary;
      });
      if (!summary || !Number.isFinite(summary.distance) || summary.distance < 0 ||
        !Number.isFinite(summary.duration) || summary.duration < 0) throw new Error('Invalid routing response');
      return { distance_meters: summary.distance, duration_seconds: summary.duration, estimated: false,
        routing_source: provider === 'osrm' ? 'osrm' : 'openrouteservice' };
    } catch (error) {
      reason = error instanceof GoogleFailure && error.reason === 'timeout' ? 'routing_timeout' : 'routing_unavailable';
      if (provider === 'google' && error instanceof GoogleFailure) {
        console.warn('routing_provider', { provider, outcome: error.reason });
      }
    }
  }
  return estimate(employee.distance_meters, reason);
}

function googleRoute(
  context: OwnerContext, key: string, employee: NearbyEmployee, lat: number, lng: number, traffic: boolean, timeoutMs: number,
): Promise<Route> {
  const point = (latitude: number, longitude: number) => ({ waypoint: { location: { latLng: { latitude, longitude } } } });
  return googleRequest(context, key, 'https://routes.googleapis.com/directions/v2:computeRouteMatrix',
    'duration,distanceMeters,status', (data) => {
      const row = Array.isArray(data) && data.length === 1 ? data[0] : undefined;
      const code = row?.status?.code;
      const duration = typeof row?.duration === 'string' && /^\d+(?:\.\d{1,9})?s$/.test(row.duration)
        ? Number(row.duration.slice(0, -1)) : NaN;
      const distance = row?.distanceMeters ?? (duration === 0 ? 0 : NaN);
      if (code === 8) throw new GoogleFailure('rate_limited', 'matrix_quota');
      if ((code !== undefined && code !== 0) || !Number.isFinite(duration) || !Number.isFinite(distance) || distance < 0) {
        throw new GoogleFailure('provider_down', 'matrix_no_route');
      }
      return { distance_meters: distance, duration_seconds: duration, estimated: false, routing_source: 'google' };
    }, timeoutMs, {
      origins: [point(employee.lat, employee.lng)], destinations: [point(lat, lng)],
      travelMode: 'DRIVE', routingPreference: traffic ? 'TRAFFIC_AWARE' : 'TRAFFIC_UNAWARE',
    });
}

export function createTravelTime(timeoutMs = PROVIDER_TIMEOUT_MS): OwnerAction {
return async (body, context) => {
  const lat = coordinateInput(body, 'dest_lat', 90);
  const lng = coordinateInput(body, 'dest_lng', 180);
  if (body.traffic !== undefined && typeof body.traffic !== 'boolean') {
    throw new HttpError(400, 'invalid_input', 'traffic must be a boolean.');
  }
  const employees = await clockedInEmployees(context, lat, lng);
  const startedAt = context.runtime.now();
  const deadline = startedAt + 20_000;
  const result: TravelTimeEmployee[] = new Array(employees.length);
  let next = 0;
  // Bound routing concurrency and total wait; remaining employees receive estimates.
  async function worker() {
    while (next < employees.length) {
      const index = next++;
      const employee = employees[index];
      const route = await routeFor(employee, lat, lng, context, deadline, body.traffic === true, timeoutMs);
      result[index] = {
        employee_id: employee.employee_id,
        full_name: employee.full_name,
        phone: employee.phone,
        email: employee.email,
        lat: employee.lat,
        lng: employee.lng,
        last_location_at: employee.updated_at,
        location_age_seconds: Math.max(
          0,
          Math.floor((context.runtime.now() - Date.parse(employee.updated_at)) / 1000),
        ),
        straight_line_distance_meters: employee.distance_meters,
        ...route,
      };
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, employees.length) }, worker));
  result.sort((a, b) =>
    a.duration_seconds - b.duration_seconds || a.employee_id.localeCompare(b.employee_id)
  );
  const response: TravelTimeResult = {
    destination: { lat, lng },
    generated_at: new Date(context.runtime.now()).toISOString(),
    employees: result,
  };
  return { body: response };
};
}

export const getTravelTime = createTravelTime();
