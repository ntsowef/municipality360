import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  GeoAreaRepository,
  IdempotencyRepository,
  OptimisticConcurrencyError,
  OutboxRepository,
  TenantPrisma,
  type GeoAreaKind,
  type GeoAreaRecord,
} from '@m360/database';
import { asGeoAreaSubject, geoAreaWhereForAbility, type AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import type { GeoPointInput } from '../../common/graphql/geo.types.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import type { GeoJsonGeometry } from '../../common/graphql/scalars/index.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type { CreateGeoAreaInput, GeoAreaType, RetireGeoAreaInput, UpdateGeoAreaInput } from './geo.types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function toGraphqlGeoArea(row: GeoAreaRecord): GeoAreaType {
  return {
    id: row.id,
    parentId: row.parentId,
    kind: row.kind,
    code: row.code,
    name: row.name,
    officialCode: row.officialCode,
    geoJson: row.geoJson as GeoJsonGeometry | null,
    source: row.source,
    validFrom: formatDate(row.validFrom),
    validTo: row.validTo ? formatDate(row.validTo) : null,
    isSynthetic: row.isSynthetic,
    version: row.version,
  };
}

/**
 * Application service for tenant PostGIS `GeoArea` boundaries (CORE-6, E6-1).
 * Enforces CASL Layer-2 object checks and Layer-3 `geo_area` Prisma scopes alongside forced RLS.
 */
