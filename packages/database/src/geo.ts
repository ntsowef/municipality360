/** WGS 84 (EPSG:4326) coordinate. Longitude is x, latitude is y. */
export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export class InvalidGeoPointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidGeoPointError';
  }
}

/** Rejects NaN, infinities and out-of-range values before they reach SQL. */
export function assertValidGeoPoint(point: GeoPoint): void {
  const { latitude, longitude } = point;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new InvalidGeoPointError('latitude must be a finite number between -90 and 90');
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new InvalidGeoPointError('longitude must be a finite number between -180 and 180');
  }
}
