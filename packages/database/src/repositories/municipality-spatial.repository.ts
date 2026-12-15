import type { PlatformClient } from '../client.js';
import { assertValidGeoPoint, type GeoPoint } from '../geo.js';

export interface MunicipalityRef {
  id: string;
  demarcationCode: string;
}

/**
 * PostGIS operations on reference.municipality that Prisma cannot express.
 * Every statement uses Prisma tagged templates, so values are sent as bind parameters, never concatenated.
 */
export class MunicipalitySpatialRepository {
  constructor(private readonly db: PlatformClient) {}

  /** Municipality whose official boundary covers the point, or null (also null while no boundaries are loaded). */
  async findCoveringPoint(point: GeoPoint): Promise<MunicipalityRef | null> {
    assertValidGeoPoint(point);
    const rows = await this.db.$queryRaw<{ id: string; demarcation_code: string }[]>`
      SELECT id::text AS id, demarcation_code
        FROM reference.municipality
       WHERE boundary IS NOT NULL
         AND ST_Covers(boundary, ST_SetSRID(ST_MakePoint(${point.longitude}::float8, ${point.latitude}::float8), 4326))
       ORDER BY demarcation_code
       LIMIT 1`;
    const row = rows[0];
    return row ? { id: row.id, demarcationCode: row.demarcation_code } : null;
  }

  /**
   * Sets a boundary from a GeoJSON (Multi)Polygon in EPSG:4326. Used by the boundary importer once the MDB
   * licence is confirmed (dependency D-09) and by tests with synthetic shapes. Returns false if no row matched.
   */
  async setBoundaryFromGeoJson(demarcationCode: string, geoJson: string, source: string): Promise<boolean> {
    const updated = await this.db.$executeRaw`
      UPDATE reference.municipality
         SET boundary = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geoJson}), 4326)),
             boundary_source = ${source},
             version = version + 1,
             updated_at = now()
       WHERE demarcation_code = ${demarcationCode}`;
    return updated === 1;
  }
}
