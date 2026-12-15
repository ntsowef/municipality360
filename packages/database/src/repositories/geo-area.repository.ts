import type { GeoArea, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import type { GeoAreaKind } from '../generated/tenant-prisma/enums.js';
import { assertValidGeoPoint, type GeoPoint } from '../geo.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export interface GeoAreaRecord extends GeoArea {
  /** Simplified GeoJSON geometry (EPSG:4326) when a PostGIS boundary is stored, otherwise null. */
  geoJson: Record<string, unknown> | null;
}

export interface ListGeoAreasOptions {
  kind?: GeoAreaKind | null;
  first: number;
  afterComposite?: { code: string; id: string } | null;
  /** Optional CASL Layer-3 Prisma scope filter (`accessibleBy(ability).ofType('GeoArea')`). */
  scopeWhere?: TenantPrisma.GeoAreaWhereInput;
  /** Optional PostGIS ST_SimplifyPreserveTopology tolerance in degrees (0 = full precision). */
  simplifyTolerance?: number;
}

export interface CreateGeoAreaData {
  kind: GeoAreaKind;
  code: string;
  name: string;
  parentId?: string | null;
  officialCode?: string | null;
  /** GeoJSON Polygon or MultiPolygon string in WGS 84 (EPSG:4326). */
  geoJson?: string | null;
  source?: string | null;
  validFrom: Date;
  validTo?: Date | null;
  isSynthetic?: boolean;
}

export interface UpdateGeoAreaData {
  id: string;
  expectedVersion: number;
  name?: string;
  parentId?: string | null;
  officialCode?: string | null;
  geoJson?: string | null;
  source?: string | null;
  validTo?: Date | null;
}

function clampTolerance(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.min(value, 0.1);
}

/**
 * Tenant-scoped repository for `tenant.geo_area` (PostGIS MultiPolygon, EPSG:4326, CORE-6).
 * Accepts `TenantTx` only so every query executes under forced RLS. All PostGIS SQL uses
 * Prisma tagged templates (zero string concatenation).
 */
