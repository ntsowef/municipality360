import {
  type ConfigApproval,
  type ConfigItem,
  type ConfigVersion,
  Prisma as TenantPrisma,
} from '../generated/tenant-prisma/client.js';
import {
  ConfigApprovalDecision,
  ConfigProvenance,
  ConfigVersionStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export class OptimisticConcurrencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OptimisticConcurrencyError';
  }
}

export class EffectiveDateOverlapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EffectiveDateOverlapError';
  }
}

export interface ConfigItemWithVersions extends ConfigItem {
  versions: ConfigVersion[];
}

export interface ConfigVersionWithRelations extends ConfigVersion {
  item: ConfigItem;
  approvals: ConfigApproval[];
}

export interface ListConfigItemsOptions {
  domain?: string | null;
  first: number;
  afterComposite?: { domain: string; key: string } | null;
}

export interface CreateDraftConfigVersionData {
  domain: string;
  key: string;
  description?: string | null;
  schemaRef: string;
  body: TenantPrisma.InputJsonValue;
  bodySha256: string;
  provenance: ConfigProvenance;
  sourceCitation?: string | null;
  effectiveFrom: Date;
  effectiveTo?: Date | null;
  createdBy: string;
  isSynthetic?: boolean;
}

export interface TransitionConfigVersionData {
  id: string;
  expectedRowVersion: number;
  fromStatus: ConfigVersionStatus;
  toStatus: ConfigVersionStatus;
  submittedBy?: string;
  submittedAt?: Date;
}

export interface RecordConfigApprovalData {
  configVersionId: string;
  approverSubject: string;
  decision: ConfigApprovalDecision;
  reason: string;
}

export interface ResolvedConfigVersion {
  configItemId: string;
  configVersionId: string;
  domain: string;
  key: string;
  version: number;
  schemaRef: string;
  body: TenantPrisma.JsonValue;
  bodySha256: string;
  provenance: ConfigProvenance;
  sourceCitation: string | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isSynthetic: boolean;
}

function isExclusionViolation(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.message.includes('config_version_approved_no_overlap') || err.message.includes('23P01')) {
    return true;
  }
  const rec = err as unknown as Record<string, unknown>;
  const cause = rec['cause'];
  if (cause instanceof Error && isExclusionViolation(cause)) {
    return true;
  }
  const meta = rec['meta'] as Record<string, unknown> | undefined;
  const driverErr = meta?.['driverAdapterError'] as Record<string, unknown> | undefined;
  const causeObj = driverErr?.['cause'] as Record<string, unknown> | undefined;
  return causeObj?.['code'] === '23P01' || meta?.['code'] === '23P01';
}

/**
 * Tenant-scoped repository for `tenant.config_item`, `tenant.config_version`, and `tenant.config_approval`.
 * Accepts `TenantTx` only so every read and write runs under forced PostgreSQL RLS (AGENTS.md C2, ADR-0005).
 */
