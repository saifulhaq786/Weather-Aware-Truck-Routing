import type { DepartureMode, PlaceSelection } from '../api/types';

export function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 3958.7613 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

const COORD_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

export function parseCoordinateInput(raw: string): PlaceSelection | null {
  const match = COORD_RE.exec(raw);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return {
    label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    lat,
    lng,
    timezone_iana: null,
  };
}

export interface TripValidationResult {
  valid: boolean;
  errors: {
    origin?: string;
    destination?: string;
    departure?: string;
    loadWeight?: string;
  };
  softWarning?: string;
}

export function validateTripForm(
  origin: PlaceSelection | null,
  destination: PlaceSelection | null,
  departureLocalStr: string,
  loadWeightLbs: number,
  departureMode: DepartureMode = 'scheduled'
): TripValidationResult {
  const errors: TripValidationResult['errors'] = {};

  if (!origin) {
    errors.origin = 'Enter a city, port, highway, or coordinates for origin.';
  }
  if (!destination) {
    errors.destination = 'Enter a city, port, highway, or coordinates for destination.';
  }
  if (
    origin &&
    destination &&
    haversineMiles(origin.lat, origin.lng, destination.lat, destination.lng) < 1.0
  ) {
    errors.destination = 'Destination must be at least 1 mile from origin.';
  }
  if (!Number.isFinite(loadWeightLbs) || loadWeightLbs < 0 || loadWeightLbs > 120_000) {
    errors.loadWeight = 'Load weight must be between 0 and 120,000 lb.';
  }

  let softWarning: string | undefined;
  if (departureMode === 'scheduled') {
    const parsedDep = Date.parse(departureLocalStr);
    if (!departureLocalStr || Number.isNaN(parsedDep)) {
      errors.departure = 'Enter a valid departure date and time.';
    } else {
      const diffHours = (parsedDep - Date.now()) / 3600_000;
      if (diffHours < -6) {
        errors.departure = 'Departure cannot be more than 6 hours in the past.';
      } else if (diffHours > 14 * 24) {
        errors.departure = 'Departure cannot be more than 14 days in the future.';
      } else if (diffHours < -0.25) {
        softWarning = 'Departure is in the recent past; recent forecast hours apply.';
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    softWarning,
  };
}
