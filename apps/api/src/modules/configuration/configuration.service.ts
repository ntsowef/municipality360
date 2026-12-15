import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  ConfigApprovalDecision,
  ConfigProvenance,
  ConfigRepository,
  ConfigVersionStatus,
  EffectiveDateOverlapError,
  IdempotencyRepository,
  OptimisticConcurrencyError,
  OutboxRepository,
  type ConfigItemWithVersions,
  type ConfigVersionWithRelations,
  type ResolvedConfigVersion,
  type TenantPrisma,
} from '@m360/database';
import { assertSegregatedActors, SegregationOfDutiesError, type AppAbility } from '@m360/permissions';
import { QueueName } from '@m360/shared-types';
import {
  canonicalConfigHash,
  computeConfigDiff,
  listConfigSchemas,
  parseConfigPackYaml,
  serializeConfigPackYaml,
  validateConfigBody,
  type ConfigDomain,
  type ConfigPackItem,
} from '@m360/validation';
import type { Queue } from 'bullmq';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ConfigDryRunResultType,
  ConfigItemType,
  ConfigPackExportType,
  ConfigPackImportResultType,
  ConfigSchemaType,
  ConfigVersionType,
  CreateConfigVersionInput,
  DecideConfigVersionInput,
  ImportConfigPackInput,
  ResolvedConfigurationType,
  RetireConfigVersionInput,
  SubmitConfigVersionInput,
} from './configuration.types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CACHE_TTL_SECONDS = 60;

/**
 * Pluggable dry-run handler hook for downstream engines (Phase 3 rules / indicators, E5-7 / CFG-5).
 */
