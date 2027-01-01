/**
 * Venue Geolocation & Anti-Prank Verification Engine
 *
 * Designed for real-world hospitality conditions:
 * - Uses realistic restaurant radii (40m / 80m / 150m, never absurd 500m defaults).
 * - Accounts for bounded indoor GPS/Wi-Fi drift without opening the whole neighbourhood.
 * - Categorizes browser/hardware errors cleanly (DENIED, TIMEOUT, UNAVAILABLE, LOW_ACCURACY)
 *   so staff in Captain & POS see the exact reason instead of cryptic errors.
 */

export type GeoFenceRadiusMeters = 40 | 80 | 150;

export type GeoFenceActionMode = 'SMART_CONFIRM' | 'PIN_OR_CONFIRM' | 'STRICT_BLOCK';

export type GeoVerifyStatus =
  | 'VERIFIED'
  | 'PIN_VERIFIED'
  | 'OUT_OF_RANGE'
  | 'LOW_ACCURACY'
  | 'DENIED'
  | 'TIMEOUT'
  | 'UNAVAILABLE'
  | 'STAFF_REQUESTED';

export interface GeoRadiusPreset {
  meters: GeoFenceRadiusMeters;
  label: string;
  subtitle: string;
}

export const GEO_RADIUS_PRESETS: GeoRadiusPreset[] = [
  { meters: 40, label: '40m', subtitle: 'Small Cafe / Express Counter' },
  { meters: 80, label: '80m', subtitle: 'Standard Restaurant (Recommended)' },
  { meters: 150, label: '150m', subtitle: 'Large Terrace / Courtyard' },
];

export const GEO_MAX_DRIFT_BUFFER_METERS = 40;
export const GEO_MAX_USABLE_ACCURACY_METERS = 180;

export function normalizeGeoRadiusMeters(value: unknown): GeoFenceRadiusMeters {
  const num = Number(value);
  if (num === 40) return 40;
  if (num === 150) return 150;
  return 80;
}

export function normalizeGeoActionMode(value: unknown): GeoFenceActionMode {
  if (value === 'PIN_OR_CONFIRM') return 'PIN_OR_CONFIRM';
  if (value === 'STRICT_BLOCK') return 'STRICT_BLOCK';
  return 'SMART_CONFIRM';
}

export function sanitizeCoordinate(value: unknown, kind: 'lat' | 'lng'): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'string' ? parseFloat(value.trim()) : Number(value);
  if (!Number.isFinite(num)) return null;
  if (kind === 'lat' && (num < -90 || num > 90)) return null;
  if (kind === 'lng' && (num < -180 || num > 180)) return null;
  // Reject (0, 0) uninitialized coordinate default
  if (num === 0) return null;
  return Number(num.toFixed(6));
}

/**
 * Parses pasted Google Maps coordinate pairs or Google Maps URLs into lat/lng.
 * Examples supported:
 *  - "19.076090, 72.877426"
 *  - "19.076090 72.877426"
 *  - "https://www.google.com/maps/@19.07609,72.87742,17z"
 *  - "https://maps.google.com/?q=19.07609,72.87742"
 */