export class ConfigRepository {
  async listItems(
    tx: TenantTx,
    options: ListConfigItemsOptions,
  ): Promise<{ items: ConfigItemWithVersions[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.ConfigItemWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.domain) {
      andClauses.push({ domain: options.domain });
    }
    if (options.afterComposite) {
      const { domain, key } = options.afterComposite;
      andClauses.push({
        OR: [{ domain: { gt: domain } }, { AND: [{ domain }, { key: { gt: key } }] }],
      });
    }

    const rows = await tx.db.configItem.findMany({
      where: { AND: andClauses },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          take: 25,
        },
      },
      orderBy: [{ domain: 'asc' }, { key: 'asc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async findItemByDomainAndKey(
    tx: TenantTx,
    domain: string,
    key: string,
  ): Promise<ConfigItemWithVersions | null> {
    return tx.db.configItem.findFirst({
      where: { municipalityId: tx.tenantId, domain, key },
      include: {
        versions: {
          orderBy: { version: 'desc' },
        },
      },
    });
  }

  async findVersionById(tx: TenantTx, id: string): Promise<ConfigVersionWithRelations | null> {
    return tx.db.configVersion.findFirst({
      where: { municipalityId: tx.tenantId, id },
      include: {
        item: true,
        approvals: {
          orderBy: { at: 'asc' },
        },
      },
    });
  }

  /**
   * Upserts the parent `config_item` and creates the next sequential `draft` `config_version`
   * under a transaction-scoped advisory lock to keep per-item version numbering strictly monotonic.
   */
  async createDraftVersion(
    tx: TenantTx,
    data: CreateDraftConfigVersionData,
  ): Promise<ConfigVersionWithRelations> {
    const item = await tx.db.configItem.upsert({
      where: {
        municipalityId_domain_key: {
          municipalityId: tx.tenantId,
          domain: data.domain,
          key: data.key,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        domain: data.domain,
        key: data.key,
        description: data.description ?? null,
      },
      update: data.description !== undefined ? { description: data.description } : {},
    });

    const lockKey = `config_version:${tx.tenantId}:${item.id}`;
    await tx.db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    const latest = await tx.db.configVersion.findFirst({
      where: { municipalityId: tx.tenantId, configItemId: item.id },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? 0) + 1;

    return tx.db.configVersion.create({
      data: {
        municipalityId: tx.tenantId,
        configItemId: item.id,
        version: nextVersion,
        schemaRef: data.schemaRef,
        body: data.body,
        bodySha256: data.bodySha256,
        provenance: data.provenance,
        sourceCitation: data.sourceCitation ?? null,
        effectiveFrom: data.effectiveFrom,
        effectiveTo: data.effectiveTo ?? null,
        status: ConfigVersionStatus.draft,
        createdBy: data.createdBy,
        isSynthetic: data.isSynthetic ?? false,
      },
      include: {
        item: true,
        approvals: { orderBy: { at: 'asc' } },
      },
    });
  }

  /**
   * Transitions a configuration version using optimistic concurrency (`row_version = expectedRowVersion`).
   * PostgreSQL `btree_gist` exclusion constraint enforces zero overlapping approved periods atomically.
   */
  async transitionStatus(
    tx: TenantTx,
    input: TransitionConfigVersionData,
  ): Promise<ConfigVersionWithRelations> {
    try {
      const updated = await tx.db.configVersion.updateMany({
        where: {
          municipalityId: tx.tenantId,
          id: input.id,
          rowVersion: input.expectedRowVersion,
          status: input.fromStatus,
        },
        data: {
          status: input.toStatus,
          rowVersion: { increment: 1 },
          ...(input.submittedBy !== undefined ? { submittedBy: input.submittedBy } : {}),
          ...(input.submittedAt !== undefined ? { submittedAt: input.submittedAt } : {}),
        },
      });
      if (updated.count === 0) {
        throw new OptimisticConcurrencyError(
          `Configuration version ${input.id} could not transition from ${input.fromStatus} to ${input.toStatus}: stale rowVersion or unexpected state.`,
        );
      }
    } catch (err) {
      if (isExclusionViolation(err)) {
        throw new EffectiveDateOverlapError(
          `Approved configuration version ${input.id} overlaps an existing approved effective period for the same item.`,
        );
      }
      throw err;
    }

    const reloaded = await this.findVersionById(tx, input.id);
    if (!reloaded) {
      throw new OptimisticConcurrencyError(`Configuration version ${input.id} disappeared after transition.`);
    }
    return reloaded;
  }

  async recordApproval(tx: TenantTx, data: RecordConfigApprovalData): Promise<ConfigApproval> {
    return tx.db.configApproval.create({
      data: {
        municipalityId: tx.tenantId,
        configVersionId: data.configVersionId,
        approverSubject: data.approverSubject,
        decision: data.decision,
        reason: data.reason,
      },
    });
  }

  /**
   * Resolves the approved configuration version effective on `asOfDate` using half-open interval
   * semantics `[effective_from, effective_to)` (`effective_from` inclusive, `effective_to` exclusive).
   */
  async resolveApproved(
    tx: TenantTx,
    domain: string,
    key: string,
    asOfDate: Date,
  ): Promise<ResolvedConfigVersion | null> {
    const version = await tx.db.configVersion.findFirst({
      where: {
        municipalityId: tx.tenantId,
        status: ConfigVersionStatus.approved,
        effectiveFrom: { lte: asOfDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: asOfDate } }],
        item: {
          municipalityId: tx.tenantId,
          domain,
          key,
        },
      },
      include: { item: true },
      orderBy: { effectiveFrom: 'desc' },
    });

    if (!version) {
      return null;
    }

    return {
      configItemId: version.configItemId,
      configVersionId: version.id,
      domain: version.item.domain,
      key: version.item.key,
      version: version.version,
      schemaRef: version.schemaRef,
      body: version.body,
      bodySha256: version.bodySha256,
      provenance: version.provenance,
      sourceCitation: version.sourceCitation,
      effectiveFrom: version.effectiveFrom,
      effectiveTo: version.effectiveTo,
      isSynthetic: version.isSynthetic,
    };
  }

  /** Finds any approved versions whose `[effective_from, effective_to)` overlaps the candidate window. */
  async findOverlappingApproved(
    tx: TenantTx,
    configItemId: string,
    effectiveFrom: Date,
    effectiveTo: Date | null,
    excludeVersionId?: string,
  ): Promise<ConfigVersion[]> {
    const andClauses: TenantPrisma.ConfigVersionWhereInput[] = [
      { municipalityId: tx.tenantId },
      { configItemId },
      { status: ConfigVersionStatus.approved },
      // Overlap between half-open [A, B) and [C, D): A < D (or D is null) AND C < B (or B is null)
      { OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveFrom } }] },
    ];
    if (effectiveTo !== null) {
      andClauses.push({ effectiveFrom: { lt: effectiveTo } });
    }
    if (excludeVersionId) {
      andClauses.push({ id: { not: excludeVersionId } });
    }
    return tx.db.configVersion.findMany({
      where: { AND: andClauses },
      orderBy: { effectiveFrom: 'asc' },
    });
  }

  /** Lists all currently approved configuration versions (optionally filtered by domains) for pack export. */
  async listApprovedForExport(
    tx: TenantTx,
    domains?: readonly string[] | null,
  ): Promise<ConfigVersionWithRelations[]> {
    return tx.db.configVersion.findMany({
      where: {
        municipalityId: tx.tenantId,
        status: ConfigVersionStatus.approved,
        ...(domains && domains.length > 0
          ? { item: { municipalityId: tx.tenantId, domain: { in: [...domains] } } }
          : {}),
      },
      include: {
        item: true,
        approvals: { orderBy: { at: 'asc' } },
      },
      orderBy: [{ item: { domain: 'asc' } }, { item: { key: 'asc' } }, { effectiveFrom: 'asc' }],
    });
  }
}
