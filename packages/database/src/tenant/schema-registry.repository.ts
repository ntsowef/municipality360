import type {
  Prisma as TenantPrisma,
  SchemaVersion,
  SourceSchema,
} from '../generated/tenant-prisma/client.js';
import { SchemaCompatibilityMode, SchemaVersionStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type SourceSchemaWithVersions = SourceSchema & {
  sourceSystem: { id: string; code: string; name: string };
  versions: SchemaVersion[];
};

export interface CreateSourceSchemaInput {
  sourceSystemId: string;
  code: string;
  entityName: string;
  description?: string | null;
  schemaHash: string;
  fieldsJson: TenantPrisma.InputJsonValue;
  compatibilityMode?: SchemaCompatibilityMode;
  effectiveFrom?: Date;
  createdBy: string;
  activateImmediately?: boolean;
  isSynthetic?: boolean;
}

export interface CreateSchemaVersionInput {
  sourceSchemaId: string;
  schemaHash: string;
  fieldsJson: TenantPrisma.InputJsonValue;
  compatibilityMode?: SchemaCompatibilityMode;
  compatibilityReportJson?: TenantPrisma.InputJsonValue | null;
  effectiveFrom?: Date;
  createdBy: string;
}

const INCLUDE_SCHEMA = {
  sourceSystem: { select: { id: true, code: true, name: true } },
  versions: { orderBy: { versionNumber: 'desc' as const }, take: 20 },
};

/**
 * Tenant-scoped repository for Schema Registry (`tenant.source_schema`, `tenant.schema_version`).
 * Strictly accepts `TenantTx` only (AGENTS.md C2).
 */
export class SchemaRegistryRepository {
  async listSchemas(
    tx: TenantTx,
    opts: {
      sourceSystemId?: string;
      status?: SchemaVersionStatus;
      limit: number;
      afterCode?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<SourceSchemaWithVersions[]> {
    const where: TenantPrisma.SourceSchemaWhereInput = {
      municipalityId: tx.tenantId,
      ...(opts.sourceSystemId ? { sourceSystemId: opts.sourceSystemId } : {}),
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.afterCode ? { code: { gt: opts.afterCode } } : {}),
      ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
    };

    return tx.db.sourceSchema.findMany({
      where,
      include: INCLUDE_SCHEMA,
      orderBy: { code: 'asc' },
      take: opts.limit + 1,
    });
  }

  async findById(
    tx: TenantTx,
    id: string,
    sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput,
  ): Promise<SourceSchemaWithVersions | null> {
    return tx.db.sourceSchema.findFirst({
      where: {
        municipalityId: tx.tenantId,
        id,
        ...(sourceSystemScopeWhere ? { sourceSystem: sourceSystemScopeWhere } : {}),
      },
      include: INCLUDE_SCHEMA,
    });
  }

  async findVersionById(
    tx: TenantTx,
    versionId: string,
  ): Promise<(SchemaVersion & { sourceSchema: SourceSchema }) | null> {
    return tx.db.schemaVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: versionId },
      include: { sourceSchema: true },
    });
  }

  async findActiveVersionForSourceEntity(
    tx: TenantTx,
    sourceSystemId: string,
    entityName: string,
  ): Promise<(SchemaVersion & { sourceSchema: SourceSchema }) | null> {
    const schema = await tx.db.sourceSchema.findFirst({
      where: {
        municipalityId: tx.tenantId,
        sourceSystemId,
        entityName,
        status: SchemaVersionStatus.active,
      },
      include: {
        versions: {
          where: { status: SchemaVersionStatus.active },
          orderBy: { versionNumber: 'desc' },
          take: 1,
        },
      },
    });
    const active = schema?.versions[0];
    if (!schema || !active) return null;
    return { ...active, sourceSchema: schema };
  }

  async createSchemaWithInitialVersion(
    tx: TenantTx,
    input: CreateSourceSchemaInput,
  ): Promise<SourceSchemaWithVersions> {
    const now = new Date();
    const schema = await tx.db.sourceSchema.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSystemId: input.sourceSystemId,
        code: input.code,
        entityName: input.entityName,
        description: input.description ?? null,
        status: input.activateImmediately ? SchemaVersionStatus.active : SchemaVersionStatus.draft,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    const v1 = await tx.db.schemaVersion.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSchemaId: schema.id,
        versionNumber: 1,
        schemaHash: input.schemaHash,
        fieldsJson: input.fieldsJson,
        compatibilityMode: input.compatibilityMode ?? SchemaCompatibilityMode.backward,
        status: input.activateImmediately ? SchemaVersionStatus.active : SchemaVersionStatus.draft,
        effectiveFrom: input.effectiveFrom ?? now,
        createdBy: input.createdBy,
        ...(input.activateImmediately ? { activatedBy: input.createdBy, activatedAt: now } : {}),
      },
    });

    if (input.activateImmediately) {
      await tx.db.sourceSchema.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: schema.id } },
        data: { activeVersionId: v1.id },
      });
    }

    const loaded = await this.findById(tx, schema.id);
    if (!loaded) throw new Error('Created SourceSchema could not be reloaded.');
    return loaded;
  }

  async createVersion(tx: TenantTx, input: CreateSchemaVersionInput): Promise<SchemaVersion> {
    const latest = await tx.db.schemaVersion.findFirst({
      where: { municipalityId: tx.tenantId, sourceSchemaId: input.sourceSchemaId },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersion = (latest?.versionNumber ?? 0) + 1;

    return tx.db.schemaVersion.create({
      data: {
        municipalityId: tx.tenantId,
        sourceSchemaId: input.sourceSchemaId,
        versionNumber: nextVersion,
        schemaHash: input.schemaHash,
        fieldsJson: input.fieldsJson,
        compatibilityMode: input.compatibilityMode ?? SchemaCompatibilityMode.backward,
        ...(input.compatibilityReportJson !== undefined && input.compatibilityReportJson !== null
          ? { compatibilityReportJson: input.compatibilityReportJson }
          : {}),
        status: SchemaVersionStatus.draft,
        effectiveFrom: input.effectiveFrom ?? new Date(),
        createdBy: input.createdBy,
      },
    });
  }

  async activateVersion(
    tx: TenantTx,
    schemaVersionId: string,
    activatedBy: string,
    compatibilityReportJson?: TenantPrisma.InputJsonValue | null,
  ): Promise<SourceSchemaWithVersions> {
    const version = await tx.db.schemaVersion.findFirst({
      where: { municipalityId: tx.tenantId, id: schemaVersionId },
    });
    if (!version) throw new Error('SchemaVersion not found.');

    const now = new Date();
    await tx.db.schemaVersion.updateMany({
      where: {
        municipalityId: tx.tenantId,
        sourceSchemaId: version.sourceSchemaId,
        status: SchemaVersionStatus.active,
        id: { not: version.id },
      },
      data: { status: SchemaVersionStatus.deprecated, effectiveTo: now },
    });

    await tx.db.schemaVersion.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: version.id } },
      data: {
        status: SchemaVersionStatus.active,
        activatedBy,
        activatedAt: now,
        ...(compatibilityReportJson !== undefined && compatibilityReportJson !== null
          ? { compatibilityReportJson }
          : {}),
      },
    });

    await tx.db.sourceSchema.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: version.sourceSchemaId } },
      data: {
        activeVersionId: version.id,
        status: SchemaVersionStatus.active,
        version: { increment: 1 },
      },
    });

    const reloaded = await this.findById(tx, version.sourceSchemaId);
    if (!reloaded) throw new Error('Activated SourceSchema could not be reloaded.');
    return reloaded;
  }
}