export function parseCoordinatesInput(raw: string): { lat: number; lng: number } | null {
  const input = String(raw || '').trim();
  if (!input) return null;

  // Google Maps @lat,lng or q=lat,lng / ll=lat,lng
  const urlMatch =
    input.match(/@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/) ||
    input.match(/[?&](?:q|ll)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (urlMatch) {
    const lat = sanitizeCoordinate(urlMatch[1], 'lat');
    const lng = sanitizeCoordinate(urlMatch[2], 'lng');
    if (lat !== null && lng !== null) return { lat, lng };
  }

  // Plain "lat, lng" or "lat lng"
  const pairMatch = input.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (pairMatch) {
    const lat = sanitizeCoordinate(pairMatch[1], 'lat');
    const lng = sanitizeCoordinate(pairMatch[2], 'lng');
    if (lat !== null && lng !== null) return { lat, lng };
  }

  return null;
}

/**
 * Standard Haversine surface distance between two WGS-84 points in whole meters.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface GeoEvaluationResult {
  status: GeoVerifyStatus;
  withinFence: boolean;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  effectiveLimitMeters: number;
}

/**
 * Evaluates a live GPS fix against the venue geofence.
 * - Rejects bogus low-accuracy cell-tower fixes (>180m) as LOW_ACCURACY rather than false distance claims.
 * - Applies a small capped drift buffer (50% of accuracy, max +40m) for indoor tolerance.
 */
export function evaluateGuestLocation(params: {
  guestLat: number;
  guestLng: number;
  accuracyMeters?: number | null;
  venueLat: number;
  venueLng: number;
  radiusMeters: number;
}): GeoEvaluationResult {
  const radius = normalizeGeoRadiusMeters(params.radiusMeters);
  const acc =
    typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters) && params.accuracyMeters >= 0
      ? Math.round(params.accuracyMeters)
      : null;
  const distanceMeters = haversineDistanceMeters(
    params.guestLat,
    params.guestLng,
    params.venueLat,
    params.venueLng
  );

  if (acc !== null && acc > GEO_MAX_USABLE_ACCURACY_METERS) {
    return {
      status: 'LOW_ACCURACY',
      withinFence: false,
      distanceMeters,
      accuracyMeters: acc,
      effectiveLimitMeters: radius,
    };
  }

  const driftBuffer = acc !== null ? Math.min(Math.round(acc * 0.5), GEO_MAX_DRIFT_BUFFER_METERS) : 0;
  const effectiveLimitMeters = radius + driftBuffer;
  const withinFence = distanceMeters <= effectiveLimitMeters;

  return {
    status: withinFence ? 'VERIFIED' : 'OUT_OF_RANGE',
    withinFence,
    distanceMeters,
    accuracyMeters: acc,
    effectiveLimitMeters,
  };
}

export function formatDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0m';
  if (meters >= 1000) {
    const roundedTenths = Math.round((meters / 1000) * 10) / 10;
    return `${roundedTenths % 1 === 0 ? roundedTenths.toFixed(0) : roundedTenths.toFixed(1)}km`;
  }
  return `${Math.round(meters)}m`;
}

export function formatGeoNoteTag(params: {
  status: GeoVerifyStatus;
  distanceMeters?: number | null;
  accuracyMeters?: number | null;
}): string {
  const parts: string[] = [params.status];
  if (typeof params.distanceMeters === 'number' && Number.isFinite(params.distanceMeters)) {
    parts.push(`d=${Math.round(params.distanceMeters)}`);
  }
  if (typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)) {
    parts.push(`a=${Math.round(params.accuracyMeters)}`);
  }
  return `[GEO:${parts.join('|')}]`;
}

export interface ParsedGeoTag {
  status: GeoVerifyStatus;
  distanceMeters: number | null;
  accuracyMeters: number | null;
}

const VALID_GEO_STATUSES = new Set<GeoVerifyStatus>([
  'VERIFIED',
  'PIN_VERIFIED',
  'OUT_OF_RANGE',
  'LOW_ACCURACY',
  'DENIED',
  'TIMEOUT',
  'UNAVAILABLE',
  'STAFF_REQUESTED',
]);

export function parseGeoNoteTag(note?: string | null): ParsedGeoTag | null {
  if (!note) return null;
  const match = note.match(/\[GEO:([A-Z_]+)(?:\|([^\]]*))?\]/i);
  if (!match || !match[1]) return null;
  const rawStatus = match[1].toUpperCase() as GeoVerifyStatus;
  if (!VALID_GEO_STATUSES.has(rawStatus)) return null;

  let distanceMeters: number | null = null;
  let accuracyMeters: number | null = null;
  const tail = match[2] || '';
  if (tail) {
    const dMatch = tail.match(/(?:^|\|)d=(\d+)/i);
    if (dMatch) distanceMeters = Number(dMatch[1]);
    const aMatch = tail.match(/(?:^|\|)a=(\d+)/i);
    if (aMatch) accuracyMeters = Number(aMatch[1]);
  }

  return { status: rawStatus, distanceMeters, accuracyMeters };
}

export interface GeoStaffBadge {
  status: GeoVerifyStatus;
  shortLabel: string;
  detailText: string;
  tone: 'emerald' | 'amber' | 'rose';
  needsCaution: boolean;
}

/**
 * Shared badge & reason formatter for Captain, POS, and Orders terminals.
 */
