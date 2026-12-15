import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  computeMappingConfigHash,
  declarativeMappingConfigSchema,
  executeDeclarativeMapping,
  validateMappingDefinition,
  type DeclarativeMappingConfig,
} from '@m360/canonical-models';
import {
  AuditRepository,
  CanonicalDataRepository,
  DataMappingRepository,
  MappingVersionStatus,
  SourceSystemRepository,
  type FieldMappingInputRow,
  type MappingDefinitionWithVersions,
  type MappingVersionWithRules,
  type TenantPrisma,
  type ValueMappingInputRow,
} from '@m360/database';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ActivateMappingVersionInput,
  CreateMappingDefinitionInput,
  CreateMappingVersionInput,
  MappingDefinitionsArgs,
  MappingDefinitionType,
  MappingPreviewInput,
  MappingPreviewResultType,
  MappingVersionType,
} from './connect-sprint2.types.js';

function mapMappingVersion(v: MappingVersionWithRules): MappingVersionType {
  return {
    id: v.id,
    mappingDefinitionId: v.mappingDefinitionId,
    versionNumber: v.versionNumber,
    sourceSchemaVersionId: v.sourceSchemaVersionId,
    configJson: v.configJson,
    configSha256: v.configSha256,
    status: v.status,
    createdBy: v.createdBy,
    approvedBy: v.approvedBy,
    approvedAt: v.approvedAt,
    activatedAt: v.activatedAt,
    fieldMappings: v.fieldMappings.map((f) => ({
      id: f.id,
      sortOrder: f.sortOrder,
      sourcePath: f.sourcePath,
      targetField: f.targetField,
      targetType: f.targetType,
      required: f.required,
      sourceTimezone: f.sourceTimezone,
      defaultValueJson: f.defaultValueJson,
      allowDefault: f.allowDefault,
      transformJson: f.transformJson,
      lookupDomain: f.lookupDomain,
      valueMapField: f.valueMapField,
    })),
    valueMappings: v.valueMappings.map((val) => ({
      id: val.id,
      fieldName: val.fieldName,
      sourceValue: val.sourceValue,
      targetValue: val.targetValue,
      isDefault: val.isDefault,
    })),
    createdAt: v.createdAt,
  };
}

