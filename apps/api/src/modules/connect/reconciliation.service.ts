import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  MatchCandidateStatus,
  MatchingStrategy,
  OutboxRepository,
  ReconciliationCardinality,
  ReconciliationRepository,
  SourceSystemRepository,
  type MatchCandidateWithResult,
  type ReconciliationDefinitionWithRelations,
  type ReconciliationResultWithDetails,
  type ReconciliationRun,
  type TenantPrisma,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import { computeMatchingRuleHash, matchingRuleConfigSchema } from '@m360/reconciliation';
import { DomainEvent } from '@m360/shared-types';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  CreateReconciliationDefinitionInput,
  MatchCandidateObjectType,
  MatchingCandidatesArgs,
  ReconciliationDefinitionType,
  ReconciliationDefinitionsArgs,
  ReconciliationResultType,
  ReconciliationResultsArgs,
  ReconciliationRunType,
  ReconciliationRunsArgs,
  ReviewMatchCandidateInput,
  RunReconciliationInput,
} from './connect-sprint3.types.js';

function decToStr(val: { toString(): string } | null | undefined): string | null {
  return val === null || val === undefined ? null : val.toString();
}

function mapDefinition(d: ReconciliationDefinitionWithRelations): ReconciliationDefinitionType {
  return {
    id: d.id,
    code: d.code,
    name: d.name,
    description: d.description,
    sourceSystemId: d.sourceSystemId,
    sourceSystemCode: d.sourceSystem.code,
    sourceSystemName: d.sourceSystem.name,
    destinationSystemId: d.destinationSystemId,
    destinationSystemCode: d.destinationSystem.code,
    destinationSystemName: d.destinationSystem.name,
    businessDomain: d.businessDomain,
    sourceEntityType: d.sourceEntityType,
    destinationEntityType: d.destinationEntityType,
    cardinality: d.cardinality,
    matchingStrategy: d.matchingStrategy,
    matchingFields: d.matchingFields,
    toleranceConfigJson: d.toleranceConfigJson,
    reconciliationWindowHours: d.reconciliationWindowHours,
    syncGracePeriodMinutes: d.syncGracePeriodMinutes,
    requireDestinationSyncComplete: d.requireDestinationSyncComplete,
    scheduleCron: d.scheduleCron,
    exceptionPolicyJson: d.exceptionPolicyJson,
    isActive: d.isActive,
    isSynthetic: d.isSynthetic,
    version: d.version,
    matchingRules: d.matchingRules.map((r) => ({
      id: r.id,
      reconciliationDefinitionId: r.reconciliationDefinitionId,
      code: r.code,
      name: r.name,
      description: r.description,
      activeVersionId: r.activeVersionId,
      isActive: r.isActive,
      version: r.version,
      versions: r.versions.map((v) => ({
        id: v.id,
        versionNumber: v.versionNumber,
        ruleConfigJson: v.ruleConfigJson,
        ruleConfigSha256: v.ruleConfigSha256,
        effectiveFrom: v.effectiveFrom,
        effectiveTo: v.effectiveTo,
        createdBy: v.createdBy,
        isActive: v.isActive,
        createdAt: v.createdAt,
      })),
      createdAt: r.createdAt,
    })),
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

function mapRun(r: ReconciliationRun): ReconciliationRunType {
  return {
    id: r.id,
    reconciliationDefinitionId: r.reconciliationDefinitionId,
    matchingRuleVersionId: r.matchingRuleVersionId,
    idempotencyKey: r.idempotencyKey,
    status: r.status,
    windowStartAt: r.windowStartAt,
    windowEndAt: r.windowEndAt,
    destinationSyncComplete: r.destinationSyncComplete,
    sourceRecordCount: r.sourceRecordCount,
    destinationRecordCount: r.destinationRecordCount,
    matchedCount: r.matchedCount,
    partiallyMatchedCount: r.partiallyMatchedCount,
    unmatchedCount: r.unmatchedCount,
    pendingSyncCount: r.pendingSyncCount,
    potentialDuplicateCount: r.potentialDuplicateCount,
    confirmedDuplicateCount: r.confirmedDuplicateCount,
    statusMismatchCount: r.statusMismatchCount,
    staleTransactionCount: r.staleTransactionCount,
    amountMismatchCount: r.amountMismatchCount,
    insufficientDataCount: r.insufficientDataCount,
    manualReviewCount: r.manualReviewCount,
    matchRatePct: decToStr(r.matchRatePct),
    durationMs: r.durationMs,
    aggregateSummaryJson: r.aggregateSummaryJson,
    errorSummary: r.errorSummary,
    triggeredBy: r.triggeredBy,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    isSynthetic: r.isSynthetic,
    createdAt: r.createdAt,
  };
}

function mapCandidate(c: {
  id: string;
  reconciliationRunId: string;
  reconciliationResultId: string;
  candidateType: MatchCandidateObjectType['candidateType'];
  status: MatchCandidateObjectType['status'];
  confidenceScore: { toString(): string };
  sourceExternalRef: string;
  targetExternalRef: string;
  rationale: string;
  evidenceJson: unknown;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  isSynthetic: boolean;
  createdAt: Date;
  updatedAt: Date;
}): MatchCandidateObjectType {
  return {
    id: c.id,
    reconciliationRunId: c.reconciliationRunId,
    reconciliationResultId: c.reconciliationResultId,
    candidateType: c.candidateType,
    status: c.status,
    confidenceScore: c.confidenceScore.toString(),
    sourceExternalRef: c.sourceExternalRef,
    targetExternalRef: c.targetExternalRef,
    rationale: c.rationale,
    evidenceJson: c.evidenceJson,
    reviewedBy: c.reviewedBy,
    reviewedAt: c.reviewedAt,
    reviewNote: c.reviewNote,
    isSynthetic: c.isSynthetic,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function mapResult(r: ReconciliationResultWithDetails): ReconciliationResultType {
  return {
    id: r.id,
    reconciliationRunId: r.reconciliationRunId,
    reconciliationDefinitionId: r.reconciliationDefinitionId,
    matchingRuleVersionId: r.matchingRuleVersionId,
    classification: r.classification,
    confidenceScore: decToStr(r.confidenceScore),
    sourceEntityType: r.sourceEntityType,
    sourceCanonicalId: r.sourceCanonicalId,
    sourceExternalRef: r.sourceExternalRef,
    destinationEntityType: r.destinationEntityType,
    destinationCanonicalIds: r.destinationCanonicalIds,
    destinationExternalRefs: r.destinationExternalRefs,
    amountDelta: decToStr(r.amountDelta),
    geoDistanceMeters: decToStr(r.geoDistanceMeters),
    summaryMessage: r.summaryMessage,
    evidence: r.evidence.map((e) => ({
      id: e.id,
      evidenceType: e.evidenceType,
      sourceSnapshotJson: e.sourceSnapshotJson,
      destinationSnapshotJson: e.destinationSnapshotJson,
      comparisonDetailsJson: e.comparisonDetailsJson,
      recordedAt: e.recordedAt,
    })),
    candidates: r.candidates.map(mapCandidate),
    reconciledAt: r.reconciledAt,
    isSynthetic: r.isSynthetic,
  };
}

/**
 * Application service for Phase 3 Sprint 3 Enterprise Reconciliation Engine:
 * definitions, versioned matching rules, outbox-queued reconciliation runs,
 * Gold results + evidence queries, and authorised match-candidate review.
 */
@Injectable()
export class ReconciliationService {
  private readonly reconRepo = new ReconciliationRepository();
  private readonly sourceSystemRepo = new SourceSystemRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  async listDefinitions(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: ReconciliationDefinitionsArgs,
  ): Promise<Connection<ReconciliationDefinitionType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.reconRepo.listDefinitions(tx, {
        ...(args.businessDomain ? { businessDomain: args.businessDomain } : {}),
        ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((d) => ({ cursor: encodeCursor(d.id), node: mapDefinition(d) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges.at(-1)?.cursor ?? null,
      },
    };
  }

  async createDefinition(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: CreateReconciliationDefinitionInput,
    correlationId: string,
  ): Promise<ReconciliationDefinitionType> {
    const cardinality = input.cardinality ?? ReconciliationCardinality.one_to_many;
    const strategy = input.matchingStrategy ?? MatchingStrategy.exact_id;
    const graceMinutes = input.syncGracePeriodMinutes ?? 60;
    const requireComplete = input.requireDestinationSyncComplete ?? true;

    const parsedRule = matchingRuleConfigSchema.safeParse({
      cardinality,
      primaryStrategy: strategy,
      syncGracePeriodMinutes: graceMinutes,
      requireDestinationCompleteness: requireComplete,
      ...(input.ruleConfigJson ?? {}),
    });

    if (!parsedRule.success) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Invalid matching rule configuration: ${parsedRule.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const ruleConfig = parsedRule.data;
    const ruleHash = computeMatchingRuleHash(ruleConfig);

    const created = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const [src, dst, existing] = await Promise.all([
        this.sourceSystemRepo.findById(tx, input.sourceSystemId),
        this.sourceSystemRepo.findById(tx, input.destinationSystemId),
        this.reconRepo.findDefinitionByCode(tx, input.code),
      ]);

      if (!src) {
        throw m360Error(M360ErrorCode.NotFound, `Source system ${input.sourceSystemId} not found`);
      }
      if (!dst) {
        throw m360Error(M360ErrorCode.NotFound, `Destination system ${input.destinationSystemId} not found`);
      }
      if (existing) {
        throw m360Error(
          M360ErrorCode.Conflict,
          `Reconciliation definition with code '${input.code}' already exists`,
        );
      }

      const def = await this.reconRepo.createDefinitionWithRule(tx, {
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        sourceSystemId: src.id,
        destinationSystemId: dst.id,
        businessDomain: input.businessDomain,
        sourceEntityType: input.sourceEntityType,
        destinationEntityType: input.destinationEntityType,
        cardinality,
        matchingStrategy: strategy,
        matchingFields: input.matchingFields ?? [ruleConfig.sourceKeyField, ruleConfig.destinationKeyField],
        toleranceConfigJson: ruleConfig,
        reconciliationWindowHours: input.reconciliationWindowHours ?? 168,
        syncGracePeriodMinutes: ruleConfig.syncGracePeriodMinutes,
        requireDestinationSyncComplete: ruleConfig.requireDestinationCompleteness,
        scheduleCron: input.scheduleCron ?? null,
        exceptionPolicyJson: (input.exceptionPolicyJson ?? {
          createExceptionOn: ['unmatched', 'confirmed_duplicate', 'status_mismatch', 'stale_transaction'],
          requireHumanReviewForCandidates: true,
        }) as TenantPrisma.InputJsonValue,
        matchingRuleCode: `${input.code}-rule`,
        matchingRuleName: `${input.name} Matching Rule`,
        ruleConfigJson: ruleConfig,
        ruleConfigSha256: ruleHash,
        createdBy: principal.subject,
        isSynthetic: input.isSynthetic ?? (src.isSynthetic || dst.isSynthetic),
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.reconciliation_definition.created',
        objectType: 'reconciliation_definition',
        objectId: def.id,
        diff: {
          code: def.code,
          sourceSystemCode: src.code,
          destinationSystemCode: dst.code,
          cardinality: def.cardinality,
          matchingStrategy: def.matchingStrategy,
          ruleConfigSha256: ruleHash,
        },
        correlationId,
      });

      return def;
    });

    return mapDefinition(created);
  }

  async listRuns(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: ReconciliationRunsArgs,
  ): Promise<Connection<ReconciliationRunType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.reconRepo.listRuns(tx, {
        ...(args.reconciliationDefinitionId
          ? { reconciliationDefinitionId: args.reconciliationDefinitionId }
          : {}),
        ...(args.status ? { status: args.status } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((r) => ({ cursor: encodeCursor(r.id), node: mapRun(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges.at(-1)?.cursor ?? null,
      },
    };
  }

  /**
   * Queues a reconciliation run atomically via transactional outbox (AGENTS.md §3).
   * Never enqueues BullMQ jobs for uncommitted data.
   */
  async triggerRun(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: RunReconciliationInput,
    correlationId: string,
  ): Promise<ReconciliationRunType> {
    const run = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const def = await this.reconRepo.findDefinitionById(tx, input.reconciliationDefinitionId);
      if (!def) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Reconciliation definition ${input.reconciliationDefinitionId} not found`,
        );
      }
      if (!def.isActive) {
        throw m360Error(M360ErrorCode.Conflict, `Reconciliation definition '${def.code}' is inactive`);
      }

      const activeRule = def.matchingRules.find((r) => r.isActive && r.versions.length > 0);
      const activeVersion =
        activeRule?.versions.find((v) => v.id === activeRule.activeVersionId) ??
        activeRule?.versions.find((v) => v.isActive) ??
        activeRule?.versions[0];

      if (!activeVersion) {
        throw m360Error(
          M360ErrorCode.Conflict,
          `Reconciliation definition '${def.code}' has no active matching rule version`,
        );
      }

      const windowEndAt = input.windowEndIso ? new Date(input.windowEndIso) : new Date();
      const windowStartAt = input.windowStartIso
        ? new Date(input.windowStartIso)
        : new Date(windowEndAt.getTime() - def.reconciliationWindowHours * 3_600_000);

      if (windowEndAt.getTime() < windowStartAt.getTime()) {
        throw m360Error(
          M360ErrorCode.BadUserInput,
          'windowEndIso must be greater than or equal to windowStartIso',
        );
      }

      const idempotencyKey = input.idempotencyKey ?? `recon-${def.code}-${randomUUID()}`;
      const { run: createdRun, created } = await this.reconRepo.createRunIdempotent(tx, {
        reconciliationDefinitionId: def.id,
        matchingRuleVersionId: activeVersion.id,
        idempotencyKey,
        windowStartAt,
        windowEndAt,
        triggeredBy: principal.subject,
        isSynthetic: def.isSynthetic,
      });

      if (created) {
        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.RECONCILIATION_REQUESTED,
          correlationId,
          payload: {
            eventVersion: 1,
            reconciliationDefinitionId: def.id,
            reconciliationRunId: createdRun.id,
            windowStartIso: windowStartAt.toISOString(),
            windowEndIso: windowEndAt.toISOString(),
          },
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.reconciliation_run.requested',
          objectType: 'reconciliation_run',
          objectId: createdRun.id,
          diff: {
            definitionCode: def.code,
            matchingRuleVersionId: activeVersion.id,
            windowStartAt: windowStartAt.toISOString(),
            windowEndAt: windowEndAt.toISOString(),
          },
          correlationId,
        });
      }

      return createdRun;
    });

    return mapRun(run);
  }

  async listResults(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: ReconciliationResultsArgs,
  ): Promise<Connection<ReconciliationResultType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.reconRepo.listResults(tx, {
        ...(args.reconciliationRunId ? { reconciliationRunId: args.reconciliationRunId } : {}),
        ...(args.classification ? { classification: args.classification } : {}),
        ...(args.sourceExternalRef ? { sourceExternalRef: args.sourceExternalRef } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((r) => ({ cursor: encodeCursor(r.id), node: mapResult(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges.at(-1)?.cursor ?? null,
      },
    };
  }

  async listMatchCandidates(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: MatchingCandidatesArgs,
  ): Promise<Connection<MatchCandidateObjectType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.reconRepo.listCandidates(tx, {
        ...(args.reconciliationRunId ? { reconciliationRunId: args.reconciliationRunId } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(args.candidateType ? { candidateType: args.candidateType } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((c: MatchCandidateWithResult) => ({
      cursor: encodeCursor(c.id),
      node: mapCandidate(c),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges.at(-1)?.cursor ?? null,
      },
    };
  }

  /**
   * Authorised human review of a fuzzy, duplicate, or repeat-complaint match candidate.
   * Never modifies municipal source systems or canonical records (AGENTS.md C3, C4).
   */
  async reviewMatchCandidate(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: ReviewMatchCandidateInput,
    correlationId: string,
  ): Promise<MatchCandidateObjectType> {
    if (input.decision === MatchCandidateStatus.pending_review) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Review decision must be approved_match, confirmed_duplicate, linked_repeat_incident, or rejected',
      );
    }

    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const result = await this.reconRepo.reviewCandidate(tx, {
        candidateId: input.candidateId,
        decision: input.decision,
        reviewedBy: principal.subject,
        reviewNote: input.reviewNote.trim(),
      });

      if (!result) {
        throw m360Error(M360ErrorCode.NotFound, `Match candidate ${input.candidateId} not found`);
      }

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.match_candidate.reviewed',
        objectType: 'match_candidate',
        objectId: result.id,
        diff: {
          candidateType: result.candidateType,
          decision: input.decision,
          sourceExternalRef: result.sourceExternalRef,
          targetExternalRef: result.targetExternalRef,
          reviewNote: input.reviewNote.trim(),
        },
        correlationId,
      });

      return result;
    });

    return mapCandidate(updated);
  }
}