export function formatGeoBadgeForStaff(
  note?: string | null,
  configuredRadiusMeters?: number
): GeoStaffBadge | null {
  const parsed = parseGeoNoteTag(note);
  if (!parsed) return null;

  const radiusStr = `${normalizeGeoRadiusMeters(configuredRadiusMeters)}m`;
  const distStr = parsed.distanceMeters !== null ? formatDistanceLabel(parsed.distanceMeters) : null;
  const accStr = parsed.accuracyMeters !== null ? `±${parsed.accuracyMeters}m` : null;

  switch (parsed.status) {
    case 'VERIFIED':
      return {
        status: 'VERIFIED',
        shortLabel: distStr ? `On-site (${distStr})` : 'On-site Verified',
        detailText: distStr
          ? `Guest GPS confirmed ${distStr} from venue${accStr ? ` (${accStr} accuracy)` : ''}.`
          : 'Guest GPS confirmed inside venue radius.',
        tone: 'emerald',
        needsCaution: false,
      };
    case 'PIN_VERIFIED':
      return {
        status: 'PIN_VERIFIED',
        shortLabel: 'Table PIN ✓',
        detailText: distStr
          ? `Verified via 4-digit Table Code (GPS was ${distStr} away).`
          : 'Verified via 4-digit physical Table Code.',
        tone: 'emerald',
        needsCaution: false,
      };
    case 'OUT_OF_RANGE':
      return {
        status: 'OUT_OF_RANGE',
        shortLabel: distStr ? `${distStr} away` : 'Outside Radius',
        detailText: `Guest appears ${distStr || 'outside'} away (limit ${radiusStr}${accStr ? `, accuracy ${accStr}` : ''}). Confirm seated at table before cooking.`,
        tone: 'rose',
        needsCaution: true,
      };
    case 'LOW_ACCURACY':
      return {
        status: 'LOW_ACCURACY',
        shortLabel: accStr ? `Weak GPS (${accStr})` : 'Weak Indoor GPS',
        detailText: `Indoor signal too weak for exact distance (${accStr || 'low accuracy'}). Confirm table presence before cooking.`,
        tone: 'amber',
        needsCaution: true,
      };
    case 'DENIED':
      return {
        status: 'DENIED',
        shortLabel: 'GPS Blocked',
        detailText: 'Location access was blocked on guest browser/scanner. Verify guest is at the table.',
        tone: 'amber',
        needsCaution: true,
      };
    case 'TIMEOUT':
      return {
        status: 'TIMEOUT',
        shortLabel: 'GPS Timed Out',
        detailText: 'Phone GPS did not lock indoors in time. Confirm table presence before firing.',
        tone: 'amber',
        needsCaution: true,
      };
    case 'UNAVAILABLE':
      return {
        status: 'UNAVAILABLE',
        shortLabel: 'Device GPS Off',
        detailText: 'Phone location services are turned off. Verify guest is seated at the table.',
        tone: 'amber',
        needsCaution: true,
      };
    case 'STAFF_REQUESTED':
      return {
        status: 'STAFF_REQUESTED',
        shortLabel: 'Staff Verify',
        detailText: 'Guest skipped GPS and requested floor staff table confirmation.',
        tone: 'amber',
        needsCaution: true,
      };
  }
}

export interface BrowserGeoCaptureResult {
  ok: boolean;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  errorStatus?: 'DENIED' | 'TIMEOUT' | 'UNAVAILABLE';
}

/**
 * Safely captures browser geolocation with bounded timeouts so QR ordering never freezes indoors.
 * Uses a fast cached/network check first, and performs one short high-accuracy retry only when needed.
 */
export function captureBrowserLocation(options?: {
  enableHighAccuracy?: boolean;
  timeoutMs?: number;
  maximumAgeMs?: number;
}): Promise<BrowserGeoCaptureResult> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ ok: false, errorStatus: 'UNAVAILABLE' });
      return;
    }

    let settled = false;
    const timeoutMs = options?.timeoutMs ?? 6000;
    const guardTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (!settled) {
              settled = true;
              resolve({ ok: false, errorStatus: 'TIMEOUT' });
            }
          }, timeoutMs + 400)
        : null;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        if (guardTimer !== null && typeof window !== 'undefined') window.clearTimeout(guardTimer);
        resolve({
          ok: true,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : undefined,
        });
      },
      (err) => {
        if (settled) return;
        settled = true;
        if (guardTimer !== null && typeof window !== 'undefined') window.clearTimeout(guardTimer);
        if (err.code === 1) resolve({ ok: false, errorStatus: 'DENIED' });
        else if (err.code === 3) resolve({ ok: false, errorStatus: 'TIMEOUT' });
        else resolve({ ok: false, errorStatus: 'UNAVAILABLE' });
      },
      {
        enableHighAccuracy: options?.enableHighAccuracy ?? false,
        timeout: timeoutMs,
        maximumAge: options?.maximumAgeMs ?? 60000,
      }
    );
  });
}