function mapMappingDefinition(row: MappingDefinitionWithVersions): MappingDefinitionType {
  const activeVer = row.activeVersionId ? row.versions.find((v) => v.id === row.activeVersionId) : undefined;
  return {
    id: row.id,
    sourceSystemId: row.sourceSystemId,
    sourceSystemCode: row.sourceSystem.code,
    sourceSystemName: row.sourceSystem.name,
    sourceSchemaId: row.sourceSchemaId,
    code: row.code,
    name: row.name,
    targetEntity: row.targetEntity,
    description: row.description,
    activeVersionNumber: activeVer?.versionNumber ?? 0,
    status: activeVer ? MappingVersionStatus.active : (row.versions[0]?.status ?? MappingVersionStatus.draft),
    isSynthetic: row.isSynthetic,
    versions: row.versions.map(mapMappingVersion),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function extractNormalizedRows(config: DeclarativeMappingConfig): {
  fieldMappings: FieldMappingInputRow[];
  valueMappings: ValueMappingInputRow[];
} {
  const fieldMappings: FieldMappingInputRow[] = config.fields.map((f, idx) => ({
    sortOrder: idx,
    sourcePath: f.sourcePath ?? null,
    targetField: f.targetField,
    targetType: f.targetType,
    required: f.required,
    sourceTimezone: f.sourceTimezone ?? null,
    defaultValueJson: f.defaultValue !== undefined ? (f.defaultValue as TenantPrisma.InputJsonValue) : null,
    allowDefault: f.allowDefault,
    transformJson: f.transforms.length > 0 ? (f.transforms as unknown as TenantPrisma.InputJsonValue) : null,
    lookupDomain: f.lookupDomain ?? null,
    valueMapField: f.valueMapField ?? null,
  }));

  const valueMappings: ValueMappingInputRow[] = [];
  for (const [fieldName, entries] of Object.entries(config.valueMaps)) {
    for (const e of entries) {
      valueMappings.push({
        fieldName,
        sourceValue: e.sourceValue,
        targetValue: e.targetValue,
        isDefault: e.isDefault,
      });
    }
  }
  return { fieldMappings, valueMappings };
}

function validateAndParseMappingOrThrow(rawConfig: unknown): DeclarativeMappingConfig {
  const validation = validateMappingDefinition(rawConfig);
  if (!validation.valid || !validation.config) {
    throw m360Error(
      M360ErrorCode.BadUserInput,
      `Declarative mapping validation failed: ${validation.issues
        .filter((i) => i.severity === 'error')
        .map((i) => `${i.path}: ${i.message}`)
        .join('; ')}`,
    );
  }
  return validation.config;
}

/**
 * Application service for the M360 Connect Declarative Data Mapping Engine (Phase 3 §11).
 * Strictly enforces closed declarative JSON grammar (zero arbitrary JavaScript / SQL),
 * supports side-effect-free live previews against tenant lookups, and audits activations.
 */
@Injectable()
export class DataMappingService {
  private readonly mappingRepo = new DataMappingRepository();
  private readonly sourceSystemRepo = new SourceSystemRepository();
  private readonly canonicalRepo = new CanonicalDataRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  async listMappingDefinitions(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: MappingDefinitionsArgs,
  ): Promise<Connection<MappingDefinitionType>> {
    const first = args.first;
    const afterCode = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.mappingRepo.listDefinitions(tx, {
        ...(args.sourceSystemId ? { sourceSystemId: args.sourceSystemId } : {}),
        ...(args.targetEntity ? { targetEntity: args.targetEntity } : {}),
        ...(afterCode ? { afterCode } : {}),
        sourceSystemScopeWhere: scopeWhere,
        limit: first,
      }),
    );

    const filtered = args.status ? rows.filter((r) => mapMappingDefinition(r).status === args.status) : rows;
    const hasNextPage = filtered.length > first;
    const slice = hasNextPage ? filtered.slice(0, first) : filtered;
    const edges = slice.map((r) => ({
      cursor: encodeCursor(r.code),
      node: mapMappingDefinition(r),
    }));

    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async createMappingDefinition(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateMappingDefinitionInput,
    correlationId: string,
  ): Promise<MappingDefinitionType> {
    const parsed = validateAndParseMappingOrThrow({
      ...input.configJson,
      targetEntity: input.targetEntity,
    });
    const configSha256 = computeMappingConfigHash(parsed);
    const { fieldMappings, valueMappings } = extractNormalizedRows(parsed);
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const sys = await this.sourceSystemRepo.findById(tx, input.sourceSystemId, scopeWhere);
      if (!sys) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Source system "${input.sourceSystemId}" not found in active municipality.`,
        );
      }

      const created = await this.mappingRepo.createDefinitionWithInitialVersion(tx, {
        sourceSystemId: input.sourceSystemId,
        sourceSchemaId: input.sourceSchemaId ?? null,
        sourceSchemaVersionId: input.sourceSchemaVersionId ?? null,
        code: input.code,
        name: input.name,
        targetEntity: input.targetEntity,
        description: input.description ?? null,
        configJson: parsed,
        configSha256,
        fieldMappings,
        valueMappings,
        createdBy: principal.subject,
        activateImmediately: input.activateImmediately ?? false,
        isSynthetic: input.isSynthetic ?? sys.isSynthetic,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.mapping.create',
        objectType: 'MappingDefinition',
        objectId: created.id,
        correlationId,
        diff: {
          code: created.code,
          targetEntity: created.targetEntity,
          configSha256,
          fieldCount: fieldMappings.length,
          activeVersionId: created.activeVersionId,
        },
      });

      return mapMappingDefinition(created);
    });
  }

  async createMappingVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateMappingVersionInput,
    correlationId: string,
  ): Promise<MappingVersionType> {
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const def = await this.mappingRepo.findDefinitionById(tx, input.mappingDefinitionId, scopeWhere);
      if (!def) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Mapping definition "${input.mappingDefinitionId}" not found.`,
        );
      }

      const parsed = validateAndParseMappingOrThrow({
        ...input.configJson,
        targetEntity: def.targetEntity,
      });
      const configSha256 = computeMappingConfigHash(parsed);
      const { fieldMappings, valueMappings } = extractNormalizedRows(parsed);

      const created = await this.mappingRepo.createVersion(tx, {
        mappingDefinitionId: def.id,
        sourceSchemaVersionId: input.sourceSchemaVersionId ?? null,
        configJson: parsed,
        configSha256,
        fieldMappings,
        valueMappings,
        createdBy: principal.subject,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.mapping_version.create',
        objectType: 'MappingVersion',
        objectId: created.id,
        correlationId,
        diff: {
          mappingDefinitionId: def.id,
          versionNumber: created.versionNumber,
          configSha256,
          fieldCount: fieldMappings.length,
        },
      });

      return mapMappingVersion(created);
    });
  }

  /**
   * Executes a pure in-memory dry-run of a saved `mappingVersionId` OR ad-hoc draft `configJson`
   * against bounded sample payloads (<= 50 rows) using the tenant's real OrgUnit/GeoArea/SR/Asset lookups.
   * Writes ZERO rows to Silver or Bronze.
   */
  async previewMapping(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    input: MappingPreviewInput,
  ): Promise<MappingPreviewResultType> {
    if (!input.mappingVersionId && !input.configJson) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Either mappingVersionId or configJson must be supplied for mapping preview.',
      );
    }

    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      let rawConfig: unknown = input.configJson;
      if (input.mappingVersionId) {
        const version = await this.mappingRepo.findVersionById(tx, input.mappingVersionId);
        if (!version) {
          throw m360Error(M360ErrorCode.NotFound, `Mapping version "${input.mappingVersionId}" not found.`);
        }
        const def = await this.mappingRepo.findDefinitionById(tx, version.mappingDefinitionId, scopeWhere);
        if (!def) {
          throw m360Error(M360ErrorCode.Forbidden, 'You do not have access to this mapping definition.');
        }
        rawConfig = version.configJson;
      }

      const validation = validateMappingDefinition(rawConfig);
      if (!validation.valid || !validation.config) {
        return {
          targetEntity: 'service_request',
          configValid: false,
          configIssues: validation.issues.map((i) => `[${i.severity}] ${i.path}: ${i.message}`),
          totalRecords: input.sampleRecords.length,
          succeededCount: 0,
          failedCount: input.sampleRecords.length,
          warningCount: 0,
          rows: [],
        };
      }

      const lookups = await this.canonicalRepo.loadLookupSnapshot(tx);
      const batch = executeDeclarativeMapping(validation.config, input.sampleRecords, {
        orgUnitsByKey: lookups.orgUnitsByKey,
        geoAreasByKey: lookups.geoAreasByKey,
        externalRefsByKey: {
          ...lookups.serviceRequestIdsByRef,
          ...lookups.assetIdsByRef,
        },
      });

      return {
        targetEntity: validation.config.targetEntity,
        configValid: true,
        configIssues: validation.issues.map((i) => `[${i.severity}] ${i.path}: ${i.message}`),
        totalRecords: batch.totalRecords,
        succeededCount: batch.succeededCount,
        failedCount: batch.failedCount,
        warningCount: batch.warningCount,
        rows: batch.results.map((r) => ({
          recordIndex: r.recordIndex,
          ok: r.success,
          mappedRecord: r.mapped,
          errors: r.issues
            .filter((i) => i.severity === 'error')
            .map((e) => ({
              targetField: e.field,
              code: e.code,
              message: e.message,
              severity: e.severity,
            })),
          warnings: r.issues
            .filter((i) => i.severity === 'warning')
            .map((w) => ({
              targetField: w.field,
              code: w.code,
              message: w.message,
              severity: w.severity,
            })),
        })),
      };
    });
  }

  async activateMappingVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ActivateMappingVersionInput,
    correlationId: string,
  ): Promise<MappingVersionType> {
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const target = await this.mappingRepo.findVersionById(tx, input.mappingVersionId);
      if (!target) {
        throw m360Error(M360ErrorCode.NotFound, `Mapping version "${input.mappingVersionId}" not found.`);
      }
      const def = await this.mappingRepo.findDefinitionById(tx, target.mappingDefinitionId, scopeWhere);
      if (!def) {
        throw m360Error(M360ErrorCode.Forbidden, 'You do not have access to this mapping definition.');
      }

      // Re-verify grammar safety prior to activation
      const parsed = declarativeMappingConfigSchema.safeParse(target.configJson);
      if (!parsed.success) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          `Mapping version v${target.versionNumber} failed declarative grammar check and cannot be activated.`,
        );
      }

      const reloadedDef = await this.mappingRepo.activateVersion(tx, target.id, principal.subject);
      const activated = reloadedDef.versions.find((v) => v.id === target.id) ?? target;

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.mapping_version.activate',
        objectType: 'MappingVersion',
        objectId: activated.id,
        correlationId,
        diff: {
          mappingDefinitionId: def.id,
          code: def.code,
          versionNumber: activated.versionNumber,
          configSha256: activated.configSha256,
        },
      });

      return mapMappingVersion(activated);
    });
  }
}
