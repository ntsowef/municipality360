import { Injectable } from '@nestjs/common';
import {
  AuditRepository,
  OutboxRepository,
  ReconciliationRepository,
  type PersistOutcomeRow,
  type TenantPrisma,
} from '@m360/database';
import {
  executeReconciliation,
  matchingRuleConfigSchema,
  type ReconciliationEngineOutput,
  type ReconciliationRecord,
} from '@m360/reconciliation';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectReconciliation, withSpan } from '@m360/telemetry';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

export interface RunReconciliationCommand {
  tenantId: string;
  reconciliationDefinitionId: string;
  reconciliationRunId: string;
  correlationId: string;
  evaluationTime?: Date;
  overrideDestinationSyncComplete?: boolean;
}

export interface ConnectReconciliationOutcome {
  runId: string;
  definitionCode: string;
  destinationSyncComplete: boolean;
  sourceRecordCount: number;
  destinationRecordCount: number;
  resultsInserted: number;
  evidenceInserted: number;
  candidatesInserted: number;
  matchRatePct: string | null;
  durationMs: number;
  engineOutput: ReconciliationEngineOutput;
}

function summarizeRecord(rec: ReconciliationRecord): Record<string, unknown> {
  return {
    id: rec.id,
    entityType: rec.entityType,
    externalReference: rec.externalReference,
    status: rec.status,
    category: rec.category ?? null,
    department: rec.department ?? null,
    ward: rec.ward ?? null,
    occurredAt: rec.occurredAt.toISOString(),
    updatedAt: rec.updatedAt ? rec.updatedAt.toISOString() : null,
    amount: rec.amount ?? null,
  };
}

function extractNumericEvidenceField(
  entries: readonly { payload: Record<string, unknown> }[],
  key: string,
): string | null {
  for (const entry of entries) {
    const val = entry.payload[key];
    if (typeof val === 'string' && val.trim() !== '') return val;
    if (typeof val === 'number' && Number.isFinite(val)) return val.toFixed(2);
  }
  return null;
}

/**
 * Executes a tenant-scoped cross-system reconciliation run inside `WorkerDatabaseService`:
 * 1. Verifies destination sync completeness (never flags missing records prematurely).
 * 2. Loads windowed Silver records via PostgreSQL temporary staging table (`ON COMMIT DROP`).
 * 3. Runs `@m360/reconciliation` (`executeReconciliation`).
 * 4. Persists Gold `ReconciliationResult`, `ReconciliationEvidence`, and non-auto-merge
 *    `MatchCandidate` records in chunked batches (`createMany`, zero N+1 loops).
 * 5. Publishes `reconciliation.started` & `reconciliation.completed` via transactional outbox
 *    and records low-cardinality Prometheus metrics & OTel spans.
 */
