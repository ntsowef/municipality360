import { Inject, Injectable } from '@nestjs/common';
import {
  MunicipalitySpatialRepository,
  type GeoPoint,
  type Municipality,
  type PlatformClient,
} from '@m360/database';

import { m360Error, M360ErrorCode } from '../../common/graphql/error-codes.js';
import { decodeCursor, toConnection, type Connection } from '../../common/graphql/pagination.js';
import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import type { MunicipalityFilterInput, MunicipalityType } from './municipality.types.js';

const DEMARCATION_CODE = /^[A-Z]{2,4}[0-9]{0,3}$/;

type MunicipalityRow = Municipality & { hasBoundary: boolean };

/** Application service for the public municipality catalogue. Resolvers stay thin and call this. */
@Injectable()
export class MunicipalityService {
  constructor(
    @Inject(PLATFORM_DB) private readonly db: PlatformClient,
    private readonly spatial: MunicipalitySpatialRepository,
  ) {}

  async list(
    first: number,
    after: string | null | undefined,
    filter: MunicipalityFilterInput | undefined,
  ): Promise<Connection<MunicipalityType>> {
    // GraphQL clients may send an explicit null for "no cursor".
    const afterCode = after == null ? undefined : decodeCursor(after);
    if (afterCode === null || (afterCode !== undefined && !DEMARCATION_CODE.test(afterCode))) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid cursor.');
    }
    // Keyset pagination on the unique business key: stable under inserts, no OFFSET scans.
    const rows = await this.db.municipality.findMany({
      where: {
        ...(filter?.category ? { category: filter.category } : {}),
        ...(filter?.provinceCode ? { provinceCode: filter.provinceCode } : {}),
        ...(afterCode ? { demarcationCode: { gt: afterCode } } : {}),
      },
      orderBy: { demarcationCode: 'asc' },
      take: first + 1,
    });
    const withBoundary = await this.boundaryFlags(rows.map((r) => r.id));
    return toConnection(
      rows.map((r) => toType({ ...r, hasBoundary: withBoundary.has(r.id) })),
      first,
      (m) => m.demarcationCode,
    );
  }

  async byDemarcationCode(code: string): Promise<MunicipalityType | null> {
    if (!DEMARCATION_CODE.test(code))
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid demarcation code.');
    const row = await this.db.municipality.findUnique({ where: { demarcationCode: code } });
    if (!row) return null;
    const withBoundary = await this.boundaryFlags([row.id]);
    return toType({ ...row, hasBoundary: withBoundary.has(row.id) });
  }

  async coveringPoint(point: GeoPoint): Promise<MunicipalityType | null> {
    const ref = await this.spatial.findCoveringPoint(point);
    return ref ? this.byDemarcationCode(ref.demarcationCode) : null;
  }

  /** `boundary` is an Unsupported column, invisible to the Prisma client, so its presence is read in SQL. */
  private async boundaryFlags(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM reference.municipality WHERE boundary IS NOT NULL AND id = ANY(${ids}::uuid[])`;
    return new Set(rows.map((r) => r.id));
  }
}

function toType(row: MunicipalityRow): MunicipalityType {
  return {
    id: row.id,
    demarcationCode: row.demarcationCode,
    name: row.name,
    longName: row.longName,
    category: row.category,
    miifCategory: row.miifCategory,
    provinceCode: row.provinceCode,
    provinceName: row.provinceName,
    hasBoundary: row.hasBoundary,
    source: { url: row.sourceUrl, retrievedAt: row.sourceRetrievedAt, isRealTime: false },
  };
}