export interface ConfigDryRunHandler {
  evaluate(input: {
    tenant: ResolvedTenantContext;
    version: ConfigVersionWithRelations;
    activeBaseline: ResolvedConfigVersion | null;
  }): Promise<{ warnings: string[] }>;
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseIsoDateOnly(value: string, fieldName: string): Date {
  const datePart = value.slice(0, 10);
  if (!DATE_RE.test(datePart)) {
    throw m360Error(M360ErrorCode.BadUserInput, `${fieldName} must be an ISO date (YYYY-MM-DD).`);
  }
  const parsed = new Date(`${datePart}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw m360Error(M360ErrorCode.BadUserInput, `${fieldName} is not a valid calendar date.`);
  }
  return parsed;
}

function toGraphqlVersion(row: ConfigVersionWithRelations): ConfigVersionType {
  return {
    id: row.id,
    configItemId: row.configItemId,
    domain: row.item.domain,
    key: row.item.key,
    version: row.version,
    schemaRef: row.schemaRef,
    body: row.body,
    bodySha256: row.bodySha256,
    provenance: row.provenance,
    sourceCitation: row.sourceCitation,
    effectiveFrom: formatDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? formatDate(row.effectiveTo) : null,
    status: row.status,
    createdBy: row.createdBy,
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt,
    isSynthetic: row.isSynthetic,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rowVersion: row.rowVersion,
    approvals: row.approvals.map((a) => ({
      id: a.id,
      approverSubject: a.approverSubject,
      decision: a.decision,
      reason: a.reason,
      at: a.at,
    })),
  };
}

function toGraphqlItem(item: ConfigItemWithVersions): ConfigItemType {
  return {
    id: item.id,
    domain: item.domain,
    key: item.key,
    description: item.description,
    versions: item.versions.map((v) => ({
      id: v.id,
      configItemId: v.configItemId,
      domain: item.domain,
      key: item.key,
      version: v.version,
      schemaRef: v.schemaRef,
      body: v.body,
      bodySha256: v.bodySha256,
      provenance: v.provenance,
      sourceCitation: v.sourceCitation,
      effectiveFrom: formatDate(v.effectiveFrom),
      effectiveTo: v.effectiveTo ? formatDate(v.effectiveTo) : null,
      status: v.status,
      createdBy: v.createdBy,
      submittedBy: v.submittedBy,
      submittedAt: v.submittedAt,
      isSynthetic: v.isSynthetic,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      rowVersion: v.rowVersion,
      approvals: [],
    })),
  };
}

function toResolvedGraphql(row: ResolvedConfigVersion, fromCache: boolean): ResolvedConfigurationType {
  return {
    configItemId: row.configItemId,
    configVersionId: row.configVersionId,
    domain: row.domain,
    key: row.key,
    version: row.version,
    schemaRef: row.schemaRef,
    body: row.body,
    bodySha256: row.bodySha256,
    provenance: row.provenance,
    sourceCitation: row.sourceCitation,
    effectiveFrom: formatDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? formatDate(row.effectiveTo) : null,
    isSynthetic: row.isSynthetic,
    fromCache,
  };
}

interface CachedResolvedPayload {
  found: boolean;
  value?: {
    configItemId: string;
    configVersionId: string;
    domain: string;
    key: string;
    version: number;
    schemaRef: string;
    body: unknown;
    bodySha256: string;
    provenance: ConfigProvenance;
    sourceCitation: string | null;
    effectiveFrom: string;
    effectiveTo: string | null;
    isSynthetic: boolean;
  };
}

/**
 * Application service for the versioned, effective-dated municipal configuration engine
 * (ADR-0005, E5-1..E5-7; CFG-1..7).
 *
 * All database traffic runs through `TenantContextService.runInTenant` (`TenantTx` + forced RLS).
 * `resolveConfig` uses tenant-namespaced Valkey cache keys with O(1) epoch invalidation on approve/retire.
 */
@Injectable()
export class ConfigurationService {
  private readonly configRepo = new ConfigRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();
  private readonly dryRunHandlers = new Map<string, ConfigDryRunHandler[]>();

  constructor(
    private readonly tenancy: TenantContextService,
    @InjectQueue(QueueName.Platform) private readonly platformQueue: Queue,
  ) {}

  /** Registers an optional domain-specific dry-run hook (used by Rules/Indicators in Phase 3, E5-7). */
  registerDryRunHandler(domain: string, handler: ConfigDryRunHandler): void {
    const list = this.dryRunHandlers.get(domain) ?? [];
    list.push(handler);
    this.dryRunHandlers.set(domain, list);
  }

  listSchemas(
    ability: AppAbility,
    domain: string | null | undefined,
    first: number,
    after?: string | null,
  ): Connection<ConfigSchemaType> {
    if (!ability.can('read', 'ConfigItem')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view configuration schemas.');
    }
    const all = listConfigSchemas(domain ?? undefined).sort((a, b) => a.schemaRef.localeCompare(b.schemaRef));
    let startIdx = 0;
    if (after) {
      const afterRef = decodeCursor(after);
      if (!afterRef) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      startIdx = all.findIndex((s) => s.schemaRef > afterRef);
      if (startIdx === -1) {
        return { edges: [], pageInfo: { hasNextPage: false, endCursor: null } };
      }
    }
    const slice = all.slice(startIdx, startIdx + first + 1);
    const hasNextPage = slice.length > first;
    const page = hasNextPage ? slice.slice(0, first) : slice;
    const edges = page.map((node) => ({
      cursor: encodeCursor(node.schemaRef),
      node,
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async listItems(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    domain: string | null | undefined,
    first: number,
    after?: string | null,
  ): Promise<Connection<ConfigItemType>> {
    if (!ability.can('read', 'ConfigItem')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to list configuration items.');
    }

    let afterComposite: { domain: string; key: string } | null = null;
    if (after) {
      const decoded = decodeCursor(after);
      if (!decoded || !decoded.includes(':')) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      const sep = decoded.indexOf(':');
      afterComposite = { domain: decoded.slice(0, sep), key: decoded.slice(sep + 1) };
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.configRepo.listItems(tx, { domain: domain ?? null, first, afterComposite }),
    );
    const edges = items.map((item) => ({
      cursor: encodeCursor(`${item.domain}:${item.key}`),
      node: toGraphqlItem(item),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async getVersion(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<ConfigVersionType | null> {
    if (!ability.can('read', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read configuration versions.');
    }
    if (!UUID_RE.test(id)) {
      return null;
    }
    const row = await this.tenancy.runInTenant(tenant, (tx) => this.configRepo.findVersionById(tx, id));
    return row ? toGraphqlVersion(row) : null;
  }

  /**
   * Resolves the approved configuration version effective on `asOf` (`[effective_from, effective_to)`),
   * backed by a strictly tenant-namespaced Valkey cache with O(1) epoch invalidation (E5-4, CFG-4).
   */
  async resolveConfig(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    domain: string,
    key: string,
    asOf?: string | null,
  ): Promise<ResolvedConfigurationType | null> {
    if (!ability.can('read', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to resolve configuration.');
    }
    const asOfDate = asOf
      ? parseIsoDateOnly(asOf, 'asOf')
      : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
    const asOfStr = formatDate(asOfDate);

    const cached = await this.readCache(tenant.tenantId, domain, key, asOfStr);
    if (cached !== undefined) {
      if (!cached.found || !cached.value) {
        return null;
      }
      return { ...cached.value, fromCache: true };
    }

    const row = await this.tenancy.runInTenant(tenant, (tx) =>
      this.configRepo.resolveApproved(tx, domain, key, asOfDate),
    );

    await this.writeCache(tenant.tenantId, domain, key, asOfStr, row);
    return row ? toResolvedGraphql(row, false) : null;
  }

  async createDraft(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateConfigVersionInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<ConfigVersionType> {
    if (!ability.can('create', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create configuration drafts.');
    }

    const validation = validateConfigBody(input.domain, input.schemaRef, input.body);
    if (!validation.valid || !validation.parsed) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Configuration body failed schema validation: ${validation.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
      );
    }

    const effectiveFrom = parseIsoDateOnly(input.effectiveFrom, 'effectiveFrom');
    const effectiveTo = input.effectiveTo ? parseIsoDateOnly(input.effectiveTo, 'effectiveTo') : null;
    if (effectiveTo && effectiveTo <= effectiveFrom) {
      throw m360Error(M360ErrorCode.BadUserInput, 'effectiveTo must be strictly after effectiveFrom.');
    }

    const bodySha256 = canonicalConfigHash(validation.parsed);
    const requestHash = idempotencyKey
      ? computeRequestHash('createConfigVersion', {
          domain: input.domain,
          key: input.key,
          schemaRef: input.schemaRef,
          bodySha256,
          provenance: input.provenance,
          effectiveFrom: formatDate(effectiveFrom),
          effectiveTo: effectiveTo ? formatDate(effectiveTo) : null,
        })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<ConfigVersionType>(tx, idempotencyKey, requestHash);
        if (decision.kind === 'replay') {
          return decision.response;
        }
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            decision.reason === 'PAYLOAD_MISMATCH'
              ? 'Idempotency-Key was already used with a different request payload.'
              : 'A request with this Idempotency-Key is currently in progress.',
          );
        }
      }

      const created = await this.configRepo.createDraftVersion(tx, {
        domain: input.domain,
        key: input.key,
        description: input.description ?? null,
        schemaRef: input.schemaRef,
        body: validation.parsed as TenantPrisma.InputJsonValue,
        bodySha256,
        provenance: input.provenance,
        sourceCitation: input.sourceCitation ?? null,
        effectiveFrom,
        effectiveTo,
        createdBy: principal.subject,
        isSynthetic: tenant.isDemo,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'config_version.create_draft',
        objectType: 'ConfigVersion',
        objectId: created.id,
        diff: {
          domain: created.item.domain,
          key: created.item.key,
          version: created.version,
          schemaRef: created.schemaRef,
          bodySha256: created.bodySha256,
          effectiveFrom: formatDate(created.effectiveFrom),
          effectiveTo: created.effectiveTo ? formatDate(created.effectiveTo) : null,
        },
        correlationId,
      });

      await this.outboxRepo.publish(tx, {
        topic: 'config.version.drafted',
        payload: {
          configVersionId: created.id,
          domain: created.item.domain,
          key: created.item.key,
          version: created.version,
          bodySha256: created.bodySha256,
        },
        correlationId,
      });

      const dto = toGraphqlVersion(created);
      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
      }
      return dto;
    });
  }

  async submitVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: SubmitConfigVersionInput,
    correlationId: string,
  ): Promise<ConfigVersionType> {
    if (!ability.can('submit', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to submit configuration versions.');
    }

    try {
      return await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.configRepo.findVersionById(tx, input.id);
        if (!existing) {
          throw m360Error(M360ErrorCode.NotFound, 'Configuration version not found.');
        }

        const validation = validateConfigBody(existing.item.domain, existing.schemaRef, existing.body);
        if (!validation.valid) {
          throw m360Error(
            M360ErrorCode.BadUserInput,
            `Configuration version failed validation prior to submission: ${validation.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
          );
        }

        const updated = await this.configRepo.transitionStatus(tx, {
          id: existing.id,
          expectedRowVersion: input.expectedRowVersion,
          fromStatus: ConfigVersionStatus.draft,
          toStatus: ConfigVersionStatus.in_review,
          submittedBy: principal.subject,
          submittedAt: new Date(),
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'config_version.submit',
          objectType: 'ConfigVersion',
          objectId: updated.id,
          diff: {
            from: ConfigVersionStatus.draft,
            to: ConfigVersionStatus.in_review,
            domain: updated.item.domain,
            key: updated.item.key,
            version: updated.version,
          },
          correlationId,
        });

        await this.outboxRepo.publish(tx, {
          topic: 'config.version.submitted',
          payload: {
            configVersionId: updated.id,
            domain: updated.item.domain,
            key: updated.item.key,
            version: updated.version,
          },
          correlationId,
        });

        return toGraphqlVersion(updated);
      });
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  /**
   * Maker-checker approval or rejection of a submitted configuration version (E5-3, CFG-3).
   * Enforces segregation of duties (approver != author AND approver != submitter), PostgreSQL
   * non-overlapping period exclusion, full before/after audit logging, and O(1) cache invalidation.
   */
  async decideVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DecideConfigVersionInput,
    correlationId: string,
  ): Promise<ConfigVersionType> {
    if (!ability.can('approve', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to decide configuration versions.');
    }

    try {
      const { dto, invalidate } = await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.configRepo.findVersionById(tx, input.id);
        if (!existing) {
          throw m360Error(M360ErrorCode.NotFound, 'Configuration version not found.');
        }

        // Maker-checker segregation of duties (CFG-3, IAM-4): author/submitter cannot decide their own version.
        try {
          assertSegregatedActors(existing.createdBy, principal.subject, 'configuration author and approver');
          if (existing.submittedBy) {
            assertSegregatedActors(
              existing.submittedBy,
              principal.subject,
              'configuration submitter and approver',
            );
          }
        } catch (err) {
          if (err instanceof SegregationOfDutiesError) {
            throw m360Error(M360ErrorCode.Forbidden, err.message);
          }
          throw err;
        }

        const previousApproved = await this.configRepo.resolveApproved(
          tx,
          existing.item.domain,
          existing.item.key,
          existing.effectiveFrom,
        );

        const targetStatus =
          input.decision === ConfigApprovalDecision.approved
            ? ConfigVersionStatus.approved
            : ConfigVersionStatus.rejected;

        const transitioned = await this.configRepo.transitionStatus(tx, {
          id: existing.id,
          expectedRowVersion: input.expectedRowVersion,
          fromStatus: ConfigVersionStatus.in_review,
          toStatus: targetStatus,
        });

        await this.configRepo.recordApproval(tx, {
          configVersionId: transitioned.id,
          approverSubject: principal.subject,
          decision: input.decision,
          reason: input.reason.trim(),
        });

        const reloaded = await this.configRepo.findVersionById(tx, transitioned.id);
        if (!reloaded) {
          throw m360Error(M360ErrorCode.NotFound, 'Configuration version not found after decision.');
        }

        // MUNICIPAL_CONFIGURATION §5: configuration changes record full before/after bodies in the audit log.
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action:
            input.decision === ConfigApprovalDecision.approved
              ? 'config_version.approve'
              : 'config_version.reject',
          objectType: 'ConfigVersion',
          objectId: reloaded.id,
          diff: {
            domain: reloaded.item.domain,
            key: reloaded.item.key,
            version: reloaded.version,
            decision: input.decision,
            reason: input.reason.trim(),
            beforeBody: previousApproved?.body ?? null,
            afterBody: reloaded.body,
            bodySha256: reloaded.bodySha256,
          },
          correlationId,
        });

        await this.outboxRepo.publish(tx, {
          topic:
            input.decision === ConfigApprovalDecision.approved
              ? 'config.version.approved'
              : 'config.version.rejected',
          payload: {
            configVersionId: reloaded.id,
            domain: reloaded.item.domain,
            key: reloaded.item.key,
            version: reloaded.version,
            bodySha256: reloaded.bodySha256,
          },
          correlationId,
        });

        return {
          dto: toGraphqlVersion(reloaded),
          invalidate:
            input.decision === ConfigApprovalDecision.approved
              ? { domain: reloaded.item.domain, key: reloaded.item.key }
              : null,
        };
      });

      if (invalidate) {
        await this.invalidateCache(tenant.tenantId, invalidate.domain, invalidate.key);
      }
      return dto;
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError || err instanceof EffectiveDateOverlapError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async retireVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RetireConfigVersionInput,
    correlationId: string,
  ): Promise<ConfigVersionType> {
    if (!ability.can('approve', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to retire configuration versions.');
    }

    try {
      const { dto, domain, key } = await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.configRepo.findVersionById(tx, input.id);
        if (!existing) {
          throw m360Error(M360ErrorCode.NotFound, 'Configuration version not found.');
        }

        const updated = await this.configRepo.transitionStatus(tx, {
          id: existing.id,
          expectedRowVersion: input.expectedRowVersion,
          fromStatus: ConfigVersionStatus.approved,
          toStatus: ConfigVersionStatus.retired,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'config_version.retire',
          objectType: 'ConfigVersion',
          objectId: updated.id,
          diff: {
            domain: updated.item.domain,
            key: updated.item.key,
            version: updated.version,
            reason: input.reason.trim(),
          },
          correlationId,
        });

        await this.outboxRepo.publish(tx, {
          topic: 'config.version.retired',
          payload: {
            configVersionId: updated.id,
            domain: updated.item.domain,
            key: updated.item.key,
            version: updated.version,
          },
          correlationId,
        });

        return {
          dto: toGraphqlVersion(updated),
          domain: updated.item.domain,
          key: updated.item.key,
        };
      });

      await this.invalidateCache(tenant.tenantId, domain, key);
      return dto;
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  /**
   * Dry-run validation and impact preview (E5-7, CFG-5): validates schema, computes structural diff
   * against the currently approved version, detects overlapping effective windows, and invokes any
   * registered domain dry-run hooks (Phase 3 rules/indicators). Never mutates state.
   */
  async dryRunVersion(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<ConfigDryRunResultType> {
    if (!ability.can('read', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to dry-run configuration versions.');
    }
    if (!UUID_RE.test(id)) {
      throw m360Error(M360ErrorCode.NotFound, 'Configuration version not found.');
    }

    const { version, overlapping, activeBaseline } = await this.tenancy.runInTenant(tenant, async (tx) => {
      const candidate = await this.configRepo.findVersionById(tx, id);
      if (!candidate) {
        throw m360Error(M360ErrorCode.NotFound, 'Configuration version not found.');
      }
      const overlaps = await this.configRepo.findOverlappingApproved(
        tx,
        candidate.configItemId,
        candidate.effectiveFrom,
        candidate.effectiveTo,
        candidate.id,
      );
      const baseline = await this.configRepo.resolveApproved(
        tx,
        candidate.item.domain,
        candidate.item.key,
        candidate.effectiveFrom,
      );
      return { version: candidate, overlapping: overlaps, activeBaseline: baseline };
    });

    const validation = validateConfigBody(version.item.domain, version.schemaRef, version.body);
    const diff = computeConfigDiff(activeBaseline?.body ?? null, version.body);
    const warnings: string[] = [];

    if (overlapping.length > 0) {
      warnings.push(
        `Effective window overlaps ${overlapping.length} approved version(s): retire or adjust dates before approving.`,
      );
    }
    if (version.provenance === ConfigProvenance.m360_suggested) {
      warnings.push(
        'Value carries provenance m360_suggested — confirm against municipal council policy before approval.',
      );
    }

    const handlers = this.dryRunHandlers.get(version.item.domain) ?? [];
    for (const handler of handlers) {
      const outcome = await handler.evaluate({ tenant, version, activeBaseline });
      warnings.push(...outcome.warnings);
    }

    return {
      configVersionId: version.id,
      valid: validation.valid && overlapping.length === 0,
      schemaIssues: validation.issues.map((i) => `${i.path}: ${i.message}`),
      overlappingApprovedVersionIds: overlapping.map((o) => o.id),
      comparedToVersionId: activeBaseline?.configVersionId ?? null,
      comparedToVersionNumber: activeBaseline?.version ?? null,
      hasChanges: diff.hasChanges,
      addedCount: diff.addedCount,
      removedCount: diff.removedCount,
      changedCount: diff.changedCount,
      changes: diff.changes,
      warnings,
    };
  }

  /** Exports active approved tenant configuration items as a canonical SHA-256-hashed YAML pack (E5-6, CFG-6). */
  async exportPack(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    domains?: readonly string[] | null,
  ): Promise<ConfigPackExportType> {
    if (!ability.can('read', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to export configuration packs.');
    }

    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.configRepo.listApprovedForExport(tx, domains),
    );
    const packItems: ConfigPackItem[] = rows.map((row) => ({
      domain: row.item.domain as ConfigDomain,
      key: row.item.key,
      ...(row.item.description ? { description: row.item.description } : {}),
      schemaRef: row.schemaRef,
      provenance: row.provenance,
      sourceCitation: row.sourceCitation ?? 'Exported from approved tenant configuration.',
      effectiveFrom: formatDate(row.effectiveFrom),
      effectiveTo: row.effectiveTo ? formatDate(row.effectiveTo) : null,
      body: row.body as Record<string, unknown>,
    }));

    const generatedAt = new Date().toISOString();
    const packId = `${tenant.slug}-export-${generatedAt.slice(0, 10)}`;
    const title = `Approved configuration export (${tenant.slug})`;
    const { yaml, itemsSha256 } = serializeConfigPackYaml({
      packId,
      title,
      generatedAt,
      items: packItems,
    });

    return {
      packId,
      title,
      generatedAt,
      itemsSha256,
      itemCount: packItems.length,
      yaml,
    };
  }

  /**
   * Imports a YAML configuration pack strictly as DRAFT versions (E5-6, CFG-6).
   * Packs never auto-activate; every imported item must pass maker-checker review and approval.
   */
  async importPack(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportConfigPackInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<ConfigPackImportResultType> {
    if (!ability.can('create', 'ConfigVersion')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to import configuration packs.');
    }

    const parsed = parseConfigPackYaml(input.yaml);
    if (!parsed.valid || !parsed.pack) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Configuration pack failed validation: ${parsed.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
      );
    }

    const pack = parsed.pack;
    const requestHash = idempotencyKey
      ? computeRequestHash('importConfigPack', { packId: pack.packId, itemsSha256: pack.itemsSha256 })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<ConfigPackImportResultType>(
          tx,
          idempotencyKey,
          requestHash,
        );
        if (decision.kind === 'replay') {
          return decision.response;
        }
        if (decision.kind === 'conflict') {
          throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key conflict on importConfigPack.');
        }
      }

      const createdVersions: ConfigVersionType[] = [];
      for (const item of pack.items) {
        const effectiveFrom = parseIsoDateOnly(item.effectiveFrom, 'effectiveFrom');
        const effectiveTo = item.effectiveTo ? parseIsoDateOnly(item.effectiveTo, 'effectiveTo') : null;
        const bodySha256 = canonicalConfigHash(item.body);

        const created = await this.configRepo.createDraftVersion(tx, {
          domain: item.domain,
          key: item.key,
          description: item.description ?? null,
          schemaRef: item.schemaRef,
          body: item.body as TenantPrisma.InputJsonValue,
          bodySha256,
          provenance: item.provenance,
          sourceCitation: item.sourceCitation,
          effectiveFrom,
          effectiveTo,
          createdBy: principal.subject,
          isSynthetic: tenant.isDemo,
        });
        createdVersions.push(toGraphqlVersion(created));
      }

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'config_pack.import_drafts',
        objectType: 'ConfigPack',
        objectId: pack.packId,
        diff: {
          packId: pack.packId,
          itemsSha256: pack.itemsSha256,
          draftsCreated: createdVersions.length,
          versionIds: createdVersions.map((v) => v.id),
        },
        correlationId,
      });

      await this.outboxRepo.publish(tx, {
        topic: 'config.pack.imported',
        payload: {
          packId: pack.packId,
          itemsSha256: pack.itemsSha256,
          draftsCreated: createdVersions.length,
        },
        correlationId,
      });

      const response: ConfigPackImportResultType = {
        packId: pack.packId,
        itemsSha256: pack.itemsSha256,
        draftsCreated: createdVersions.length,
        versions: createdVersions,
      };
      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, response);
      }
      return response;
    });
  }

  private epochKey(tenantId: string, domain: string, key: string): string {
    return `m360:cfgver:${tenantId}:${domain}:${key}`;
  }

  private entryKey(tenantId: string, domain: string, key: string, epoch: string, asOf: string): string {
    return `m360:cfg:${tenantId}:${domain}:${key}:v${epoch}:${asOf}`;
  }

  private async valkeyClient(): Promise<{
    get: (key: string) => Promise<string | null>;
    set: (...args: (string | number)[]) => Promise<string | null>;
    incr: (key: string) => Promise<number>;
  }> {
    return (await this.platformQueue.getBackend().client) as unknown as {
      get: (key: string) => Promise<string | null>;
      set: (...args: (string | number)[]) => Promise<string | null>;
      incr: (key: string) => Promise<number>;
    };
  }

  private async readCache(
    tenantId: string,
    domain: string,
    key: string,
    asOf: string,
  ): Promise<CachedResolvedPayload | undefined> {
    try {
      const client = await this.valkeyClient();
      const epoch = (await client.get(this.epochKey(tenantId, domain, key))) ?? '0';
      const raw = await client.get(this.entryKey(tenantId, domain, key, epoch, asOf));
      if (!raw) return undefined;
      return JSON.parse(raw) as CachedResolvedPayload;
    } catch {
      return undefined;
    }
  }

  private async writeCache(
    tenantId: string,
    domain: string,
    key: string,
    asOf: string,
    row: ResolvedConfigVersion | null,
  ): Promise<void> {
    try {
      const client = await this.valkeyClient();
      const epoch = (await client.get(this.epochKey(tenantId, domain, key))) ?? '0';
      const payload: CachedResolvedPayload = row
        ? {
            found: true,
            value: {
              configItemId: row.configItemId,
              configVersionId: row.configVersionId,
              domain: row.domain,
              key: row.key,
              version: row.version,
              schemaRef: row.schemaRef,
              body: row.body,
              bodySha256: row.bodySha256,
              provenance: row.provenance,
              sourceCitation: row.sourceCitation,
              effectiveFrom: formatDate(row.effectiveFrom),
              effectiveTo: row.effectiveTo ? formatDate(row.effectiveTo) : null,
              isSynthetic: row.isSynthetic,
            },
          }
        : { found: false };
      await client.set(
        this.entryKey(tenantId, domain, key, epoch, asOf),
        JSON.stringify(payload),
        'EX',
        CACHE_TTL_SECONDS,
      );
    } catch {
      // Cache failures degrade gracefully to PostgreSQL without failing reads.
    }
  }

  private async invalidateCache(tenantId: string, domain: string, key: string): Promise<void> {
    try {
      const client = await this.valkeyClient();
      await client.incr(this.epochKey(tenantId, domain, key));
    } catch {
      // Short 60 s TTL bounds staleness even if Valkey is briefly unreachable.
    }
  }
}
