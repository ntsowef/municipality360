import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  SchemaCompatibilityMode,
  SchemaRegistryRepository,
  SourceSystemRepository,
  type SchemaVersion,
  type SourceSchemaWithVersions,
  type TenantPrisma,
} from '@m360/database';
import {
  computeSourceSchemaHash,
  evaluateSchemaCompatibility,
  sourceSchemaFieldsSchema,
  type RegistrySchemaField,
} from '@m360/data-validation';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ActivateSchemaVersionInput,
  CreateSchemaVersionInput,
  CreateSourceSchemaInput,
  SchemaVersionType,
  SourceSchemasArgs,
  SourceSchemaType,
} from './connect-sprint2.types.js';

function mapSchemaVersion(v: SchemaVersion): SchemaVersionType {
  return {
    id: v.id,
    sourceSchemaId: v.sourceSchemaId,
    versionNumber: v.versionNumber,
    schemaHash: v.schemaHash,
    fieldsJson: v.fieldsJson,
    compatibilityMode: v.compatibilityMode,
    compatibilityReportJson: v.compatibilityReportJson,
    status: v.status,
    effectiveFrom: v.effectiveFrom,
    effectiveTo: v.effectiveTo,
    createdBy: v.createdBy,
    activatedBy: v.activatedBy,
    activatedAt: v.activatedAt,
    createdAt: v.createdAt,
  };
}

