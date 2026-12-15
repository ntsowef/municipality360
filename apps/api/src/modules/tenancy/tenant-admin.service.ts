import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  ModuleDependencyViolationError,
  OptimisticConcurrencyError,
  Prisma,
  TenantAdminRepository,
  type PlatformClient,
  type PlatformTenantDetails,
  type TenantStatus,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import type {
  AddTenantDomainInput,
  CreatePlatformTenantInput,
  GrantTenantModuleEntitlementInput,
  PlatformModuleType,
  PlatformTenantType,
  RemoveTenantDomainInput,
  RevokeTenantModuleEntitlementInput,
  SetTenantFeatureEntitlementInput,
  UpdatePlatformTenantStatusInput,
  UpdateTenantModuleLicenceStatusInput,
} from './tenant-admin.types.js';

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function toGraphqlPlatformTenant(row: PlatformTenantDetails): PlatformTenantType {
  return {
    id: row.id,
    slug: row.slug,
    demarcationCode: row.municipality.demarcationCode,
    municipalityName: row.municipality.name,
    provinceCode: row.municipality.provinceCode,
    status: row.status,
    isDemo: row.isDemo,
    hostingRegion: row.hostingRegion,
    version: row.version,
    placements: row.placements.map((p) => ({
      id: p.id,
      tier: p.tier,
      databaseName: p.databaseName,
      connectionSecretRef: p.connectionSecretRef,
      validFrom: formatDate(p.validFrom),
      validTo: p.validTo ? formatDate(p.validTo) : null,
    })),
    entitlements: row.entitlements.map((e) => ({
      id: e.id,
      moduleCode: e.moduleCode,
      status: e.status,
      licenceRef: e.licenceRef,
      validFrom: formatDate(e.validFrom),
      validTo: e.validTo ? formatDate(e.validTo) : null,
      version: e.version,
    })),
    featureEntitlements: row.featureEntitlements.map((fe) => ({
      id: fe.id,
      featureCode: fe.featureCode,
      enabled: fe.enabled,
      validFrom: formatDate(fe.validFrom),
      validTo: fe.validTo ? formatDate(fe.validTo) : null,
      updatedBy: fe.updatedBy,
      version: fe.version,
    })),
    domains: row.domains.map((d) => ({
      id: d.id,
      hostname: d.hostname,
    })),
  };
}

/**
 * Control-plane service for Municipality / Tenant administration (`m360_platform`, TEN-4).
 * Strictly restricted to `platform_admin` (`ability.can('manage', 'PlatformTenant')`).
 */
@Injectable()
export class TenantAdminService {
  private readonly repo: TenantAdminRepository;

  constructor(@Inject(PLATFORM_DB) platformDb: PlatformClient) {
    this.repo = new TenantAdminRepository(platformDb);
  }

