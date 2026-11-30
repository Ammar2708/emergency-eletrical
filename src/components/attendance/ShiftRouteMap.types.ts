import type { Coordinates } from '@/types/attendance';

export type ShiftRouteMapProps = { segments: Coordinates[][]; lowAccuracy: Coordinates[]; start: Coordinates; end: Coordinates | null };