export class GeoAreaRepository {
  async list(
    tx: TenantTx,
    options: ListGeoAreasOptions,
  ): Promise<{ items: GeoAreaRecord[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.GeoAreaWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.kind) {
      andClauses.push({ kind: options.kind });
    }
    if (options.afterComposite) {
      const { code, id } = options.afterComposite;
      andClauses.push({
        OR: [{ code: { gt: code } }, { AND: [{ code }, { id: { gt: id } }] }],
      });
    }
    if (options.scopeWhere) {
      andClauses.push(options.scopeWhere);
    }

    const rows = await tx.db.geoArea.findMany({
      where: { AND: andClauses },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    const pageRows = hasNextPage ? rows.slice(0, options.first) : rows;
    const geomMap = await this.loadGeoJsonByIds(
      tx,
      pageRows.map((r) => r.id),
      clampTolerance(options.simplifyTolerance),
    );
    return {
      items: pageRows.map((row) => ({ ...row, geoJson: geomMap.get(row.id) ?? null })),
      hasNextPage,
    };
  }

  async findById(
    tx: TenantTx,
    id: string,
    scopeWhere?: TenantPrisma.GeoAreaWhereInput,
    simplifyTolerance?: number,
  ): Promise<GeoAreaRecord | null> {
    const andClauses: TenantPrisma.GeoAreaWhereInput[] = [{ municipalityId: tx.tenantId }, { id }];
    if (scopeWhere) {
      andClauses.push(scopeWhere);
    }
    const row = await tx.db.geoArea.findFirst({ where: { AND: andClauses } });
    if (!row) {
      return null;
    }
    const geomMap = await this.loadGeoJsonByIds(tx, [row.id], clampTolerance(simplifyTolerance));
    return { ...row, geoJson: geomMap.get(row.id) ?? null };
  }

  /**
   * Returns all tenant `GeoArea` rows covering `point` (filtered by optional `kind` and Layer-3 CASL `scopeWhere`).
   */
  async findCoveringPoint(
    tx: TenantTx,
    point: GeoPoint,
    kind?: GeoAreaKind | null,
    scopeWhere?: TenantPrisma.GeoAreaWhereInput,
    simplifyTolerance?: number,
  ): Promise<GeoAreaRecord[]> {
    assertValidGeoPoint(point);
    const matching = kind
      ? await tx.db.$queryRaw<{ id: string }[]>`
          SELECT id::text AS id
            FROM tenant.geo_area
           WHERE geom IS NOT NULL
             AND kind = ${kind}::"tenant"."GeoAreaKind"
             AND ST_Covers(geom, ST_SetSRID(ST_MakePoint(${point.longitude}::float8, ${point.latitude}::float8), 4326))
           ORDER BY kind, code`
      : await tx.db.$queryRaw<{ id: string }[]>`
          SELECT id::text AS id
            FROM tenant.geo_area
           WHERE geom IS NOT NULL
             AND ST_Covers(geom, ST_SetSRID(ST_MakePoint(${point.longitude}::float8, ${point.latitude}::float8), 4326))
           ORDER BY kind, code`;

    if (matching.length === 0) {
      return [];
    }

    const ids = matching.map((m) => m.id);
    const andClauses: TenantPrisma.GeoAreaWhereInput[] = [
      { municipalityId: tx.tenantId },
      { id: { in: ids } },
    ];
    if (scopeWhere) {
      andClauses.push(scopeWhere);
    }
    const rows = await tx.db.geoArea.findMany({
      where: { AND: andClauses },
      orderBy: [{ kind: 'asc' }, { code: 'asc' }],
    });
    const geomMap = await this.loadGeoJsonByIds(
      tx,
      rows.map((r) => r.id),
      clampTolerance(simplifyTolerance),
    );
    return rows.map((row) => ({ ...row, geoJson: geomMap.get(row.id) ?? null }));
  }

  async create(tx: TenantTx, data: CreateGeoAreaData): Promise<GeoAreaRecord> {
    const created = await tx.db.geoArea.create({
      data: {
        municipalityId: tx.tenantId,
        parentId: data.parentId ?? null,
        kind: data.kind,
        code: data.code,
        name: data.name,
        officialCode: data.officialCode ?? null,
        source: data.source ?? null,
        validFrom: data.validFrom,
        validTo: data.validTo ?? null,
        isSynthetic: data.isSynthetic ?? false,
      },
    });

    if (data.geoJson) {
      await tx.db.$executeRaw`
        UPDATE tenant.geo_area
           SET geom = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${data.geoJson}), 4326))
         WHERE municipality_id = ${tx.tenantId}::uuid
           AND id = ${created.id}::uuid`;
    }

    const geomMap = await this.loadGeoJsonByIds(tx, [created.id], 0);
    return { ...created, geoJson: geomMap.get(created.id) ?? null };
  }

  async update(tx: TenantTx, data: UpdateGeoAreaData): Promise<GeoAreaRecord> {
    const res = await tx.db.geoArea.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: data.id,
        version: data.expectedVersion,
      },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.parentId !== undefined ? { parentId: data.parentId } : {}),
        ...(data.officialCode !== undefined ? { officialCode: data.officialCode } : {}),
        ...(data.source !== undefined ? { source: data.source } : {}),
        ...(data.validTo !== undefined ? { validTo: data.validTo } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Geographic area ${data.id} was not found or version ${data.expectedVersion} is stale.`,
      );
    }

    if (data.geoJson !== undefined) {
      if (data.geoJson === null) {
        await tx.db.$executeRaw`
          UPDATE tenant.geo_area
             SET geom = NULL
           WHERE municipality_id = ${tx.tenantId}::uuid
             AND id = ${data.id}::uuid`;
      } else {
        await tx.db.$executeRaw`
          UPDATE tenant.geo_area
             SET geom = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${data.geoJson}), 4326))
           WHERE municipality_id = ${tx.tenantId}::uuid
             AND id = ${data.id}::uuid`;
      }
    }

    const reloaded = await this.findById(tx, data.id);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Geographic area ${data.id} disappeared after update.`);
    }
    return reloaded;
  }

  async retire(tx: TenantTx, id: string, expectedVersion: number, validTo: Date): Promise<GeoAreaRecord> {
    return this.update(tx, { id, expectedVersion, validTo });
  }

  private async loadGeoJsonByIds(
    tx: TenantTx,
    ids: readonly string[],
    tolerance: number,
  ): Promise<Map<string, Record<string, unknown>>> {
    const result = new Map<string, Record<string, unknown>>();
    if (ids.length === 0) {
      return result;
    }

    const rows =
      tolerance > 0
        ? await tx.db.$queryRaw<{ id: string; geojson: string | null }[]>`
            SELECT id::text AS id,
                   ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, ${tolerance}::float8), 6) AS geojson
              FROM tenant.geo_area
             WHERE municipality_id = ${tx.tenantId}::uuid
               AND id = ANY(${ids}::uuid[])
               AND geom IS NOT NULL`
        : await tx.db.$queryRaw<{ id: string; geojson: string | null }[]>`
            SELECT id::text AS id,
                   ST_AsGeoJSON(geom, 6) AS geojson
              FROM tenant.geo_area
             WHERE municipality_id = ${tx.tenantId}::uuid
               AND id = ANY(${ids}::uuid[])
               AND geom IS NOT NULL`;

    for (const row of rows) {
      if (row.geojson) {
        result.set(row.id, JSON.parse(row.geojson) as Record<string, unknown>);
      }
    }
    return result;
  }
}
