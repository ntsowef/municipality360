import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  declarativeMappingConfigSchema,
  executeDeclarativeMapping,
  type Phase3CanonicalEntity,
} from '@m360/canonical-models';
import {
  AuditRepository,
  CanonicalDataRepository,
  DataMappingRepository,
  DataQualityRepository,
  OutboxRepository,
  SyncExecutionRepository,
  TenantRejectedRecordStatus,
  ValidationClassification,
  ValidationSeverity,
  type QualityReport,
  type TenantPrisma,
  type TenantRejectedRecord,
  type ValidationResult,
  type ValidationRuleWithVersions,
} from '@m360/database';
import {
  computeValidationRuleHash,
  evaluateDataQualityBatch,
  validationRuleDefinitionSchema,
  type FailureOutcome,
  type ValidationRuleSpec,
} from '@m360/data-validation';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { CanonicalDataService } from './canonical-data.service.js';
import type {
  BronzeToSilverRunResultType,
  CreateValidationRuleInput,
  DataQualitySummaryArgs,
  DataQualitySummaryType,
  DismissRejectedRecordInput,
  QualityReportType,
  RejectedRecordsArgs,
  RejectedRecordType,
  ReprocessRejectedRecordInput,
  ReprocessRejectedRecordResultType,
  RunBronzeToSilverTransformInput,
  ValidationResultsArgs,
  ValidationResultType,
  ValidationRulesArgs,
  ValidationRuleType,
} from './connect-sprint2.types.js';

function mapRule(r: ValidationRuleWithVersions): ValidationRuleType {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    targetEntity: r.targetEntity,
    dimension: r.dimension,
    severity: r.severity,
    failureOutcome: r.failureOutcome,
    isActive: r.isActive,
    version: r.version,
    isSynthetic: r.isSynthetic,
    versions: r.versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      definitionJson: v.definitionJson,
      definitionSha256: v.definitionSha256,
      createdBy: v.createdBy,
      createdAt: v.createdAt,
    })),
    createdAt: r.createdAt,
  };
}

function decToStr(val: { toString(): string } | null | undefined): string | null {
  return val === null || val === undefined ? null : val.toString();
}

function mapQualityReport(r: QualityReport): QualityReportType {
  return {
    id: r.id,
    syncExecutionId: r.syncExecutionId,
    connectorId: r.connectorId,
    targetEntity: r.targetEntity,
    totalRecords: r.totalRecords,
    validCount: r.validCount,
    validWithWarningsCount: r.validWithWarningsCount,
    rejectedCount: r.rejectedCount,
    quarantinedCount: r.quarantinedCount,
    pendingVerificationCount: r.pendingVerificationCount,
    completenessScore: decToStr(r.completenessScore),
    validityScore: decToStr(r.validityScore),
    consistencyScore: decToStr(r.consistencyScore),
    uniquenessScore: decToStr(r.uniquenessScore),
    timelinessScore: decToStr(r.timelinessScore),
    referentialIntegrityScore: decToStr(r.referentialIntegrityScore),
    geographicValidityScore: decToStr(r.geographicValidityScore),
    accuracyScore: decToStr(r.accuracyScore),
    isSynthetic: r.isSynthetic,
    generatedAt: r.generatedAt,
  };
}

function mapValidationResult(r: ValidationResult): ValidationResultType {
  return {
    id: r.id,
    syncExecutionId: r.syncExecutionId,
    validationRuleVersionId: r.validationRuleVersionId,
    targetEntity: r.targetEntity,
    sourceRecordRef: r.sourceRecordRef,
    dimension: r.dimension,
    classification: r.classification,
    passed: r.passed,
    ruleCode: r.ruleCode,
    message: r.message,
    evidenceJson: r.evidenceJson,
    isSynthetic: r.isSynthetic,
    evaluatedAt: r.evaluatedAt,
  };
}

