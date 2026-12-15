import type {
  FieldMapping,
  MappingDefinition,
  MappingVersion,
  Prisma as TenantPrisma,
  ValueMapping,
} from '../generated/tenant-prisma/client.js';
import { CanonicalEntityType, MappingVersionStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type MappingVersionWithRules = MappingVersion & {
  fieldMappings: FieldMapping[];
  valueMappings: ValueMapping[];
};

export type MappingDefinitionWithVersions = MappingDefinition & {
  sourceSystem: { id: string; code: string; name: string };
  versions: MappingVersionWithRules[];
};

export interface FieldMappingInputRow {
  sortOrder: number;
  sourcePath?: string | null;
  targetField: string;
  targetType: string;
  required: boolean;
  sourceTimezone?: string | null;
  defaultValueJson?: TenantPrisma.InputJsonValue | null;
  allowDefault: boolean;
  transformJson?: TenantPrisma.InputJsonValue | null;
  lookupDomain?: string | null;
  valueMapField?: string | null;
}

export interface ValueMappingInputRow {
  fieldName: string;
  sourceValue: string;
  targetValue: string;
  isDefault: boolean;
}

export interface CreateMappingDefinitionInput {
  sourceSystemId: string;
  sourceSchemaId?: string | null;
  sourceSchemaVersionId?: string | null;
  code: string;
  name: string;
  targetEntity: CanonicalEntityType;
  description?: string | null;
  configJson: TenantPrisma.InputJsonValue;
  configSha256: string;
  fieldMappings: readonly FieldMappingInputRow[];
  valueMappings: readonly ValueMappingInputRow[];
  createdBy: string;
  activateImmediately?: boolean;
  isSynthetic?: boolean;
}

export interface CreateMappingVersionInput {
  mappingDefinitionId: string;
  sourceSchemaVersionId?: string | null;
  configJson: TenantPrisma.InputJsonValue;
  configSha256: string;
  fieldMappings: readonly FieldMappingInputRow[];
  valueMappings: readonly ValueMappingInputRow[];
  createdBy: string;
}

const INCLUDE_MAPPING = {
  sourceSystem: { select: { id: true, code: true, name: true } },
  versions: {
    orderBy: { versionNumber: 'desc' as const },
    take: 15,
    include: {
      fieldMappings: { orderBy: { sortOrder: 'asc' as const } },
      valueMappings: { orderBy: [{ fieldName: 'asc' as const }, { sourceValue: 'asc' as const }] },
    },
  },
};

/**
 * Tenant-scoped repository for declarative Data Mapping Engine definitions, versions,
 * field mappings, and value mappings (`tenant.mapping_*`). Strictly `TenantTx`-only.
 */
export class DataMappingRepository {
  async listDefinitions(
    tx: TenantTx,
    opts: {
      sourceSystemId?: string;
      targetEntity?: CanonicalEntityType;
      limit: number;
      afterCode?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<MappingDefinitionWithVersions[]> {
    const where: TenantPrisma.MappingDefinitionWhereInput = {
      municipalityId: tx.tenantId,
      ...(opts.sourceSystemId ? { sourceSystemId: opts.sourceSystemId } : {}),
      ...(opts.targetEntity ? { targetEntity: opts.targetEntity } : {}),
      ...(opts.afterCode ? { code: { gt: opts.afterCode } } : {}),
      ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
    };

    return tx.db.mappingDefinition.findMany({
      where,
      include: INCLUDE_MAPPING,
      orderBy: { code: 'asc' },
      take: opts.limit + 1,
    });
  }

  async findDefinitionById(
    tx: TenantTx,
    id: string,
    sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput,
  ): Promise<MappingDefinitionWithVersions | null> {
    return tx.db.mappingDefinition.findFirst({
      where: {
        municipalityId: tx.tenantId,
        id,
        ...(sourceSystemScopeWhere ? { sourceSystem: sourceSystemScopeWhere } : {}),
      },
      include: INCLUDE_MAPPING,
    });
  }

  async findVersionById(
    tx: TenantTx,
    versionId: string,
  ): Promise<(MappingVersionWithRules & { mappingDefinition: MappingDefinition }) | null> {
    return tx.db.mappingVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: versionId },
      include: {
        mappingDefinition: true,
        fieldMappings: { orderBy: { sortOrder: 'asc' } },
        valueMappings: { orderBy: [{ fieldName: 'asc' }, { sourceValue: 'asc' }] },
      },
    });
  }

  async findActiveVersionForSourceAndEntity(
    tx: TenantTx,
    sourceSystemId: string,
    targetEntity: CanonicalEntityType,
  ): Promise<(MappingVersionWithRules & { mappingDefinition: MappingDefinition }) | null> {
    const def = await tx.db.mappingDefinition.findFirst({
      where: {
        municipalityId: tx.tenantId,
        sourceSystemId,
        targetEntity,
        activeVersionId: { not: null },
      },
    });
    if (!def?.activeVersionId) return null;
    return this.findVersionById(tx, def.activeVersionId);
  }

  async createDefinitionWithInitialVersion(
    tx: TenantTx,
    input: CreateMappingDefinitionInput,
  ): Promise<MappingDefinitionWithVersions> {
    const now = new Date();
    const def = await tx.db.mappingDefinition.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSystemId: input.sourceSystemId,
        sourceSchemaId: input.sourceSchemaId ?? null,
        code: input.code,
        name: input.name,
        targetEntity: input.targetEntity,
        description: input.description ?? null,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    const v1 = await tx.db.mappingVersion.create({
      data: {
        municipalityId: tx.tenantId,
        mappingDefinitionId: def.id,
        sourceSchemaVersionId: input.sourceSchemaVersionId ?? null,
        versionNumber: 1,
        configJson: input.configJson,
        configSha256: input.configSha256,
        status: input.activateImmediately ? MappingVersionStatus.active : MappingVersionStatus.draft,
        effectiveFrom: now,
        createdBy: input.createdBy,
        ...(input.activateImmediately
          ? { approvedBy: input.createdBy, approvedAt: now, activatedAt: now }
          : {}),
      },
    });

    await this.insertChildMappings(tx, v1.id, input.fieldMappings, input.valueMappings);

    if (input.activateImmediately) {
      await tx.db.mappingDefinition.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: def.id } },
        data: { activeVersionId: v1.id },
      });
    }

    const reloaded = await this.findDefinitionById(tx, def.id);
    if (!reloaded) throw new Error('Created MappingDefinition could not be reloaded.');
    return reloaded;
  }

  async createVersion(tx: TenantTx, input: CreateMappingVersionInput): Promise<MappingVersionWithRules> {
    const latest = await tx.db.mappingVersion.findFirst({
      where: { municipalityId: tx.tenantId, mappingDefinitionId: input.mappingDefinitionId },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersion = (latest?.versionNumber ?? 0) + 1;

    const created = await tx.db.mappingVersion.create({
      data: {
        municipalityId: tx.tenantId,
        mappingDefinitionId: input.mappingDefinitionId,
        sourceSchemaVersionId: input.sourceSchemaVersionId ?? null,
        versionNumber: nextVersion,
        configJson: input.configJson,
        configSha256: input.configSha256,
        status: MappingVersionStatus.draft,
        createdBy: input.createdBy,
      },
    });

    await this.insertChildMappings(tx, created.id, input.fieldMappings, input.valueMappings);

    const reloaded = await tx.db.mappingVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: created.id },
      include: {
        fieldMappings: { orderBy: { sortOrder: 'asc' } },
        valueMappings: { orderBy: [{ fieldName: 'asc' }, { sourceValue: 'asc' }] },
      },
    });
    if (!reloaded) throw new Error('Created MappingVersion could not be reloaded.');
    return reloaded;
  }

  async activateVersion(
    tx: TenantTx,
    mappingVersionId: string,
    approvedBy: string,
  ): Promise<MappingDefinitionWithVersions> {
    const version = await tx.db.mappingVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: mappingVersionId },
    });
    if (!version) throw new Error('MappingVersion not found.');

    const now = new Date();
    await tx.db.mappingVersion.updateMany({
      where: {
        municipalityId: tx.tenantId,
        mappingDefinitionId: version.mappingDefinitionId,
        status: MappingVersionStatus.active,
        id: { not: version.id },
      },
      data: { status: MappingVersionStatus.retired },
    });

    await tx.db.mappingVersion.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: version.id } },
      data: {
        status: MappingVersionStatus.active,
        approvedBy,
        approvedAt: now,
        activatedAt: now,
      },
    });

    await tx.db.mappingDefinition.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: version.mappingDefinitionId } },
      data: { activeVersionId: version.id, version: { increment: 1 } },
    });

    const reloaded = await this.findDefinitionById(tx, version.mappingDefinitionId);
    if (!reloaded) throw new Error('Activated MappingDefinition could not be reloaded.');
    return reloaded;
  }

  private async insertChildMappings(
    tx: TenantTx,
    mappingVersionId: string,
    fields: readonly FieldMappingInputRow[],
    values: readonly ValueMappingInputRow[],
  ): Promise<void> {
    if (fields.length > 0) {
      await tx.db.fieldMapping.createMany({
        data: fields.map((f) => ({
          municipalityId: tx.tenantId,
          mappingVersionId,
          sortOrder: f.sortOrder,
          sourcePath: f.sourcePath ?? null,
          targetField: f.targetField,
          targetType: f.targetType,
          required: f.required,
          sourceTimezone: f.sourceTimezone ?? null,
          ...(f.defaultValueJson !== undefined && f.defaultValueJson !== null
            ? { defaultValueJson: f.defaultValueJson }
            : {}),
          allowDefault: f.allowDefault,
          ...(f.transformJson !== undefined && f.transformJson !== null
            ? { transformJson: f.transformJson }
            : {}),
          lookupDomain: f.lookupDomain ?? null,
          valueMapField: f.valueMapField ?? null,
        })),
      });
    }

    if (values.length > 0) {
      await tx.db.valueMapping.createMany({
        data: values.map((v) => ({
          municipalityId: tx.tenantId,
          mappingVersionId,
          fieldName: v.fieldName,
          sourceValue: v.sourceValue,
          targetValue: v.targetValue,
          isDefault: v.isDefault,
        })),
        skipDuplicates: true,
      });
    }
  }
}