function mapSourceSchema(row: SourceSchemaWithVersions): SourceSchemaType {
  const activeVer = row.activeVersionId ? row.versions.find((v) => v.id === row.activeVersionId) : undefined;
  return {
    id: row.id,
    sourceSystemId: row.sourceSystemId,
    sourceSystemCode: row.sourceSystem.code,
    sourceSystemName: row.sourceSystem.name,
    code: row.code,
    entityName: row.entityName,
    description: row.description,
    activeVersionNumber: activeVer?.versionNumber ?? 0,
    status: row.status,
    isSynthetic: row.isSynthetic,
    versions: row.versions.map(mapSchemaVersion),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parseSchemaFieldsOrThrow(raw: unknown): RegistrySchemaField[] {
  const parsed = sourceSchemaFieldsSchema.safeParse(raw);
  if (!parsed.success) {
    throw m360Error(
      M360ErrorCode.BadUserInput,
      `Invalid schema field definitions: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

/**
 * Application service for the M360 Connect Schema Registry (Phase 3 §10).
 * Manages versioned source payload schemas, computes deterministic hashes,
 * evaluates schema evolution compatibility, and enforces guarded activation.
 */
@Injectable()
export class SchemaRegistryService {
  private readonly schemaRepo = new SchemaRegistryRepository();
  private readonly sourceSystemRepo = new SourceSystemRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  async listSourceSchemas(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: SourceSchemasArgs,
  ): Promise<Connection<SourceSchemaType>> {
    const first = args.first;
    const afterCode = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.schemaRepo.listSchemas(tx, {
        ...(args.sourceSystemId ? { sourceSystemId: args.sourceSystemId } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(afterCode ? { afterCode } : {}),
        sourceSystemScopeWhere: scopeWhere,
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({
      cursor: encodeCursor(r.code),
      node: mapSourceSchema(r),
    }));

    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async createSourceSchema(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateSourceSchemaInput,
    correlationId: string,
  ): Promise<SourceSchemaType> {
    const fields = parseSchemaFieldsOrThrow(input.fieldsJson);
    const schemaHash = computeSourceSchemaHash(fields);
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const sys = await this.sourceSystemRepo.findById(tx, input.sourceSystemId, scopeWhere);
      if (!sys) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Source system "${input.sourceSystemId}" not found in active municipality.`,
        );
      }

      const created = await this.schemaRepo.createSchemaWithInitialVersion(tx, {
        sourceSystemId: input.sourceSystemId,
        code: input.code,
        entityName: input.entityName,
        description: input.description ?? null,
        schemaHash,
        fieldsJson: fields,
        compatibilityMode: input.compatibilityMode ?? SchemaCompatibilityMode.backward,
        ...(input.effectiveFrom ? { effectiveFrom: new Date(input.effectiveFrom) } : {}),
        createdBy: principal.subject,
        activateImmediately: input.activateImmediately ?? false,
        isSynthetic: input.isSynthetic ?? sys.isSynthetic,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.schema.create',
        objectType: 'SourceSchema',
        objectId: created.id,
        correlationId,
        diff: {
          code: created.code,
          entityName: created.entityName,
          schemaHash,
          fieldCount: fields.length,
          status: created.status,
        },
      });

      return mapSourceSchema(created);
    });
  }

  async createSchemaVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateSchemaVersionInput,
    correlationId: string,
  ): Promise<SchemaVersionType> {
    const fields = parseSchemaFieldsOrThrow(input.fieldsJson);
    const schemaHash = computeSourceSchemaHash(fields);
    const mode = input.compatibilityMode ?? SchemaCompatibilityMode.backward;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const schema = await this.schemaRepo.findById(tx, input.sourceSchemaId, scopeWhere);
      if (!schema) {
        throw m360Error(M360ErrorCode.NotFound, `Source schema "${input.sourceSchemaId}" not found.`);
      }

      const activeVersion = schema.activeVersionId
        ? (schema.versions.find((v) => v.id === schema.activeVersionId) ?? null)
        : (schema.versions.find((v) => v.status === 'active') ?? null);
      let compatibilityReport: TenantPrisma.InputJsonValue | null = null;
      if (activeVersion) {
        const baselineParsed = sourceSchemaFieldsSchema.safeParse(activeVersion.fieldsJson);
        if (baselineParsed.success) {
          const report = evaluateSchemaCompatibility(baselineParsed.data, fields, mode);
          compatibilityReport = report as unknown as TenantPrisma.InputJsonValue;
        }
      }

      const created = await this.schemaRepo.createVersion(tx, {
        sourceSchemaId: schema.id,
        schemaHash,
        fieldsJson: fields,
        compatibilityMode: mode,
        compatibilityReportJson: compatibilityReport,
        ...(input.effectiveFrom ? { effectiveFrom: new Date(input.effectiveFrom) } : {}),
        createdBy: principal.subject,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.schema_version.create',
        objectType: 'SchemaVersion',
        objectId: created.id,
        correlationId,
        diff: {
          sourceSchemaId: schema.id,
          versionNumber: created.versionNumber,
          schemaHash,
          compatibilityMode: mode,
          compatibilityReport,
        },
      });

      return mapSchemaVersion(created);
    });
  }

  async activateSchemaVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ActivateSchemaVersionInput,
    correlationId: string,
  ): Promise<SchemaVersionType> {
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const target = await this.schemaRepo.findVersionById(tx, input.schemaVersionId);
      if (!target) {
        throw m360Error(M360ErrorCode.NotFound, `Schema version "${input.schemaVersionId}" not found.`);
      }
      const parent = await this.schemaRepo.findById(tx, target.sourceSchemaId, scopeWhere);
      if (!parent) {
        throw m360Error(M360ErrorCode.Forbidden, 'You do not have access to this source schema.');
      }

      const reportObj = target.compatibilityReportJson as {
        compatible?: boolean;
        breakingChanges?: unknown[];
      } | null;

      if (reportObj && reportObj.compatible === false) {
        if (!input.allowBreakingOverride) {
          throw m360Error(
            M360ErrorCode.Conflict,
            `Schema version v${target.versionNumber} contains ${reportObj.breakingChanges?.length ?? 1} breaking compatibility change(s). Pass allowBreakingOverride=true with a documented overrideReason to activate.`,
          );
        }
        if (!input.overrideReason || input.overrideReason.trim().length < 10) {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            'Breaking schema activation override requires an overrideReason of at least 10 characters.',
          );
        }
      }

      const reloadedSchema = await this.schemaRepo.activateVersion(tx, target.id, principal.subject);
      const activated = reloadedSchema.versions.find((v) => v.id === target.id) ?? target;

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.schema_version.activate',
        objectType: 'SchemaVersion',
        objectId: activated.id,
        correlationId,
        diff: {
          sourceSchemaId: parent.id,
          versionNumber: activated.versionNumber,
          allowBreakingOverride: input.allowBreakingOverride ?? false,
          overrideReason: input.overrideReason ?? null,
        },
      });

      return mapSchemaVersion(activated);
    });
  }
}