  private assertPlatformAdmin(ability: AppAbility): void {
    if (!ability.can('manage', 'PlatformTenant')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Platform administrator privileges are required for municipality control-plane management.',
      );
    }
  }

  async listModules(ability: AppAbility): Promise<Connection<PlatformModuleType>> {
    this.assertPlatformAdmin(ability);
    const rows = await this.repo.listModules();
    const edges = rows.map((row) => ({
      cursor: encodeCursor(row.code),
      node: {
        code: row.code,
        name: row.name,
        description: row.description,
        features: row.features.map((f) => ({
          id: f.id,
          code: f.code,
          name: f.name,
          description: f.description,
          defaultEnabled: f.defaultEnabled,
        })),
        dependencies: row.dependencies.map((d) => d.dependsOnCode),
      },
    }));
    return {
      edges,
      pageInfo: { hasNextPage: false, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async listTenants(
    ability: AppAbility,
    status: TenantStatus | null | undefined,
    first: number,
    after?: string | null,
  ): Promise<Connection<PlatformTenantType>> {
    this.assertPlatformAdmin(ability);
    let afterSlug: string | null = null;
    if (after) {
      afterSlug = decodeCursor(after);
      if (!afterSlug) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
    }
    const { items, hasNextPage } = await this.repo.listTenants({ status: status ?? null, first, afterSlug });
    const edges = items.map((row) => ({
      cursor: encodeCursor(row.slug),
      node: toGraphqlPlatformTenant(row),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async findTenant(ability: AppAbility, id: string): Promise<PlatformTenantType | null> {
    this.assertPlatformAdmin(ability);
    const row = await this.repo.findTenantById(id);
    return row ? toGraphqlPlatformTenant(row) : null;
  }

  async createTenant(ability: AppAbility, input: CreatePlatformTenantInput): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    if (input.connectionSecretRef.includes('://')) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'connectionSecretRef must be a secrets-manager key, never an inline connection URI.',
      );
    }
    try {
      const created = await this.repo.createTenant({
        demarcationCode: input.demarcationCode,
        slug: input.slug,
        status: input.status,
        isDemo: input.isDemo,
        hostingRegion: input.hostingRegion,
        tier: input.tier,
        databaseName: input.databaseName,
        connectionSecretRef: input.connectionSecretRef,
        validFrom: todayUtc(),
        initialModules: input.initialModules,
        licenceRef: input.licenceRef,
      });
      return toGraphqlPlatformTenant(created);
    } catch (err) {
      if (err instanceof ModuleDependencyViolationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw m360Error(M360ErrorCode.Conflict, 'A municipal tenant with that slug already exists.');
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw m360Error(M360ErrorCode.BadUserInput, 'One or more initial module codes do not exist.');
      }
      if (err instanceof Error && err.message.includes('does not exist')) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      throw err;
    }
  }

  async updateTenantStatus(
    ability: AppAbility,
    input: UpdatePlatformTenantStatusInput,
  ): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    try {
      const updated = await this.repo.updateTenantStatus(input.id, input.expectedVersion, input.status);
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async grantModuleEntitlement(
    ability: AppAbility,
    input: GrantTenantModuleEntitlementInput,
  ): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    const validFrom = input.validFrom ? new Date(`${input.validFrom.slice(0, 10)}T00:00:00Z`) : todayUtc();
    const validTo = input.validTo ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`) : null;
    try {
      const updated = await this.repo.grantModuleEntitlement({
        tenantId: input.tenantId,
        moduleCode: input.moduleCode,
        status: input.status,
        validFrom,
        validTo,
        licenceRef: input.licenceRef,
      });
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof ModuleDependencyViolationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw m360Error(M360ErrorCode.BadUserInput, 'Tenant or module code does not exist.');
      }
      if (
        err instanceof Error &&
        (err.message.includes('module_entitlement_no_overlap') || err.message.includes('23P01'))
      ) {
        throw m360Error(M360ErrorCode.Conflict, 'An overlapping entitlement for that module already exists.');
      }
      throw err;
    }
  }

  async updateModuleLicenceStatus(
    ability: AppAbility,
    input: UpdateTenantModuleLicenceStatusInput,
  ): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    const validTo =
      input.validTo === undefined
        ? undefined
        : input.validTo
          ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`)
          : null;
    try {
      const updated = await this.repo.updateModuleLicenceStatus({
        tenantId: input.tenantId,
        entitlementId: input.entitlementId,
        expectedVersion: input.expectedVersion,
        status: input.status,
        validTo,
      });
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof ModuleDependencyViolationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async setFeatureEntitlement(
    ability: AppAbility,
    principal: AuthenticatedPrincipal,
    input: SetTenantFeatureEntitlementInput,
  ): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    const validFrom = input.validFrom ? new Date(`${input.validFrom.slice(0, 10)}T00:00:00Z`) : todayUtc();
    const validTo = input.validTo ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`) : null;
    try {
      const updated = await this.repo.setFeatureEntitlement({
        tenantId: input.tenantId,
        featureCode: input.featureCode,
        enabled: input.enabled,
        validFrom,
        validTo,
        updatedBy: principal.subject,
      });
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof ModuleDependencyViolationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      if (err instanceof Error && err.message.includes('does not exist')) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      throw err;
    }
  }

  async revokeModuleEntitlement(
    ability: AppAbility,
    input: RevokeTenantModuleEntitlementInput,
  ): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    const validTo = input.validTo ? new Date(`${input.validTo.slice(0, 10)}T00:00:00Z`) : todayUtc();
    try {
      const updated = await this.repo.revokeModuleEntitlement(input.tenantId, input.entitlementId, validTo);
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof ModuleDependencyViolationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }

  async addTenantDomain(ability: AppAbility, input: AddTenantDomainInput): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    try {
      const updated = await this.repo.addTenantDomain(input.tenantId, input.hostname);
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof ModuleDependencyViolationError) {
        throw m360Error(M360ErrorCode.BadUserInput, err.message);
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw m360Error(M360ErrorCode.Conflict, 'That hostname is already registered to a tenant.');
      }
      throw err;
    }
  }

  async removeTenantDomain(ability: AppAbility, input: RemoveTenantDomainInput): Promise<PlatformTenantType> {
    this.assertPlatformAdmin(ability);
    try {
      const updated = await this.repo.removeTenantDomain(input.tenantId, input.domainId);
      return toGraphqlPlatformTenant(updated);
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.NotFound, err.message);
      }
      throw err;
    }
  }
}