@Injectable()
export class ConnectReconciliationService {
  private readonly reconRepo = new ReconciliationRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ConnectReconciliationService.name);
  }

  async executeRun(cmd: RunReconciliationCommand): Promise<ConnectReconciliationOutcome> {
    const startedPerf = performance.now();
    const startedAt = new Date();
    let businessDomain = 'unknown';
    let strategy = 'unknown';

    return withSpan(
      'm360-worker',
      'connect.reconciliation.execute',
      {
        'm360.reconciliation.definition_id': cmd.reconciliationDefinitionId,
        'm360.reconciliation.run_id': cmd.reconciliationRunId,
      },
      async (span) => {
        try {
          const outcome = await this.workerDb.runInActiveTenant(cmd.tenantId, async (tx) => {
            const [def, run] = await Promise.all([
              this.reconRepo.findDefinitionById(tx, cmd.reconciliationDefinitionId),
              this.reconRepo.findRunById(tx, cmd.reconciliationRunId),
            ]);

            if (!def) {
              throw new Error(`ReconciliationDefinition ${cmd.reconciliationDefinitionId} not found`);
            }
            if (!run) {
              throw new Error(`ReconciliationRun ${cmd.reconciliationRunId} not found`);
            }

            businessDomain = def.businessDomain;
            strategy = def.matchingStrategy;

            // Find the exact pinned MatchingRuleVersion recorded on the run.
            const matchingRuleVersion = def.matchingRules
              .flatMap((r) => r.versions)
              .find((v) => v.id === run.matchingRuleVersionId);
            if (!matchingRuleVersion) {
              throw new Error(`MatchingRuleVersion ${run.matchingRuleVersionId} not found`);
            }

            const parsedRule = matchingRuleConfigSchema.parse(matchingRuleVersion.ruleConfigJson);

            await this.reconRepo.markRunRunning(tx, run.id, startedAt);
            await this.outboxRepo.publish(tx, {
              topic: DomainEvent.RECONCILIATION_STARTED,
              correlationId: cmd.correlationId,
              payload: {
                eventVersion: 1,
                reconciliationRunId: run.id,
                reconciliationDefinitionId: def.id,
                definitionCode: def.code,
                matchingRuleVersionId: matchingRuleVersion.id,
              },
            });

            // 1. Check destination sync completeness unless explicitly overridden for controlled tests.
            const completeness =
              cmd.overrideDestinationSyncComplete !== undefined
                ? {
                    complete: cmd.overrideDestinationSyncComplete,
                    reason: cmd.overrideDestinationSyncComplete
                      ? 'Explicitly confirmed complete.'
                      : 'Explicitly marked incomplete.',
                    latestSyncStatus: null,
                    latestCompletedAt: null,
                  }
                : await this.reconRepo.checkDestinationSyncCompleteness(tx, def.destinationSystemId);

            // 2. Load windowed source & destination Silver records via PostgreSQL temp staging table.
            const { sourceRecords, destinationRecords } = await this.reconRepo.loadWindowedRecordsWithStaging(
              tx,
              {
                sourceSystemId: def.sourceSystemId,
                sourceEntityType: def.sourceEntityType,
                destinationSystemId: def.destinationSystemId,
                destinationEntityType: def.destinationEntityType,
                windowStartAt: run.windowStartAt,
                windowEndAt: run.windowEndAt,
              },
            );

            const sourceById = new Map<string, ReconciliationRecord>();
            for (const s of sourceRecords) sourceById.set(s.id, s);
            const destById = new Map<string, ReconciliationRecord>();
            for (const d of destinationRecords) destById.set(d.id, d);

            // 3. Execute pure-TypeScript reconciliation engine.
            const engineOutput = executeReconciliation({
              ruleConfig: parsedRule,
              sourceRecords,
              destinationRecords,
              evaluationTime: cmd.evaluationTime ?? run.windowEndAt,
              destinationSyncComplete: completeness.complete,
            });

            // 4. Transform engine outcomes into chunked DB batch rows.
            const persistRows: PersistOutcomeRow[] = engineOutput.results.map((res) => {
              const sourceRec = sourceById.get(res.sourceEntityId);
              const matchedDestRecs = res.relatedDestinationIds
                .map((id) => destById.get(id))
                .filter((r): r is ReconciliationRecord => r !== undefined);

              const destinationExternalRefs =
                matchedDestRecs.length > 0
                  ? matchedDestRecs.map((d) => d.externalReference)
                  : res.destinationRecordRef
                    ? [res.destinationRecordRef]
                    : [];

              const amountDelta = extractNumericEvidenceField(res.evidence, 'amountVariance');
              const geoDistanceMeters = extractNumericEvidenceField(res.evidence, 'distanceMeters');

              return {
                classification: res.classification,
                confidenceScore: res.confidenceScore,
                sourceEntityType: def.sourceEntityType,
                sourceCanonicalId: res.sourceEntityId || null,
                sourceExternalRef: res.sourceRecordRef,
                destinationEntityType: def.destinationEntityType,
                destinationCanonicalIds: res.relatedDestinationIds,
                destinationExternalRefs,
                amountDelta,
                geoDistanceMeters,
                summaryMessage:
                  res.discrepancySummary ?? res.evidence[0]?.summary ?? `Classified as ${res.classification}`,
                evidence: {
                  evidenceType: res.evidence[0]?.evidenceType ?? res.classification,
                  sourceSnapshotJson: (sourceRec
                    ? summarizeRecord(sourceRec)
                    : { externalReference: res.sourceRecordRef }) as TenantPrisma.InputJsonValue,
                  destinationSnapshotJson: matchedDestRecs.map(
                    summarizeRecord,
                  ) as TenantPrisma.InputJsonValue,
                  comparisonDetailsJson: {
                    destinationSyncComplete: completeness.complete,
                    completenessReason: completeness.reason,
                    ruleVersionId: matchingRuleVersion.id,
                    ruleConfigSha256: matchingRuleVersion.ruleConfigSha256,
                    evidenceEntries: res.evidence,
                  } as unknown as TenantPrisma.InputJsonValue,
                },
                candidates: res.candidates.map((c) => ({
                  candidateType: c.candidateType,
                  confidenceScore: c.confidenceScore,
                  sourceExternalRef: c.sourceRecordRef,
                  targetExternalRef: c.targetRecordRef,
                  rationale:
                    typeof c.matchReasons['rationale'] === 'string'
                      ? c.matchReasons['rationale']
                      : `${c.candidateType} candidate between ${c.sourceRecordRef} and ${c.targetRecordRef}`,
                  evidenceJson: c.matchReasons as TenantPrisma.InputJsonValue,
                })),
              };
            });

            const persisted = await this.reconRepo.persistRunOutcomesBatch(tx, {
              reconciliationRunId: run.id,
              reconciliationDefinitionId: def.id,
              matchingRuleVersionId: matchingRuleVersion.id,
              isSynthetic: run.isSynthetic,
              outcomes: persistRows,
            });

            const durationMs = Math.max(0, Math.round(performance.now() - startedPerf));
            const matchRatePct =
              engineOutput.summary.totalSourceRecords > 0 ? engineOutput.summary.matchRatePct : null;

            await this.reconRepo.markRunCompleted(tx, run.id, {
              destinationSyncComplete: completeness.complete,
              sourceRecordCount: engineOutput.summary.totalSourceRecords,
              destinationRecordCount: engineOutput.summary.totalDestinationRecords,
              matchedCount: engineOutput.summary.matchedCount,
              partiallyMatchedCount: engineOutput.summary.partiallyMatchedCount,
              unmatchedCount: engineOutput.summary.unmatchedCount,
              pendingSyncCount: engineOutput.summary.pendingSyncCount,
              potentialDuplicateCount: engineOutput.summary.potentialDuplicateCount,
              confirmedDuplicateCount: engineOutput.summary.confirmedDuplicateCount,
              statusMismatchCount: engineOutput.summary.statusMismatchCount,
              staleTransactionCount: engineOutput.summary.staleCount,
              amountMismatchCount: engineOutput.summary.amountMismatchCount,
              insufficientDataCount: engineOutput.summary.insufficientDataCount,
              manualReviewCount: engineOutput.summary.manualReviewCount,
              matchRatePct,
              durationMs,
              aggregateSummaryJson: {
                aggregates: engineOutput.aggregates,
                completenessReason: completeness.reason,
              } as unknown as TenantPrisma.InputJsonValue,
              completedAt: new Date(),
            });

            await this.outboxRepo.publish(tx, {
              topic: DomainEvent.RECONCILIATION_COMPLETED,
              correlationId: cmd.correlationId,
              payload: {
                eventVersion: 1,
                reconciliationRunId: run.id,
                reconciliationDefinitionId: def.id,
                definitionCode: def.code,
                sourceRecordCount: engineOutput.summary.totalSourceRecords,
                destinationRecordCount: engineOutput.summary.totalDestinationRecords,
                matchedCount: engineOutput.summary.matchedCount,
                unmatchedCount: engineOutput.summary.unmatchedCount,
                potentialDuplicateCount: engineOutput.summary.potentialDuplicateCount,
                statusMismatchCount: engineOutput.summary.statusMismatchCount,
                staleTransactionCount: engineOutput.summary.staleCount,
                candidateCount: persisted.candidatesInserted,
                matchRatePct,
                durationMs,
              },
            });

            await this.auditRepo.append(tx, {
              actor: 'system:connect-reconciliation-worker',
              action: 'connect.reconciliation_run.completed',
              objectType: 'reconciliation_run',
              objectId: run.id,
              diff: {
                definitionCode: def.code,
                destinationSyncComplete: completeness.complete,
                sourceRecordCount: engineOutput.summary.totalSourceRecords,
                destinationRecordCount: engineOutput.summary.totalDestinationRecords,
                matchRatePct,
                candidatesQueued: persisted.candidatesInserted,
                durationMs,
              },
              correlationId: cmd.correlationId,
            });

            return {
              runId: run.id,
              definitionCode: def.code,
              destinationSyncComplete: completeness.complete,
              sourceRecordCount: engineOutput.summary.totalSourceRecords,
              destinationRecordCount: engineOutput.summary.totalDestinationRecords,
              resultsInserted: persisted.resultsInserted,
              evidenceInserted: persisted.evidenceInserted,
              candidatesInserted: persisted.candidatesInserted,
              matchRatePct,
              durationMs,
              engineOutput,
            };
          });

          span.setAttributes({
            'm360.reconciliation.source_count': outcome.sourceRecordCount,
            'm360.reconciliation.destination_count': outcome.destinationRecordCount,
            'm360.reconciliation.candidates': outcome.candidatesInserted,
          });

          recordConnectReconciliation({
            businessDomain,
            strategy,
            outcome: 'completed',
            durationMs: outcome.durationMs,
            classificationCounts: {
              matched: outcome.engineOutput.summary.matchedCount,
              partially_matched: outcome.engineOutput.summary.partiallyMatchedCount,
              unmatched: outcome.engineOutput.summary.unmatchedCount,
              pending_synchronisation: outcome.engineOutput.summary.pendingSyncCount,
              potential_duplicate: outcome.engineOutput.summary.potentialDuplicateCount,
              status_mismatch: outcome.engineOutput.summary.statusMismatchCount,
              stale_transaction: outcome.engineOutput.summary.staleCount,
              amount_mismatch: outcome.engineOutput.summary.amountMismatchCount,
              insufficient_data: outcome.engineOutput.summary.insufficientDataCount,
              manual_review_required: outcome.engineOutput.summary.manualReviewCount,
            },
          });

          this.logger.info(
            {
              runId: outcome.runId,
              definitionCode: outcome.definitionCode,
              sourceRecordCount: outcome.sourceRecordCount,
              destinationRecordCount: outcome.destinationRecordCount,
              matchRatePct: outcome.matchRatePct,
              candidatesInserted: outcome.candidatesInserted,
              durationMs: outcome.durationMs,
            },
            'connect reconciliation run completed',
          );

          return outcome;
        } catch (err) {
          const durationMs = Math.max(0, Math.round(performance.now() - startedPerf));
          const message = err instanceof Error ? err.message : String(err);

          await this.workerDb
            .runInActiveTenant(cmd.tenantId, (tx) =>
              this.reconRepo.markRunFailed(tx, cmd.reconciliationRunId, message, durationMs),
            )
            .catch(() => undefined);

          recordConnectReconciliation({
            businessDomain,
            strategy,
            outcome: 'failed',
            durationMs,
          });
          throw err;
        }
      },
    );
  }
}
