import { Injectable } from '@nestjs/common';
import {
  AuditRepository,
  BusinessRulesRepository,
  ExceptionPriority,
  ExceptionRepository,
  OutboxRepository,
  type TenantPrisma,
} from '@m360/database';
import {
  businessRuleConfigSchema,
  evaluateBusinessRule,
  type OperationalFact,
  type RuleFactType,
} from '@m360/rules-engine';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectExceptionEvent, recordConnectRuleEvaluation, withSpan } from '@m360/telemetry';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

export interface EvaluateRulesCommand {
  tenantId: string;
  correlationId: string;
  idempotencyPrefix: string;
  reconciliationRunId?: string;
  businessRuleId?: string;
  triggeredBy?: string;
  evaluationTime?: Date;
}

export interface ConnectRulesEvaluationOutcome {
  rulesEvaluated: number;
  factsEvaluated: number;
  rulesTriggered: number;
  exceptionsCreated: number;
  exceptionsDeduplicated: number;
  exceptionsSuppressed: number;
  durationMs: number;
}

function severityToPriority(severity: 'low' | 'medium' | 'high' | 'critical'): ExceptionPriority {
  switch (severity) {
    case 'critical':
      return ExceptionPriority.critical;
    case 'high':
      return ExceptionPriority.high;
    case 'medium':
      return ExceptionPriority.medium;
    default:
      return ExceptionPriority.low;
  }
}

/**
 * Evaluates active municipality-scoped declarative BusinessRules against operational facts inside
 * `WorkerDatabaseService.runInActiveTenant`:
 * - Respects effective date bounds (`effectiveFrom`, `effectiveTo`) and `departmentScope`.
 * - Creates or deduplicates exceptions via deterministic SHA-256 fingerprints & suppression windows,
 *   guaranteeing ZERO duplicate open exceptions on BullMQ job replay (Phase 3 §17, §31).
 * - Publishes `rule.triggered` and `exception.detected` via transactional outbox + audit log.
 * - Never modifies municipal source systems (AGENTS.md C3, C4).
 */