function mapRejected(r: TenantRejectedRecord): RejectedRecordType {
  return {
    id: r.id,
    syncExecutionId: r.syncExecutionId,
    connectorId: r.connectorId,
    sourceSystemId: r.sourceSystemId,
    targetEntity: r.targetEntity,
    sourceRecordRef: r.sourceRecordRef,
    classification: r.classification,
    reasonCodes: r.reasonCodes,
    validationEvidenceJson: r.validationEvidenceJson,
    rawPayloadJson: r.rawPayloadJson,
    correctedPayloadJson: r.correctedPayloadJson,
    bronzeStorageKey: r.bronzeStorageKey,
    status: r.status,
    attemptCount: r.attemptCount,
    reprocessedCanonicalId: r.reprocessedCanonicalId,
    reprocessedBy: r.reprocessedBy,
    reprocessedAt: r.reprocessedAt,
    dismissedReason: r.dismissedReason,
    isSynthetic: r.isSynthetic,
    createdAt: r.createdAt,
  };
}

function toFailureOutcome(c: ValidationClassification): FailureOutcome {
  if (
    c === ValidationClassification.valid_with_warnings ||
    c === ValidationClassification.rejected ||
    c === ValidationClassification.quarantined ||
    c === ValidationClassification.pending_verification
  ) {
    return c;
  }
  return 'quarantined';
}

/**
 * Application service for the M360 Connect 8-dimension Data Quality Engine,
 * Rejected/Quarantined Record remediation & controlled reprocessing, and manual
 * Bronze-to-Silver transform dispatch via transactional outbox (Phase 3 §12, §14).
 */
