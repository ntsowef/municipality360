import { randomUUID } from 'node:crypto';

import Decimal from 'decimal.js';

import type { ReconciliationRecord } from '@m360/reconciliation';

import {
  Prisma as TenantPrisma,
  type MatchCandidate,
  type MatchingRule,
  type MatchingRuleVersion,
  type ReconciliationDefinition,
  type ReconciliationEvidence,
  type ReconciliationResult,
  type ReconciliationRun,
  type SourceSystem,
} from '../generated/tenant-prisma/client.js';
import {
  CanonicalEntityType,
  MatchCandidateStatus,
  MatchCandidateType,
  MatchingStrategy,
  ReconciliationCardinality,
  ReconciliationClassification,
  ReconciliationRunStatus,
  SyncExecutionStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type MatchingRuleWithVersions = MatchingRule & {
  versions: MatchingRuleVersion[];
};

export type ReconciliationDefinitionWithRelations = ReconciliationDefinition & {
  sourceSystem: SourceSystem;
  destinationSystem: SourceSystem;
  matchingRules: MatchingRuleWithVersions[];
};

export type ReconciliationResultWithDetails = ReconciliationResult & {
  evidence: ReconciliationEvidence[];
  candidates: MatchCandidate[];
};

export type MatchCandidateWithResult = MatchCandidate & {
  reconciliationResult: ReconciliationResult;
};

export interface CreateReconciliationDefinitionInput {
  code: string;
  name: string;
  description?: string | null;
  sourceSystemId: string;
  destinationSystemId: string;
  businessDomain: string;
  sourceEntityType: CanonicalEntityType;
  destinationEntityType: CanonicalEntityType;
  cardinality: ReconciliationCardinality;
  matchingStrategy: MatchingStrategy;
  matchingFields: string[];
  toleranceConfigJson: TenantPrisma.InputJsonValue;
  reconciliationWindowHours: number;
  syncGracePeriodMinutes: number;
  requireDestinationSyncComplete: boolean;
  scheduleCron?: string | null;
  exceptionPolicyJson: TenantPrisma.InputJsonValue;
  matchingRuleCode: string;
  matchingRuleName: string;
  ruleConfigJson: TenantPrisma.InputJsonValue;
  ruleConfigSha256: string;
  createdBy: string;
  isSynthetic?: boolean;
}

export interface CreateReconciliationRunInput {
  reconciliationDefinitionId: string;
  matchingRuleVersionId: string;
  idempotencyKey: string;
  windowStartAt: Date;
  windowEndAt: Date;
  triggeredBy: string;
  isSynthetic?: boolean;
}

export interface CompleteReconciliationRunInput {
  destinationSyncComplete: boolean;
  sourceRecordCount: number;
  destinationRecordCount: number;
  matchedCount: number;
  partiallyMatchedCount: number;
  unmatchedCount: number;
  pendingSyncCount: number;
  potentialDuplicateCount: number;
  confirmedDuplicateCount: number;
  statusMismatchCount: number;
  staleTransactionCount: number;
  amountMismatchCount: number;
  insufficientDataCount: number;
  manualReviewCount: number;
  matchRatePct: string | null;
  durationMs: number;
  aggregateSummaryJson?: TenantPrisma.InputJsonValue | null;
  completedAt: Date;
}

export interface PersistOutcomeRow {
  classification: ReconciliationClassification;
  confidenceScore: string | null;
  sourceEntityType: CanonicalEntityType;
  sourceCanonicalId: string | null;
  sourceExternalRef: string;
  destinationEntityType: CanonicalEntityType;
  destinationCanonicalIds: string[];
  destinationExternalRefs: string[];
  amountDelta: string | null;
  geoDistanceMeters: string | null;
  summaryMessage: string;
  evidence: {
    evidenceType: string;
    sourceSnapshotJson: TenantPrisma.InputJsonValue;
    destinationSnapshotJson: TenantPrisma.InputJsonValue;
    comparisonDetailsJson: TenantPrisma.InputJsonValue;
  };
  candidates: Array<{
    candidateType: MatchCandidateType;
    confidenceScore: string;
    sourceExternalRef: string;
    targetExternalRef: string;
    rationale: string;
    evidenceJson: TenantPrisma.InputJsonValue;
  }>;
}

interface StagedCanonicalRow {
  side: string;
  entity_type: string;
  canonical_id: string;
  external_ref: string;
  linked_refs: string[] | null;
  normalised_status: string;
  original_status: string | null;
  category: string | null;
  department: string | null;
  ward: string | null;
  assigned_team_ref: string | null;
  asset_ref: string | null;
  event_timestamp: Date;
  updated_timestamp: Date | null;
  latitude: string | null;
  longitude: string | null;
  amount: string | null;
  is_synthetic: boolean;
}

export interface DestinationCompletenessCheck {
  complete: boolean;
  reason: string;
  latestSyncStatus: SyncExecutionStatus | null;
  latestCompletedAt: Date | null;
}

export interface ReviewMatchCandidateInput {
  candidateId: string;
  decision: MatchCandidateStatus;
  reviewedBy: string;
  reviewNote: string;
}

const PERSIST_CHUNK_SIZE = 1_000;

function rowToReconciliationRecord(row: StagedCanonicalRow): ReconciliationRecord {
  const rec: ReconciliationRecord = {
    id: row.canonical_id,
    entityType: row.entity_type,
    externalReference: row.external_ref,
    relatedReferences: row.linked_refs ?? [],
    status: row.normalised_status,
    category: row.category,
    department: row.department,
    ward: row.ward,
    assignedTeamRef: row.assigned_team_ref,
    assetRef: row.asset_ref,
    occurredAt: row.event_timestamp,
    updatedAt: row.updated_timestamp,
    latitude: row.latitude !== null ? Number(row.latitude) : null,
    longitude: row.longitude !== null ? Number(row.longitude) : null,
    amount: row.amount,
    attributes: {
      originalStatus: row.original_status,
      isSynthetic: row.is_synthetic,
    },
  };
  return rec;
}

/**
 * Tenant-scoped repository for Phase 3 Sprint 3 Reconciliation Engine models.
 * Strictly `TenantTx`-only (AGENTS.md C2). Uses PostgreSQL temporary staging tables
 * and chunked `createMany` writes for high-volume workloads (Phase 3 §15).
 */
export class ReconciliationRepository {
  async listDefinitions(
    tx: TenantTx,
    opts: {
      businessDomain?: string;
      isActive?: boolean;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: ReconciliationDefinitionWithRelations[]; hasNextPage: boolean }> {
    const rows = await tx.db.reconciliationDefinition.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.businessDomain ? { businessDomain: opts.businessDomain } : {}),
        ...(opts.isActive !== undefined ? { isActive: opts.isActive } : {}),
      },
      include: {
        sourceSystem: true,
        destinationSystem: true,
        matchingRules: {
          include: {
            versions: { orderBy: { versionNumber: 'desc' }, take: 5 },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findDefinitionById(tx: TenantTx, id: string): Promise<ReconciliationDefinitionWithRelations | null> {
    return tx.db.reconciliationDefinition.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        sourceSystem: true,
        destinationSystem: true,
        matchingRules: {
          include: {
            versions: { orderBy: { versionNumber: 'desc' }, take: 10 },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  async findDefinitionByCode(
    tx: TenantTx,
    code: string,
  ): Promise<ReconciliationDefinitionWithRelations | null> {
    return tx.db.reconciliationDefinition.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
      include: {
        sourceSystem: true,
        destinationSystem: true,
        matchingRules: {
          include: {
            versions: { orderBy: { versionNumber: 'desc' }, take: 10 },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  async createDefinitionWithRule(
    tx: TenantTx,
    input: CreateReconciliationDefinitionInput,
  ): Promise<ReconciliationDefinitionWithRelations> {
    const def = await tx.db.reconciliationDefinition.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        sourceSystemId: input.sourceSystemId,
        destinationSystemId: input.destinationSystemId,
        businessDomain: input.businessDomain,
        sourceEntityType: input.sourceEntityType,
        destinationEntityType: input.destinationEntityType,
        cardinality: input.cardinality,
        matchingStrategy: input.matchingStrategy,
        matchingFields: input.matchingFields,
        toleranceConfigJson: input.toleranceConfigJson,
        reconciliationWindowHours: input.reconciliationWindowHours,
        syncGracePeriodMinutes: input.syncGracePeriodMinutes,
        requireDestinationSyncComplete: input.requireDestinationSyncComplete,
        scheduleCron: input.scheduleCron ?? null,
        exceptionPolicyJson: input.exceptionPolicyJson,
        isActive: true,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    const rule = await tx.db.matchingRule.create({
      data: {
        municipalityId: tx.tenantId,
        reconciliationDefinitionId: def.id,
        code: input.matchingRuleCode,
        name: input.matchingRuleName,
        description: input.description ?? null,
        isActive: true,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    const version = await tx.db.matchingRuleVersion.create({
      data: {
        municipalityId: tx.tenantId,
        matchingRuleId: rule.id,
        versionNumber: 1,
        ruleConfigJson: input.ruleConfigJson,
        ruleConfigSha256: input.ruleConfigSha256,
        createdBy: input.createdBy,
        isActive: true,
      },
    });

    await tx.db.matchingRule.update({
      where: { id: rule.id },
      data: { activeVersionId: version.id },
    });

    const loaded = await this.findDefinitionById(tx, def.id);
    if (!loaded) {
      throw new Error(`ReconciliationDefinition ${def.id} not found immediately after creation`);
    }
    return loaded;
  }

  async createRunIdempotent(
    tx: TenantTx,
    input: CreateReconciliationRunInput,
  ): Promise<{ run: ReconciliationRun; created: boolean }> {
    const existing = await tx.db.reconciliationRun.findUnique({
      where: {
        municipalityId_idempotencyKey: {
          municipalityId: tx.tenantId,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existing) {
      return { run: existing, created: false };
    }

    const run = await tx.db.reconciliationRun.create({
      data: {
        municipalityId: tx.tenantId,
        reconciliationDefinitionId: input.reconciliationDefinitionId,
        matchingRuleVersionId: input.matchingRuleVersionId,
        idempotencyKey: input.idempotencyKey,
        status: ReconciliationRunStatus.queued,
        windowStartAt: input.windowStartAt,
        windowEndAt: input.windowEndAt,
        triggeredBy: input.triggeredBy,
        isSynthetic: input.isSynthetic ?? false,
      },
    });
    return { run, created: true };
  }

  async findRunById(tx: TenantTx, id: string): Promise<ReconciliationRun | null> {
    return tx.db.reconciliationRun.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
    });
  }

  async listRuns(
    tx: TenantTx,
    opts: {
      reconciliationDefinitionId?: string;
      status?: ReconciliationRunStatus;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: ReconciliationRun[]; hasNextPage: boolean }> {
    const rows = await tx.db.reconciliationRun.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.reconciliationDefinitionId
          ? { reconciliationDefinitionId: opts.reconciliationDefinitionId }
          : {}),
        ...(opts.status ? { status: opts.status } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async markRunRunning(tx: TenantTx, runId: string, startedAt: Date): Promise<ReconciliationRun> {
    return tx.db.reconciliationRun.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: runId } },
      data: {
        status: ReconciliationRunStatus.running,
        startedAt,
      },
    });
  }

  async markRunCompleted(
    tx: TenantTx,
    runId: string,
    input: CompleteReconciliationRunInput,
  ): Promise<ReconciliationRun> {
    return tx.db.reconciliationRun.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: runId } },
      data: {
        status: ReconciliationRunStatus.completed,
        destinationSyncComplete: input.destinationSyncComplete,
        sourceRecordCount: input.sourceRecordCount,
        destinationRecordCount: input.destinationRecordCount,
        matchedCount: input.matchedCount,
        partiallyMatchedCount: input.partiallyMatchedCount,
        unmatchedCount: input.unmatchedCount,
        pendingSyncCount: input.pendingSyncCount,
        potentialDuplicateCount: input.potentialDuplicateCount,
        confirmedDuplicateCount: input.confirmedDuplicateCount,
        statusMismatchCount: input.statusMismatchCount,
        staleTransactionCount: input.staleTransactionCount,
        amountMismatchCount: input.amountMismatchCount,
        insufficientDataCount: input.insufficientDataCount,
        manualReviewCount: input.manualReviewCount,
        matchRatePct: input.matchRatePct !== null ? new Decimal(input.matchRatePct) : null,
        durationMs: input.durationMs,
        ...(input.aggregateSummaryJson !== undefined && input.aggregateSummaryJson !== null
          ? { aggregateSummaryJson: input.aggregateSummaryJson }
          : {}),
        completedAt: input.completedAt,
      },
    });
  }

  async markRunFailed(
    tx: TenantTx,
    runId: string,
    errorSummary: string,
    durationMs: number,
  ): Promise<ReconciliationRun> {
    return tx.db.reconciliationRun.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: runId } },
      data: {
        status: ReconciliationRunStatus.failed,
        errorSummary: errorSummary.slice(0, 4000),
        durationMs,
        completedAt: new Date(),
      },
    });
  }

  /**
   * Verifies whether destination synchronisation has completed for the target source system
   * so missing transactions are NEVER prematurely flagged (Phase 3 §15).
   */
  async checkDestinationSyncCompleteness(
    tx: TenantTx,
    destinationSystemId: string,
  ): Promise<DestinationCompletenessCheck> {
    const connectors = await tx.db.connector.findMany({
      where: {
        municipalityId: tx.tenantId,
        sourceSystemId: destinationSystemId,
      },
      select: { id: true, status: true },
    });

    if (connectors.length === 0) {
      return {
        complete: false,
        reason: 'No connectors registered for destination system.',
        latestSyncStatus: null,
        latestCompletedAt: null,
      };
    }

    const connectorIds = connectors.map((c) => c.id);
    const activeRun = await tx.db.syncExecution.findFirst({
      where: {
        municipalityId: tx.tenantId,
        connectorId: { in: connectorIds },
        status: { in: [SyncExecutionStatus.queued, SyncExecutionStatus.running] },
      },
      orderBy: { startedAt: 'desc' },
    });

    if (activeRun) {
      return {
        complete: false,
        reason: `Destination sync execution ${activeRun.id} is still ${activeRun.status}.`,
        latestSyncStatus: activeRun.status,
        latestCompletedAt: null,
      };
    }

    const latest = await tx.db.syncExecution.findFirst({
      where: {
        municipalityId: tx.tenantId,
        connectorId: { in: connectorIds },
      },
      orderBy: [{ finishedAt: 'desc' }, { startedAt: 'desc' }],
    });

    if (!latest) {
      return {
        complete: false,
        reason: 'Destination system has no completed synchronisation execution.',
        latestSyncStatus: null,
        latestCompletedAt: null,
      };
    }

    if (latest.status === SyncExecutionStatus.completed || latest.status === SyncExecutionStatus.partial) {
      return {
        complete: true,
        reason: `Latest destination sync ${latest.id} finished with status ${latest.status}.`,
        latestSyncStatus: latest.status,
        latestCompletedAt: latest.finishedAt,
      };
    }

    return {
      complete: false,
      reason: `Latest destination sync ${latest.id} ended in status ${latest.status}.`,
      latestSyncStatus: latest.status,
      latestCompletedAt: latest.finishedAt,
    };
  }

  /**
   * Loads windowed source & destination canonical records via a transaction-local PostgreSQL
   * temporary staging table (`ON COMMIT DROP`) and set-based SQL (`$executeRaw` / `$queryRaw`).
   * Zero `$queryRawUnsafe`, zero N+1 Prisma queries, 100% RLS-enforced and PgBouncer-safe.
   */
  async loadWindowedRecordsWithStaging(
    tx: TenantTx,
    opts: {
      sourceSystemId: string;
      sourceEntityType: CanonicalEntityType;
      destinationSystemId: string;
      destinationEntityType: CanonicalEntityType;
      windowStartAt: Date;
      windowEndAt: Date;
    },
  ): Promise<{
    sourceRecords: ReconciliationRecord[];
    destinationRecords: ReconciliationRecord[];
  }> {
    await tx.db.$executeRaw`
      CREATE TEMP TABLE IF NOT EXISTS _m360_recon_stage (
        side TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        canonical_id UUID NOT NULL,
        external_ref TEXT NOT NULL,
        linked_refs TEXT[],
        normalised_status TEXT NOT NULL,
        original_status TEXT,
        category TEXT,
        department TEXT,
        ward TEXT,
        assigned_team_ref TEXT,
        asset_ref TEXT,
        event_timestamp TIMESTAMPTZ NOT NULL,
        updated_timestamp TIMESTAMPTZ,
        latitude TEXT,
        longitude TEXT,
        amount TEXT,
        is_synthetic BOOLEAN NOT NULL
      ) ON COMMIT DROP
    `;

    await tx.db.$executeRaw`TRUNCATE _m360_recon_stage`;

    await this.stageSideRecords(
      tx,
      'source',
      opts.sourceSystemId,
      opts.sourceEntityType,
      opts.windowStartAt,
      opts.windowEndAt,
    );
    await this.stageSideRecords(
      tx,
      'destination',
      opts.destinationSystemId,
      opts.destinationEntityType,
      opts.windowStartAt,
      opts.windowEndAt,
    );

    const stagedRows = await tx.db.$queryRaw<StagedCanonicalRow[]>`
      SELECT
        side,
        entity_type,
        canonical_id,
        external_ref,
        linked_refs,
        normalised_status,
        original_status,
        category,
        department,
        ward,
        assigned_team_ref,
        asset_ref,
        event_timestamp,
        updated_timestamp,
        latitude,
        longitude,
        amount,
        is_synthetic
      FROM _m360_recon_stage
      ORDER BY side ASC, external_ref ASC
    `;

    const sourceRecords: ReconciliationRecord[] = [];
    const destinationRecords: ReconciliationRecord[] = [];
    for (const row of stagedRows) {
      if (row.side === 'source') {
        sourceRecords.push(rowToReconciliationRecord(row));
      } else {
        destinationRecords.push(rowToReconciliationRecord(row));
      }
    }

    return { sourceRecords, destinationRecords };
  }

  private async stageSideRecords(
    tx: TenantTx,
    side: 'source' | 'destination',
    sourceSystemId: string,
    entityType: CanonicalEntityType,
    windowStartAt: Date,
    windowEndAt: Date,
  ): Promise<void> {
    if (entityType === CanonicalEntityType.service_request) {
      await tx.db.$executeRaw`
        INSERT INTO _m360_recon_stage (
          side, entity_type, canonical_id, external_ref, linked_refs, normalised_status, original_status,
          category, department, ward, assigned_team_ref, asset_ref, event_timestamp, updated_timestamp,
          latitude, longitude, amount, is_synthetic
        )
        SELECT
          ${side},
          'service_request',
          sr.id,
          sr.external_reference,
          ARRAY[sr.external_reference]::TEXT[],
          sr.normalised_status::TEXT,
          sr.original_source_status,
          sr.service_category,
          sr.department,
          sr.ward,
          NULL::TEXT,
          a.external_asset_ref,
          sr.reported_at,
          COALESCE(sr.source_updated_at, sr.reported_at),
          sr.latitude::TEXT,
          sr.longitude::TEXT,
          sr.ext_attributes_json->>'amount',
          sr.is_synthetic
        FROM tenant.canonical_service_request sr
        LEFT JOIN tenant.canonical_asset_reference a
          ON a.municipality_id = sr.municipality_id AND a.id = sr.asset_reference_id
        WHERE sr.municipality_id = ${tx.tenantId}::uuid
          AND sr.source_system_id = ${sourceSystemId}::uuid
          AND sr.reported_at >= ${windowStartAt}
          AND sr.reported_at <= ${windowEndAt}
      `;
      return;
    }

    if (entityType === CanonicalEntityType.work_order) {
      await tx.db.$executeRaw`
        INSERT INTO _m360_recon_stage (
          side, entity_type, canonical_id, external_ref, linked_refs, normalised_status, original_status,
          category, department, ward, assigned_team_ref, asset_ref, event_timestamp, updated_timestamp,
          latitude, longitude, amount, is_synthetic
        )
        SELECT
          ${side},
          'work_order',
          wo.id,
          wo.external_work_order_ref,
          wo.related_service_request_refs,
          wo.normalised_status::TEXT,
          wo.original_source_status,
          wo.work_category,
          wo.responsible_department,
          NULL::TEXT,
          wo.assigned_team_ref,
          a.external_asset_ref,
          COALESCE(wo.scheduled_at, wo.started_at, wo.source_updated_at, wo.created_at),
          COALESCE(wo.source_updated_at, wo.completed_at, wo.started_at, wo.scheduled_at, wo.created_at),
          NULL::TEXT,
          NULL::TEXT,
          wo.ext_attributes_json->>'amount',
          wo.is_synthetic
        FROM tenant.canonical_work_order wo
        LEFT JOIN tenant.canonical_asset_reference a
          ON a.municipality_id = wo.municipality_id AND a.id = wo.asset_reference_id
        WHERE wo.municipality_id = ${tx.tenantId}::uuid
          AND wo.source_system_id = ${sourceSystemId}::uuid
          AND COALESCE(wo.scheduled_at, wo.started_at, wo.source_updated_at, wo.created_at) >= ${windowStartAt}
          AND COALESCE(wo.scheduled_at, wo.started_at, wo.source_updated_at, wo.created_at) <= ${windowEndAt}
      `;
      return;
    }

    if (entityType === CanonicalEntityType.asset_reference) {
      await tx.db.$executeRaw`
        INSERT INTO _m360_recon_stage (
          side, entity_type, canonical_id, external_ref, linked_refs, normalised_status, original_status,
          category, department, ward, assigned_team_ref, asset_ref, event_timestamp, updated_timestamp,
          latitude, longitude, amount, is_synthetic
        )
        SELECT
          ${side},
          'asset_reference',
          a.id,
          a.external_asset_ref,
          ARRAY[a.external_asset_ref]::TEXT[],
          a.operational_status::TEXT,
          a.operational_status::TEXT,
          a.asset_category,
          a.responsible_department,
          a.ward,
          NULL::TEXT,
          a.external_asset_ref,
          COALESCE(a.source_updated_at, a.created_at),
          COALESCE(a.source_updated_at, a.updated_at),
          a.latitude::TEXT,
          a.longitude::TEXT,
          a.ext_attributes_json->>'amount',
          a.is_synthetic
        FROM tenant.canonical_asset_reference a
        WHERE a.municipality_id = ${tx.tenantId}::uuid
          AND a.source_system_id = ${sourceSystemId}::uuid
          AND COALESCE(a.source_updated_at, a.created_at) >= ${windowStartAt}
          AND COALESCE(a.source_updated_at, a.created_at) <= ${windowEndAt}
      `;
    }
  }

  /**
   * Persists ReconciliationResult, ReconciliationEvidence, and MatchCandidate rows
   * in bounded chunks (`createMany`) inside the active tenant transaction — zero N+1 queries.
   */
  async persistRunOutcomesBatch(
    tx: TenantTx,
    input: {
      reconciliationRunId: string;
      reconciliationDefinitionId: string;
      matchingRuleVersionId: string;
      isSynthetic: boolean;
      outcomes: readonly PersistOutcomeRow[];
    },
  ): Promise<{ resultsInserted: number; evidenceInserted: number; candidatesInserted: number }> {
    const resultRows: TenantPrisma.ReconciliationResultCreateManyInput[] = [];
    const evidenceRows: TenantPrisma.ReconciliationEvidenceCreateManyInput[] = [];
    const candidateRows: TenantPrisma.MatchCandidateCreateManyInput[] = [];

    for (const outcome of input.outcomes) {
      const resultId = randomUUID();
      resultRows.push({
        id: resultId,
        municipalityId: tx.tenantId,
        reconciliationRunId: input.reconciliationRunId,
        reconciliationDefinitionId: input.reconciliationDefinitionId,
        matchingRuleVersionId: input.matchingRuleVersionId,
        classification: outcome.classification,
        confidenceScore: outcome.confidenceScore !== null ? new Decimal(outcome.confidenceScore) : null,
        sourceEntityType: outcome.sourceEntityType,
        sourceCanonicalId: outcome.sourceCanonicalId,
        sourceExternalRef: outcome.sourceExternalRef,
        destinationEntityType: outcome.destinationEntityType,
        destinationCanonicalIds: outcome.destinationCanonicalIds,
        destinationExternalRefs: outcome.destinationExternalRefs,
        amountDelta: outcome.amountDelta !== null ? new Decimal(outcome.amountDelta) : null,
        geoDistanceMeters: outcome.geoDistanceMeters !== null ? new Decimal(outcome.geoDistanceMeters) : null,
        summaryMessage: outcome.summaryMessage,
        isSynthetic: input.isSynthetic,
      });

      evidenceRows.push({
        id: randomUUID(),
        municipalityId: tx.tenantId,
        reconciliationRunId: input.reconciliationRunId,
        reconciliationResultId: resultId,
        evidenceType: outcome.evidence.evidenceType,
        sourceSnapshotJson: outcome.evidence.sourceSnapshotJson,
        destinationSnapshotJson: outcome.evidence.destinationSnapshotJson,
        comparisonDetailsJson: outcome.evidence.comparisonDetailsJson,
        isSynthetic: input.isSynthetic,
      });

      for (const cand of outcome.candidates) {
        candidateRows.push({
          id: randomUUID(),
          municipalityId: tx.tenantId,
          reconciliationRunId: input.reconciliationRunId,
          reconciliationResultId: resultId,
          candidateType: cand.candidateType,
          status: MatchCandidateStatus.pending_review,
          confidenceScore: new Decimal(cand.confidenceScore),
          sourceExternalRef: cand.sourceExternalRef,
          targetExternalRef: cand.targetExternalRef,
          rationale: cand.rationale,
          evidenceJson: cand.evidenceJson,
          isSynthetic: input.isSynthetic,
        });
      }
    }

    for (let i = 0; i < resultRows.length; i += PERSIST_CHUNK_SIZE) {
      await tx.db.reconciliationResult.createMany({
        data: resultRows.slice(i, i + PERSIST_CHUNK_SIZE),
      });
    }
    for (let i = 0; i < evidenceRows.length; i += PERSIST_CHUNK_SIZE) {
      await tx.db.reconciliationEvidence.createMany({
        data: evidenceRows.slice(i, i + PERSIST_CHUNK_SIZE),
      });
    }
    for (let i = 0; i < candidateRows.length; i += PERSIST_CHUNK_SIZE) {
      await tx.db.matchCandidate.createMany({
        data: candidateRows.slice(i, i + PERSIST_CHUNK_SIZE),
      });
    }

    return {
      resultsInserted: resultRows.length,
      evidenceInserted: evidenceRows.length,
      candidatesInserted: candidateRows.length,
    };
  }

  async listResults(
    tx: TenantTx,
    opts: {
      reconciliationRunId?: string;
      classification?: ReconciliationClassification;
      sourceExternalRef?: string;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: ReconciliationResultWithDetails[]; hasNextPage: boolean }> {
    const rows = await tx.db.reconciliationResult.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.reconciliationRunId ? { reconciliationRunId: opts.reconciliationRunId } : {}),
        ...(opts.classification ? { classification: opts.classification } : {}),
        ...(opts.sourceExternalRef
          ? { sourceExternalRef: { contains: opts.sourceExternalRef, mode: 'insensitive' } }
          : {}),
      },
      include: {
        evidence: { orderBy: { recordedAt: 'desc' }, take: 5 },
        candidates: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
      orderBy: [{ reconciledAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async listCandidates(
    tx: TenantTx,
    opts: {
      reconciliationRunId?: string;
      status?: MatchCandidateStatus;
      candidateType?: MatchCandidateType;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: MatchCandidateWithResult[]; hasNextPage: boolean }> {
    const rows = await tx.db.matchCandidate.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.reconciliationRunId ? { reconciliationRunId: opts.reconciliationRunId } : {}),
        ...(opts.status ? { status: opts.status } : {}),
        ...(opts.candidateType ? { candidateType: opts.candidateType } : {}),
      },
      include: {
        reconciliationResult: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });
    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findCandidateById(tx: TenantTx, id: string): Promise<MatchCandidateWithResult | null> {
    return tx.db.matchCandidate.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: { reconciliationResult: true },
    });
  }

  /**
   * Records an authorised human review decision on a MatchCandidate (never auto-merged).
   * Atomically updates the linked ReconciliationResult classification and run summary counters.
   */
  async reviewCandidate(
    tx: TenantTx,
    input: ReviewMatchCandidateInput,
  ): Promise<MatchCandidateWithResult | null> {
    const existing = await this.findCandidateById(tx, input.candidateId);
    if (!existing) return null;

    const reviewedAt = new Date();
    const updated = await tx.db.matchCandidate.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: input.decision,
        reviewedBy: input.reviewedBy,
        reviewedAt,
        reviewNote: input.reviewNote,
      },
      include: { reconciliationResult: true },
    });

    const prevClassification = existing.reconciliationResult.classification;
    let nextClassification: ReconciliationClassification | null = null;

    if (input.decision === MatchCandidateStatus.confirmed_duplicate) {
      nextClassification = ReconciliationClassification.confirmed_duplicate;
    } else if (input.decision === MatchCandidateStatus.approved_match) {
      nextClassification = ReconciliationClassification.matched;
    } else if (input.decision === MatchCandidateStatus.linked_repeat_incident) {
      nextClassification = ReconciliationClassification.partially_matched;
    }

    if (nextClassification && nextClassification !== prevClassification) {
      await tx.db.reconciliationResult.update({
        where: {
          municipalityId_id: { municipalityId: tx.tenantId, id: existing.reconciliationResultId },
        },
        data: {
          classification: nextClassification,
          summaryMessage: `${existing.reconciliationResult.summaryMessage} [Reviewed as ${input.decision} by ${input.reviewedBy}]`,
        },
      });

      // Recompute run counters accurately from authoritative result rows in SQL.
      const counts = await tx.db.reconciliationResult.groupBy({
        by: ['classification'],
        where: {
          municipalityId: tx.tenantId,
          reconciliationRunId: existing.reconciliationRunId,
        },
        _count: { _all: true },
      });

      const byClass = new Map<ReconciliationClassification, number>();
      let total = 0;
      for (const row of counts) {
        byClass.set(row.classification, row._count._all);
        total += row._count._all;
      }

      const matched = byClass.get(ReconciliationClassification.matched) ?? 0;
      const partial = byClass.get(ReconciliationClassification.partially_matched) ?? 0;
      const matchRatePct =
        total > 0 ? new Decimal(matched + partial).div(total).mul(100).toDecimalPlaces(2) : null;

      await tx.db.reconciliationRun.update({
        where: {
          municipalityId_id: { municipalityId: tx.tenantId, id: existing.reconciliationRunId },
        },
        data: {
          matchedCount: matched,
          partiallyMatchedCount: partial,
          unmatchedCount: byClass.get(ReconciliationClassification.unmatched) ?? 0,
          pendingSyncCount: byClass.get(ReconciliationClassification.pending_synchronisation) ?? 0,
          potentialDuplicateCount: byClass.get(ReconciliationClassification.potential_duplicate) ?? 0,
          confirmedDuplicateCount: byClass.get(ReconciliationClassification.confirmed_duplicate) ?? 0,
          statusMismatchCount: byClass.get(ReconciliationClassification.status_mismatch) ?? 0,
          staleTransactionCount: byClass.get(ReconciliationClassification.stale_transaction) ?? 0,
          amountMismatchCount: byClass.get(ReconciliationClassification.amount_mismatch) ?? 0,
          insufficientDataCount: byClass.get(ReconciliationClassification.insufficient_data) ?? 0,
          manualReviewCount: byClass.get(ReconciliationClassification.manual_review_required) ?? 0,
          matchRatePct,
        },
      });
    }

    return this.findCandidateById(tx, updated.id);
  }
}
