import { describe, expect, it } from 'vitest';
import {
  evaluateGuestLocation,
  formatDistanceLabel,
  formatGeoBadgeForStaff,
  formatGeoNoteTag,
  haversineDistanceMeters,
  normalizeGeoActionMode,
  normalizeGeoRadiusMeters,
  parseCoordinatesInput,
  parseGeoNoteTag,
} from '../venueGeolocation';
import { extractUserNote } from '../orderSession';

describe('Venue Geolocation Engine', () => {
  it('calculates accurate Haversine distance in meters', () => {
    // Two spots in Bandra ~50m apart
    const dist = haversineDistanceMeters(19.0607, 72.8362, 19.06115, 72.8362);
    expect(dist).toBeGreaterThanOrEqual(45);
    expect(dist).toBeLessThanOrEqual(55);
  });

  it('bounds radius presets strictly to realistic venue sizes (40/80/150m)', () => {
    expect(normalizeGeoRadiusMeters(40)).toBe(40);
    expect(normalizeGeoRadiusMeters(80)).toBe(80);
    expect(normalizeGeoRadiusMeters(150)).toBe(150);
    expect(normalizeGeoRadiusMeters(500)).toBe(80);
    expect(normalizeGeoActionMode('PIN_OR_CONFIRM')).toBe('PIN_OR_CONFIRM');
    expect(normalizeGeoActionMode('STRICT_BLOCK')).toBe('STRICT_BLOCK');
    expect(normalizeGeoActionMode('ANYTHING')).toBe('SMART_CONFIRM');
  });

  it('applies bounded indoor drift buffer (max +40m) and catches outside prank orders', () => {
    const cafeLat = 19.0607;
    const cafeLng = 72.8362;

    // Guest ~95m away with 60m indoor drift (+30m buffer => 110m limit on 80m radius)
    const insideWithDrift = evaluateGuestLocation({
      guestLat: 19.06155,
      guestLng: 72.8362,
      accuracyMeters: 60,
      venueLat: cafeLat,
      venueLng: cafeLng,
      radiusMeters: 80,
    });
    expect(insideWithDrift.status).toBe('VERIFIED');
    expect(insideWithDrift.withinFence).toBe(true);
    expect(insideWithDrift.effectiveLimitMeters).toBe(110);

    // Prankster ~350m down the road with solid GPS accuracy (20m) is rejected cleanly
    const outsideStreet = evaluateGuestLocation({
      guestLat: 19.06385,
      guestLng: 72.8362,
      accuracyMeters: 20,
      venueLat: cafeLat,
      venueLng: cafeLng,
      radiusMeters: 80,
    });
    expect(outsideStreet.status).toBe('OUT_OF_RANGE');
    expect(outsideStreet.withinFence).toBe(false);
    expect(outsideStreet.distanceMeters).toBeGreaterThan(300);

    // Bad cell-tower jump (>180m accuracy) flags LOW_ACCURACY instead of false accusations
    const weakIndoorSignal = evaluateGuestLocation({
      guestLat: 19.06385,
      guestLng: 72.8362,
      accuracyMeters: 650,
      venueLat: cafeLat,
      venueLng: cafeLng,
      radiusMeters: 80,
    });
    expect(weakIndoorSignal.status).toBe('LOW_ACCURACY');
    expect(weakIndoorSignal.withinFence).toBe(false);
  });

  it('parses Google Maps coordinate pairs and full map URLs', () => {
    expect(parseCoordinatesInput('19.076090, 72.877426')).toEqual({
      lat: 19.07609,
      lng: 72.877426,
    });
    expect(
      parseCoordinatesInput('https://www.google.com/maps/place/Cafe/@28.6139,77.2090,18z')
    ).toEqual({
      lat: 28.6139,
      lng: 77.209,
    });
    expect(parseCoordinatesInput('https://maps.google.com/?q=12.9716,77.5946')).toEqual({
      lat: 12.9716,
      lng: 77.5946,
    });
    expect(parseCoordinatesInput('0, 0')).toBeNull();
    expect(parseCoordinatesInput('not coordinates')).toBeNull();
  });

  it('round-trips structured note tags, formats staff badges, and strips tags from customer notes', () => {
    const tag = formatGeoNoteTag({
      status: 'OUT_OF_RANGE',
      distanceMeters: 420,
      accuracyMeters: 24,
    });
    expect(tag).toBe('[GEO:OUT_OF_RANGE|d=420|a=24]');

    const fullNote = '[SESSION:sess_12] Extra spicy ' + tag + ' [QR_PENDING_APPROVAL]';
    const parsed = parseGeoNoteTag(fullNote);
    expect(parsed).toEqual({
      status: 'OUT_OF_RANGE',
      distanceMeters: 420,
      accuracyMeters: 24,
    });

    const badge = formatGeoBadgeForStaff(fullNote, 80);
    expect(badge?.shortLabel).toBe('420m away');
    expect(badge?.tone).toBe('rose');
    expect(badge?.needsCaution).toBe(true);

    expect(formatDistanceLabel(1450)).toBe('1.5km');
    expect(extractUserNote(fullNote)).toBe('Extra spicy');
  });
});