@Injectable()
export class DataQualityService {
  private readonly dqRepo = new DataQualityRepository();
  private readonly mappingRepo = new DataMappingRepository();
  private readonly canonicalRepo = new CanonicalDataRepository();
  private readonly syncRepo = new SyncExecutionRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly canonicalService: CanonicalDataService,
  ) {}

  async listValidationRules(
    tenant: ResolvedTenantContext,
    args: ValidationRulesArgs,
  ): Promise<Connection<ValidationRuleType>> {
    const first = args.first;
    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.dqRepo.listRules(tx, {
        ...(args.targetEntity ? { targetEntity: args.targetEntity } : {}),
        ...(args.dimension ? { dimension: args.dimension } : {}),
        ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
        limit: first + 1,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({ cursor: encodeCursor(r.id), node: mapRule(r) }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async createValidationRule(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    input: CreateValidationRuleInput,
    correlationId: string,
  ): Promise<ValidationRuleType> {
    const parsedDef = validationRuleDefinitionSchema.safeParse(input.definitionJson);
    if (!parsedDef.success) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Invalid validation rule definition: ${parsedDef.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
    }

    const definitionSha256 = computeValidationRuleHash(parsedDef.data);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const created = await this.dqRepo.createRuleWithVersion(tx, {
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        targetEntity: input.targetEntity,
        dimension: input.dimension,
        severity: input.severity ?? ValidationSeverity.error,
        failureOutcome: input.failureOutcome ?? ValidationClassification.quarantined,
        definitionJson: parsedDef.data,
        definitionSha256,
        createdBy: principal.subject,
        isSynthetic: input.isSynthetic ?? false,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.dq_rule.create',
        objectType: 'ValidationRule',
        objectId: created.id,
        correlationId,
        diff: {
          code: created.code,
          targetEntity: created.targetEntity,
          dimension: created.dimension,
          definitionSha256,
        },
      });

      return mapRule(created);
    });
  }

  async getDataQualitySummary(
    tenant: ResolvedTenantContext,
    args: DataQualitySummaryArgs,
  ): Promise<DataQualitySummaryType> {
    const summary = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.dqRepo.getQualitySummary(tx, {
        ...(args.targetEntity ? { targetEntity: args.targetEntity } : {}),
        ...(args.connectorId ? { connectorId: args.connectorId } : {}),
      }),
    );

    return {
      totalReports: summary.totalReports,
      totalRecordsEvaluated: summary.totalRecordsEvaluated,
      validCount: summary.validCount,
      validWithWarningsCount: summary.validWithWarningsCount,
      rejectedCount: summary.rejectedCount,
      quarantinedCount: summary.quarantinedCount,
      pendingVerificationCount: summary.pendingVerificationCount,
      openRejectedRecords: summary.openRejectedRecords,
      completenessScore: summary.completenessScore,
      validityScore: summary.validityScore,
      consistencyScore: summary.consistencyScore,
      uniquenessScore: summary.uniquenessScore,
      timelinessScore: summary.timelinessScore,
      referentialIntegrityScore: summary.referentialIntegrityScore,
      geographicValidityScore: summary.geographicValidityScore,
      accuracyScore: summary.accuracyScore,
      recentReports: summary.recentReports.map(mapQualityReport),
    };
  }

  async listValidationResults(
    tenant: ResolvedTenantContext,
    args: ValidationResultsArgs,
  ): Promise<Connection<ValidationResultType>> {
    const first = args.first;
    const afterId = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.dqRepo.listValidationResults(tx, {
        ...(args.syncExecutionId ? { syncExecutionId: args.syncExecutionId } : {}),
        ...(args.targetEntity ? { targetEntity: args.targetEntity } : {}),
        ...(args.dimension ? { dimension: args.dimension } : {}),
        ...(args.classification ? { classification: args.classification } : {}),
        ...(args.passed !== undefined ? { passed: args.passed } : {}),
        ...(afterId ? { afterId } : {}),
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({
      cursor: encodeCursor(r.id),
      node: mapValidationResult(r),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async listRejectedRecords(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RejectedRecordsArgs,
  ): Promise<Connection<RejectedRecordType>> {
    const first = args.first;
    const afterId = args.after ? (decodeCursor(args.after) ?? undefined) : undefined;
    const scopeWhere = sourceSystemWhereForAbility(ability);

    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.dqRepo.listRejectedRecords(tx, {
        ...(args.status ? { status: args.status } : {}),
        ...(args.classification ? { classification: args.classification } : {}),
        ...(args.targetEntity ? { targetEntity: args.targetEntity } : {}),
        ...(args.connectorId ? { connectorId: args.connectorId } : {}),
        ...(afterId ? { afterId } : {}),
        sourceSystemScopeWhere: scopeWhere,
        limit: first,
      }),
    );

    const hasNextPage = rows.length > first;
    const slice = hasNextPage ? rows.slice(0, first) : rows;
    const edges = slice.map((r) => ({
      cursor: encodeCursor(r.id),
      node: mapRejected(r),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  /**
   * Authorised correction & controlled reprocessing of a quarantined or rejected record (Phase 3 §14).
   * Re-runs active declarative mapping and 8-dimension DQ rules: promotes to Silver Canonical when valid
   * (or valid with warnings); retains quarantine evidence & increments attemptCount when still failing.
   */
  async reprocessRejectedRecord(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ReprocessRejectedRecordInput,
    correlationId: string,
  ): Promise<ReprocessRejectedRecordResultType> {
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const existing = await this.dqRepo.findRejectedRecordById(tx, input.rejectedRecordId, scopeWhere);
      if (!existing) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Rejected record "${input.rejectedRecordId}" not found in active municipality.`,
        );
      }
      if (existing.status === TenantRejectedRecordStatus.reprocessed) {
        throw m360Error(
          M360ErrorCode.Conflict,
          `Rejected record "${existing.id}" has already been reprocessed into canonical entity "${existing.reprocessedCanonicalId ?? ''}".`,
        );
      }

      const lookups = await this.canonicalRepo.loadLookupSnapshot(tx);
      const activeMapping = await this.mappingRepo.findActiveVersionForSourceAndEntity(
        tx,
        existing.sourceSystemId,
        existing.targetEntity,
      );

      let mappedPayload: Record<string, unknown> = input.correctedPayloadJson;
      const diagnostics: string[] = [];

      if (activeMapping) {
        const parsedCfg = declarativeMappingConfigSchema.safeParse(activeMapping.configJson);
        if (parsedCfg.success) {
          const mapRes = executeDeclarativeMapping(parsedCfg.data, [input.correctedPayloadJson], {
            orgUnitsByKey: lookups.orgUnitsByKey,
            geoAreasByKey: lookups.geoAreasByKey,
            externalRefsByKey: {
              ...lookups.serviceRequestIdsByRef,
              ...lookups.assetIdsByRef,
            },
          });
          const row = mapRes.results[0];
          if (row) {
            if (!row.success) {
              const mapErrors = row.issues.filter((i) => i.severity === 'error');
              for (const err of mapErrors) {
                diagnostics.push(`[mapping:${err.code}] ${err.field}: ${err.message}`);
              }
              const updated = await this.dqRepo.recordReprocessFailure(tx, existing.id, {
                correctedPayloadJson: input.correctedPayloadJson as TenantPrisma.InputJsonValue,
                reasonCodes: mapErrors.map((e) => e.code),
                validationEvidenceJson: {
                  stage: 'mapping',
                  errors: mapErrors,
                  note: input.correctionNote ?? null,
                } as unknown as TenantPrisma.InputJsonValue,
                classification: ValidationClassification.rejected,
              });
              await this.auditRepo.append(tx, {
                actor: principal.subject,
                action: 'connect.rejected_record.reprocess_failed',
                objectType: 'TenantRejectedRecord',
                objectId: existing.id,
                correlationId,
                diff: { attemptCount: updated.attemptCount, diagnostics },
              });
              return {
                succeeded: false,
                canonicalEntityId: null,
                record: mapRejected(updated),
                diagnostics,
              };
            }
            mappedPayload = row.mapped;
          }
        }
      }

      const activeRules = await this.dqRepo.listRules(tx, {
        targetEntity: existing.targetEntity,
        isActive: true,
        limit: 200,
      });
      const ruleSpecs: ValidationRuleSpec[] = [];
      for (const r of activeRules) {
        const v = r.versions[0];
        if (!v) continue;
        const parsedDef = validationRuleDefinitionSchema.safeParse(v.definitionJson);
        if (!parsedDef.success) continue;
        ruleSpecs.push({
          code: r.code,
          name: r.name,
          ruleVersionId: v.id,
          targetEntity: r.targetEntity as Phase3CanonicalEntity,
          dimension: r.dimension,
          severity: r.severity,
          failureOutcome: toFailureOutcome(r.failureOutcome),
          definition: parsedDef.data,
        });
      }

      const dqBatch = evaluateDataQualityBatch(
        [{ sourceRecordRef: existing.sourceRecordRef, payload: mappedPayload }],
        ruleSpecs,
        {
          serviceRequests: new Set(Object.keys(lookups.serviceRequestIdsByRef)),
          assets: new Set(Object.keys(lookups.assetIdsByRef)),
          orgUnits: new Set(Object.values(lookups.orgUnitsByKey)),
          geoAreas: new Set(Object.values(lookups.geoAreasByKey)),
        },
      );

      const evalRow = dqBatch.records[0];
      const failingChecks = evalRow ? evalRow.ruleEvaluations.filter((e) => !e.passed) : [];
      for (const f of failingChecks) {
        diagnostics.push(`[${f.dimension}:${f.ruleCode}] ${f.message}`);
      }

      const isPromotable = !evalRow || evalRow.shouldPersistToCanonical;

      if (!isPromotable) {
        const updated = await this.dqRepo.recordReprocessFailure(tx, existing.id, {
          correctedPayloadJson: input.correctedPayloadJson as TenantPrisma.InputJsonValue,
          reasonCodes: failingChecks.map((f) => f.ruleCode),
          validationEvidenceJson: {
            stage: 'data_quality',
            classification: evalRow.classification,
            failures: failingChecks,
            note: input.correctionNote ?? null,
          } as unknown as TenantPrisma.InputJsonValue,
          classification: evalRow.classification,
        });
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.rejected_record.reprocess_failed',
          objectType: 'TenantRejectedRecord',
          objectId: existing.id,
          correlationId,
          diff: { attemptCount: updated.attemptCount, diagnostics },
        });
        return {
          succeeded: false,
          canonicalEntityId: null,
          record: mapRejected(updated),
          diagnostics,
        };
      }

      const upserted = await this.canonicalService.upsertMappedRecordInTx(tx, {
        targetEntity: existing.targetEntity,
        sourceSystemId: existing.sourceSystemId,
        mapped: mappedPayload,
        rawPayload: input.correctedPayloadJson,
        lineageBatchId: existing.syncExecutionId ?? existing.id,
        sourceRecordRef: existing.sourceRecordRef,
        bronzeStorageKey: existing.bronzeStorageKey ?? `reprocessed/${existing.id}`,
        mappingVersionId: activeMapping?.id ?? null,
        lookups,
        isSynthetic: existing.isSynthetic,
      });

      const updated = await this.dqRepo.markRejectedRecordReprocessed(tx, existing.id, {
        correctedPayloadJson: input.correctedPayloadJson as TenantPrisma.InputJsonValue,
        reprocessedCanonicalId: upserted.canonicalEntityId,
        reprocessedBy: principal.subject,
      });

      await this.outboxRepo.publish(tx, {
        topic: DomainEvent.CANONICAL_RECORD_UPDATED,
        correlationId,
        payload: {
          eventVersion: 1,
          targetEntity: existing.targetEntity,
          canonicalEntityId: upserted.canonicalEntityId,
          reprocessedFromRejectedRecordId: existing.id,
          sourceRecordRef: existing.sourceRecordRef,
          isSynthetic: existing.isSynthetic,
        },
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.rejected_record.reprocessed',
        objectType: 'TenantRejectedRecord',
        objectId: existing.id,
        correlationId,
        diff: {
          canonicalEntityId: upserted.canonicalEntityId,
          correctionNote: input.correctionNote ?? null,
          attemptCount: updated.attemptCount,
        },
      });

      return {
        succeeded: true,
        canonicalEntityId: upserted.canonicalEntityId,
        record: mapRejected(updated),
        diagnostics,
      };
    });
  }

  async dismissRejectedRecord(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DismissRejectedRecordInput,
    correlationId: string,
  ): Promise<RejectedRecordType> {
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const existing = await this.dqRepo.findRejectedRecordById(tx, input.rejectedRecordId, scopeWhere);
      if (!existing) {
        throw m360Error(M360ErrorCode.NotFound, `Rejected record "${input.rejectedRecordId}" not found.`);
      }

      const dismissed = await this.dqRepo.markRejectedRecordDismissed(
        tx,
        existing.id,
        input.reason.trim(),
        principal.subject,
      );

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.rejected_record.dismiss',
        objectType: 'TenantRejectedRecord',
        objectId: dismissed.id,
        correlationId,
        diff: { status: dismissed.status, reason: input.reason.trim() },
      });

      return mapRejected(dismissed);
    });
  }

  /**
   * Queues an asynchronous Bronze-to-Silver transform for an existing completed `SyncExecution`
   * via the transactional outbox (`DomainEvent.DATA_INGESTED`) — never enqueues uncommitted work.
   */
  async requestBronzeToSilverTransform(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RunBronzeToSilverTransformInput,
    correlationId: string,
  ): Promise<BronzeToSilverRunResultType> {
    const scopeWhere = sourceSystemWhereForAbility(ability);

    return this.tenantContext.runInTenant(tenant, async (tx) => {
      const exec = await this.syncRepo.findById(tx, input.syncExecutionId, scopeWhere);
      if (!exec) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Sync execution "${input.syncExecutionId}" not found in active municipality.`,
        );
      }

      const outbox = await this.outboxRepo.publish(tx, {
        topic: DomainEvent.DATA_INGESTED,
        correlationId,
        payload: {
          eventVersion: 1,
          connectorId: exec.connectorId,
          syncExecutionId: exec.id,
          ...(input.mappingVersionId ? { mappingVersionId: input.mappingVersionId } : {}),
          isSynthetic: exec.isSynthetic,
          requestedBy: principal.subject,
        },
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.silver_transform.request',
        objectType: 'SyncExecution',
        objectId: exec.id,
        correlationId,
        diff: {
          outboxEventId: outbox.id,
          mappingVersionId: input.mappingVersionId ?? null,
        },
      });

      return {
        queued: true,
        syncExecutionId: exec.id,
        outboxEventId: outbox.id,
        message: `Bronze-to-Silver transform queued via transactional outbox (event ${outbox.id}).`,
      };
    });
  }
}