@Injectable()
export class GeoAreaService {
  private readonly repository = new GeoAreaRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    options: {
      kind?: GeoAreaKind | null;
      first: number;
      after?: string | null;
      simplifyTolerance?: number;
    },
  ): Promise<Connection<GeoAreaType>> {
    if (!ability.can('read', 'GeoArea')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to list geographic areas.');
    }

    let afterComposite: { code: string; id: string } | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      if (!decoded || !decoded.includes('|')) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      const sep = decoded.indexOf('|');
      afterComposite = { code: decoded.slice(0, sep), id: decoded.slice(sep + 1) };
    }

    const scopeWhere = geoAreaWhereForAbility(ability, 'read');
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repository.list(tx, {
        kind: options.kind ?? null,
        first: options.first,
        afterComposite,
        scopeWhere,
        simplifyTolerance: options.simplifyTolerance,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(`${row.code}|${row.id}`),
      node: toGraphqlGeoArea(row),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async findById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
    simplifyTolerance?: number,
  ): Promise<GeoAreaType | null> {
    if (!ability.can('read', 'GeoArea')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read geographic areas.');
    }
    if (!UUID_RE.test(id)) {
      return null;
    }

    const scopeWhere = geoAreaWhereForAbility(ability, 'read');
    const row = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repository.findById(tx, id, scopeWhere, simplifyTolerance),
    );
    if (!row) return null;

    if (!ability.can('read', asGeoAreaSubject(row))) {
      return null;
    }
    return toGraphqlGeoArea(row);
  }

  async findCoveringPoint(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    location: GeoPointInput,
    kind?: GeoAreaKind | null,
    simplifyTolerance?: number,
  ): Promise<Connection<GeoAreaType>> {
    if (!ability.can('read', 'GeoArea')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to query geographic areas.');
    }

    const scopeWhere = geoAreaWhereForAbility(ability, 'read');
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repository.findCoveringPoint(
        tx,
        { latitude: location.latitude, longitude: location.longitude },
        kind ?? null,
        scopeWhere,
        simplifyTolerance,
      ),
    );

    const edges = rows.slice(0, 100).map((row) => ({
      cursor: encodeCursor(`${row.code}|${row.id}`),
      node: toGraphqlGeoArea(row),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage: rows.length > 100,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async create(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateGeoAreaInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<GeoAreaType> {
    if (!ability.can('create', 'GeoArea')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create geographic areas.');
    }

    if (input.geoJson && input.geoJson.type === 'Point') {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'GeoArea boundaries must be GeoJSON Polygon or MultiPolygon geometries.',
      );
    }
    if (input.geoJson && !input.source?.trim()) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'A boundary source attribution string is required whenever geoJson is provided.',
      );
    }

    const validFrom = input.validFrom
      ? new Date(`${input.validFrom.slice(0, 10)}T00:00:00Z`)
      : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

    const normalized = {
      kind: input.kind,
      code: input.code.trim(),
      name: input.name.trim(),
      parentId: input.parentId ?? null,
      officialCode: input.officialCode?.trim() ?? null,
      geoJson: input.geoJson ? JSON.stringify(input.geoJson) : null,
      source: input.source?.trim() ?? null,
      validFrom: formatDate(validFrom),
    };
    const requestHash = idempotencyKey ? computeRequestHash('createGeoArea', normalized) : undefined;

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey && requestHash) {
          const decision = await this.idempotencyRepo.begin<GeoAreaType>(tx, idempotencyKey, requestHash);
          if (decision.kind === 'replay') {
            return decision.response;
          }
          if (decision.kind === 'conflict') {
            throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key conflict on createGeoArea.');
          }
        }

        const row = await this.repository.create(tx, {
          kind: normalized.kind,
          code: normalized.code,
          name: normalized.name,
          parentId: normalized.parentId,
          officialCode: normalized.officialCode,
          geoJson: normalized.geoJson,
          source: normalized.source,
          validFrom,
          isSynthetic: tenant.isDemo,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'geo_area.create',
          objectType: 'GeoArea',
          objectId: row.id,
          diff: {
            kind: row.kind,
            code: row.code,
            name: row.name,
            hasGeometry: row.geoJson !== null,
            source: row.source,
          },
          correlationId,
        });

        await this.outboxRepo.publish(tx, {
          topic: 'geo_area.created',
          payload: {
            geoAreaId: row.id,
            kind: row.kind,
            code: row.code,
          },
          correlationId,
        });

        const dto = toGraphqlGeoArea(row);
        if (idempotencyKey) {
          await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
        }
        return dto;
      });
    } catch (error) {
      if (error instanceof TenantPrisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'A geographic area with that kind and code already exists.',
          );
        }
        if (error.code === 'P2003') {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            'Parent geographic area does not exist in this tenant.',
          );
        }
      }
      if (error instanceof Error && error.message.includes('geo_area_geom_valid')) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'GeoJSON geometry failed PostGIS ST_IsValid / EPSG:4326 validation.',
        );
      }
      throw error;
    }
  }

  async update(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateGeoAreaInput,
    correlationId: string,
  ): Promise<GeoAreaType> {
    if (!ability.can('update', 'GeoArea')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update geographic areas.');
    }
    if (input.geoJson && input.geoJson.type === 'Point') {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'GeoArea boundaries must be GeoJSON Polygon or MultiPolygon geometries.',
      );
    }
    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const before = await this.repository.findById(tx, input.id);
        if (!before) {
          throw m360Error(M360ErrorCode.NotFound, 'Geographic area not found.');
        }
        if (input.geoJson && !input.source?.trim() && !before.source) {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            'A boundary source attribution string is required whenever geoJson is provided.',
          );
        }
        const updated = await this.repository.update(tx, {
          id: input.id,
          expectedVersion: input.expectedVersion,
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(input.officialCode !== undefined ? { officialCode: input.officialCode?.trim() ?? null } : {}),
          ...(input.source !== undefined ? { source: input.source?.trim() ?? null } : {}),
          ...(input.geoJson !== undefined
            ? { geoJson: input.geoJson ? JSON.stringify(input.geoJson) : null }
            : {}),
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'geo_area.update',
          objectType: 'GeoArea',
          objectId: updated.id,
          diff: {
            code: updated.code,
            beforeName: before.name,
            afterName: updated.name,
            hasGeometry: updated.geoJson !== null,
          },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'geo_area.updated',
          payload: { geoAreaId: updated.id, code: updated.code },
          correlationId,
        });
        return toGraphqlGeoArea(updated);
      });
    } catch (error) {
      if (error instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, error.message);
      }
      if (error instanceof Error && error.message.includes('geo_area_geom_valid')) {
        throw m360Error(M360ErrorCode.BadUserInput, 'GeoJSON geometry failed PostGIS ST_IsValid validation.');
      }
      throw error;
    }
  }

  async retire(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RetireGeoAreaInput,
    correlationId: string,
  ): Promise<GeoAreaType> {
    if (!ability.can('update', 'GeoArea')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to retire geographic areas.');
    }
    const defaultToday = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()),
    );

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.repository.findById(tx, input.id);
        if (!existing) {
          throw m360Error(M360ErrorCode.NotFound, 'Geographic area not found.');
        }
        const validTo = input.validTo
          ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`)
          : defaultToday <= existing.validFrom
            ? new Date(existing.validFrom.getTime() + 86_400_000)
            : defaultToday;
        const retired = await this.repository.retire(tx, input.id, input.expectedVersion, validTo);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'geo_area.retire',
          objectType: 'GeoArea',
          objectId: retired.id,
          diff: { code: retired.code, validTo: formatDate(validTo) },
          correlationId,
        });
        await this.outboxRepo.publish(tx, {
          topic: 'geo_area.retired',
          payload: { geoAreaId: retired.id, code: retired.code, validTo: formatDate(validTo) },
          correlationId,
        });
        return toGraphqlGeoArea(retired);
      });
    } catch (error) {
      if (error instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, error.message);
      }
      if (error instanceof Error && error.message.includes('geo_area_valid_dates')) {
        throw m360Error(M360ErrorCode.BadUserInput, 'validTo must be strictly after validFrom.');
      }
      throw error;
    }
  }
}