@Injectable()
export class ConnectRulesEvaluationService {
  private readonly rulesRepo = new BusinessRulesRepository();
  private readonly exceptionRepo = new ExceptionRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ConnectRulesEvaluationService.name);
  }

  async evaluateActiveRules(cmd: EvaluateRulesCommand): Promise<ConnectRulesEvaluationOutcome> {
    const startedPerf = performance.now();
    const evaluationTime = cmd.evaluationTime ?? new Date();
    const triggeredBy = cmd.triggeredBy ?? 'system:rules-worker';

    return withSpan(
      'm360-worker',
      'connect.rules.evaluate',
      {
        'm360.rules.reconciliation_run_id': cmd.reconciliationRunId ?? 'all',
        'm360.rules.business_rule_id': cmd.businessRuleId ?? 'all',
      },
      async (span) => {
        const outcome = await this.workerDb.runInActiveTenant(cmd.tenantId, async (tx) => {
          const allActive = cmd.businessRuleId
            ? await this.rulesRepo
                .findRuleById(tx, cmd.businessRuleId)
                .then((r) => (r && r.isActive ? [r] : []))
            : (await this.rulesRepo.listRules(tx, { isActive: true, limit: 200 })).items;

          // Cache loaded facts per RuleFactType within this single evaluation pass
          const factCache = new Map<RuleFactType, OperationalFact[]>();

          let rulesEvaluated = 0;
          let totalFactsEvaluated = 0;
          let totalTriggered = 0;
          let totalCreated = 0;
          let totalDeduplicated = 0;
          let totalSuppressed = 0;

          for (const rule of allActive) {
            const activeVer =
              rule.versions.find((v) => v.id === rule.activeVersionId) ??
              rule.versions.find((v) => v.status === 'active');
            if (!activeVer) continue;

            const ruleStart = performance.now();
            const parsedConfig = businessRuleConfigSchema.parse(activeVer.ruleConfigJson);

            let facts = factCache.get(parsedConfig.targetFactType);
            if (!facts) {
              facts = await this.rulesRepo.loadOperationalFacts(tx, {
                factType: parsedConfig.targetFactType,
                ...(cmd.reconciliationRunId ? { reconciliationRunId: cmd.reconciliationRunId } : {}),
                limit: 1_000,
              });
              factCache.set(parsedConfig.targetFactType, facts);
            }

            let ruleTriggered = 0;
            let ruleCreated = 0;
            let ruleDeduplicated = 0;
            let ruleSuppressed = 0;

            for (const fact of facts) {
              const evalOut = evaluateBusinessRule({
                municipalityId: tx.tenantId,
                ruleCode: rule.code,
                ruleName: rule.name,
                ruleVersionNumber: activeVer.versionNumber,
                config: parsedConfig,
                effectiveFrom: activeVer.effectiveFrom,
                effectiveTo: activeVer.effectiveTo,
                fact,
                evaluationTime,
              });

              if (!evalOut.triggered || !evalOut.fingerprintSha256) continue;
              ruleTriggered += 1;

              const deadlineAt = new Date(
                evaluationTime.getTime() + parsedConfig.action.investigationDeadlineHours * 3_600_000,
              );

              const upserted = await this.exceptionRepo.upsertDeduplicatedException(tx, {
                fingerprintSha256: evalOut.fingerprintSha256,
                suppressionWindowMinutes: parsedConfig.suppressionWindowMinutes,
                municipalEntity: fact.municipalEntity ?? null,
                department: fact.department ?? null,
                category: parsedConfig.action.category,
                severity: parsedConfig.severity,
                priority: severityToPriority(parsedConfig.severity),
                sourceSystems: [...fact.sourceSystems],
                relatedRecordRefs: [fact.entityExternalRef],
                reconciliationResultId: fact.reconciliationResultId ?? null,
                businessRuleId: rule.id,
                ruleVersionId: activeVer.id,
                ruleCode: rule.code,
                title: `${rule.code}: ${rule.name} (${fact.entityExternalRef})`,
                summary: parsedConfig.action.summaryTemplate ?? evalOut.summary,
                assignmentGroup: parsedConfig.action.assignmentGroup,
                investigationDeadlineAt: deadlineAt,
                requireIndependentVerification: parsedConfig.action.requireIndependentVerification,
                evidenceMetadataJson: {
                  ruleCode: rule.code,
                  ruleVersionNumber: activeVer.versionNumber,
                  ruleConfigSha256: activeVer.ruleConfigSha256,
                  factType: fact.factType,
                  entityId: fact.entityId,
                  entityExternalRef: fact.entityExternalRef,
                  predicateTraces: evalOut.predicateTraces,
                  factAttributes: fact.attributes,
                } as unknown as TenantPrisma.InputJsonValue,
                detectedBy: triggeredBy,
                isSynthetic: rule.isSynthetic,
                now: evaluationTime,
              });

              if (upserted.outcome === 'created' && upserted.exception) {
                ruleCreated += 1;
                await this.outboxRepo.publish(tx, {
                  topic: DomainEvent.RULE_TRIGGERED,
                  correlationId: cmd.correlationId,
                  payload: {
                    eventVersion: 1,
                    ruleCode: rule.code,
                    ruleVersionId: activeVer.id,
                    exceptionId: upserted.exception.id,
                    exceptionRef: upserted.exception.exceptionRef,
                    severity: parsedConfig.severity,
                  },
                });
                await this.outboxRepo.publish(tx, {
                  topic: DomainEvent.EXCEPTION_DETECTED,
                  correlationId: cmd.correlationId,
                  payload: {
                    eventVersion: 1,
                    exceptionId: upserted.exception.id,
                    exceptionRef: upserted.exception.exceptionRef,
                    ruleCode: rule.code,
                    category: parsedConfig.action.category,
                    severity: parsedConfig.severity,
                    assignmentGroup: parsedConfig.action.assignmentGroup,
                  },
                });
              } else if (upserted.outcome === 'deduplicated') {
                ruleDeduplicated += 1;
              } else {
                ruleSuppressed += 1;
              }
            }

            const ruleDurationMs = Math.max(0, Math.round(performance.now() - ruleStart));
            await this.rulesRepo.recordRuleExecution(tx, {
              businessRuleId: rule.id,
              ruleVersionId: activeVer.id,
              idempotencyKey: `${cmd.idempotencyPrefix}:${rule.code}:v${activeVer.versionNumber}`,
              reconciliationRunId: cmd.reconciliationRunId ?? null,
              factsEvaluated: facts.length,
              triggeredCount: ruleTriggered,
              exceptionsCreatedCount: ruleCreated,
              exceptionsDeduplicatedCount: ruleDeduplicated,
              exceptionsSuppressedCount: ruleSuppressed,
              durationMs: ruleDurationMs,
              triggeredBy,
              isSynthetic: rule.isSynthetic,
            });

            recordConnectRuleEvaluation({
              factType: parsedConfig.targetFactType,
              outcome: 'completed',
              durationMs: ruleDurationMs,
            });
            recordConnectExceptionEvent({
              severity: parsedConfig.severity,
              event: 'created',
              count: ruleCreated,
            });
            recordConnectExceptionEvent({
              severity: parsedConfig.severity,
              event: 'deduplicated',
              count: ruleDeduplicated,
            });
            recordConnectExceptionEvent({
              severity: parsedConfig.severity,
              event: 'suppressed',
              count: ruleSuppressed,
            });

            rulesEvaluated += 1;
            totalFactsEvaluated += facts.length;
            totalTriggered += ruleTriggered;
            totalCreated += ruleCreated;
            totalDeduplicated += ruleDeduplicated;
            totalSuppressed += ruleSuppressed;
          }

          const durationMs = Math.max(0, Math.round(performance.now() - startedPerf));
          if (rulesEvaluated > 0) {
            await this.auditRepo.append(tx, {
              actor: triggeredBy,
              action: 'connect.business_rules.evaluated',
              objectType: 'business_rule_batch',
              objectId: cmd.reconciliationRunId ?? cmd.businessRuleId ?? tx.tenantId,
              diff: {
                rulesEvaluated,
                factsEvaluated: totalFactsEvaluated,
                rulesTriggered: totalTriggered,
                exceptionsCreated: totalCreated,
                exceptionsDeduplicated: totalDeduplicated,
                exceptionsSuppressed: totalSuppressed,
                durationMs,
              },
              correlationId: cmd.correlationId,
            });
          }

          return {
            rulesEvaluated,
            factsEvaluated: totalFactsEvaluated,
            rulesTriggered: totalTriggered,
            exceptionsCreated: totalCreated,
            exceptionsDeduplicated: totalDeduplicated,
            exceptionsSuppressed: totalSuppressed,
            durationMs,
          };
        });

        span.setAttributes({
          'm360.rules.evaluated': outcome.rulesEvaluated,
          'm360.rules.exceptions_created': outcome.exceptionsCreated,
          'm360.rules.exceptions_deduplicated': outcome.exceptionsDeduplicated,
        });

        this.logger.info(outcome, 'connect business rules evaluation completed');
        return outcome;
      },
    );
  }
}
