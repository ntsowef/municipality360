import Decimal from 'decimal.js';

import type {
  Prisma as TenantPrisma,
  QualityReport,
  TenantRejectedRecord,
  ValidationResult,
  ValidationRule,
  ValidationRuleVersion,
} from '../generated/tenant-prisma/client.js';
import {
  CanonicalEntityType,
  DataQualityDimension,
  TenantRejectedRecordStatus,
  ValidationClassification,
  ValidationSeverity,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type ValidationRuleWithVersions = ValidationRule & {
  versions: ValidationRuleVersion[];
};

export interface DataQualitySummaryView {
  totalReports: number;
  totalRecordsEvaluated: number;
  validCount: number;
  validWithWarningsCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  pendingVerificationCount: number;
  openRejectedRecords: number;
  completenessScore: string | null;
  validityScore: string | null;
  consistencyScore: string | null;
  uniquenessScore: string | null;
  timelinessScore: string | null;
  referentialIntegrityScore: string | null;
  geographicValidityScore: string | null;
  /** Explicitly NULL when no authoritative reference exists (Phase 3 §14). */
  accuracyScore: string | null;
  recentReports: QualityReport[];
}

function avgDecimalStrings(values: readonly ({ toString(): string } | null | undefined)[]): string | null {
  const present = values.filter((v): v is { toString(): string } => v !== null && v !== undefined);
  if (present.length === 0) return null;
  let sum = new Decimal(0);
  for (const v of present) sum = sum.plus(new Decimal(v.toString()));
  return sum.div(present.length).toDecimalPlaces(2).toFixed(2);
}

/**
 * Tenant-scoped repository for Data Quality Rules, Validation Results, Quality Reports,
 * and Rejected/Quarantined Records (Phase 3 §14). Strictly `TenantTx`-only.
 */
export class DataQualityRepository {
  async listRules(
    tx: TenantTx,
    opts: {
      targetEntity?: CanonicalEntityType;
      dimension?: DataQualityDimension;
      isActive?: boolean;
      limit: number;
    },
  ): Promise<ValidationRuleWithVersions[]> {
    return tx.db.validationRule.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.targetEntity ? { targetEntity: opts.targetEntity } : {}),
        ...(opts.dimension ? { dimension: opts.dimension } : {}),
        ...(opts.isActive !== undefined ? { isActive: opts.isActive } : {}),
      },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 10 },
      },
      orderBy: { code: 'asc' },
      take: opts.limit,
    });
  }

  async createRuleWithVersion(
    tx: TenantTx,
    input: {
      code: string;
      name: string;
      description?: string | null;
      targetEntity: CanonicalEntityType;
      dimension: DataQualityDimension;
      severity: ValidationSeverity;
      failureOutcome: ValidationClassification;
      definitionJson: TenantPrisma.InputJsonValue;
      definitionSha256: string;
      createdBy: string;
      isSystemDefault?: boolean;
      isSynthetic?: boolean;
    },
  ): Promise<ValidationRuleWithVersions> {
    const rule = await tx.db.validationRule.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        targetEntity: input.targetEntity,
        dimension: input.dimension,
        severity: input.severity,
        failureOutcome: input.failureOutcome,
        isActive: true,
        isSystemDefault: input.isSystemDefault ?? false,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    await tx.db.validationRuleVersion.create({
      data: {
        municipalityId: tx.tenantId,
        validationRuleId: rule.id,
        versionNumber: 1,
        definitionJson: input.definitionJson,
        definitionSha256: input.definitionSha256,
        createdBy: input.createdBy,
        isActive: true,
      },
    });

    const reloaded = await tx.db.validationRule.findFirst({
      where: { municipalityId: tx.tenantId, id: rule.id },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
    if (!reloaded) throw new Error('Created ValidationRule could not be reloaded.');
    return reloaded;
  }

  async recordValidationResultsBatch(
    tx: TenantTx,
    rows: readonly {
      syncExecutionId?: string | null;
      integrationEventId?: string | null;
      validationRuleId?: string | null;
      validationRuleVersionId?: string | null;
      ruleCode: string;
      targetEntity: CanonicalEntityType;
      sourceRecordRef: string;
      canonicalEntityId?: string | null;
      dimension: DataQualityDimension;
      classification: ValidationClassification;
      passed: boolean;
      evidenceJson: TenantPrisma.InputJsonValue;
      message: string;
      isSynthetic?: boolean;
    }[],
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const res = await tx.db.validationResult.createMany({
      data: rows.map((r) => ({
        municipalityId: tx.tenantId,
        syncExecutionId: r.syncExecutionId ?? null,
        integrationEventId: r.integrationEventId ?? null,
        validationRuleId: r.validationRuleId ?? null,
        validationRuleVersionId: r.validationRuleVersionId ?? null,
        ruleCode: r.ruleCode,
        targetEntity: r.targetEntity,
        sourceRecordRef: r.sourceRecordRef,
        canonicalEntityId: r.canonicalEntityId ?? null,
        dimension: r.dimension,
        classification: r.classification,
        passed: r.passed,
        evidenceJson: r.evidenceJson,
        message: r.message,
        isSynthetic: r.isSynthetic ?? false,
      })),
    });
    return res.count;
  }

  async createQualityReport(
    tx: TenantTx,
    input: {
      syncExecutionId?: string | null;
      connectorId?: string | null;
      targetEntity: CanonicalEntityType;
      totalRecords: number;
      validCount: number;
      validWithWarningsCount: number;
      rejectedCount: number;
      quarantinedCount: number;
      pendingVerificationCount: number;
      completenessScore?: string | null;
      validityScore?: string | null;
      consistencyScore?: string | null;
      uniquenessScore?: string | null;
      timelinessScore?: string | null;
      referentialIntegrityScore?: string | null;
      geographicValidityScore?: string | null;
      accuracyScore?: string | null;
      dimensionBreakdownJson: TenantPrisma.InputJsonValue;
      isSynthetic?: boolean;
    },
  ): Promise<QualityReport> {
    return tx.db.qualityReport.create({
      data: {
        municipalityId: tx.tenantId,
        syncExecutionId: input.syncExecutionId ?? null,
        connectorId: input.connectorId ?? null,
        targetEntity: input.targetEntity,
        totalRecords: input.totalRecords,
        validCount: input.validCount,
        validWithWarningsCount: input.validWithWarningsCount,
        rejectedCount: input.rejectedCount,
        quarantinedCount: input.quarantinedCount,
        pendingVerificationCount: input.pendingVerificationCount,
        completenessScore: input.completenessScore ?? null,
        validityScore: input.validityScore ?? null,
        consistencyScore: input.consistencyScore ?? null,
        uniquenessScore: input.uniquenessScore ?? null,
        timelinessScore: input.timelinessScore ?? null,
        referentialIntegrityScore: input.referentialIntegrityScore ?? null,
        geographicValidityScore: input.geographicValidityScore ?? null,
        accuracyScore: input.accuracyScore ?? null,
        dimensionBreakdownJson: input.dimensionBreakdownJson,
        isSynthetic: input.isSynthetic ?? false,
      },
    });
  }

  async getQualitySummary(
    tx: TenantTx,
    opts: { targetEntity?: CanonicalEntityType; connectorId?: string } = {},
  ): Promise<DataQualitySummaryView> {
    const reports = await tx.db.qualityReport.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.targetEntity ? { targetEntity: opts.targetEntity } : {}),
        ...(opts.connectorId ? { connectorId: opts.connectorId } : {}),
      },
      orderBy: { generatedAt: 'desc' },
      take: 50,
    });

    const openRejectedRecords = await tx.db.tenantRejectedRecord.count({
      where: {
        municipalityId: tx.tenantId,
        status: TenantRejectedRecordStatus.open,
        ...(opts.targetEntity ? { targetEntity: opts.targetEntity } : {}),
        ...(opts.connectorId ? { connectorId: opts.connectorId } : {}),
      },
    });

    let totalRecordsEvaluated = 0;
    let validCount = 0;
    let validWithWarningsCount = 0;
    let rejectedCount = 0;
    let quarantinedCount = 0;
    let pendingVerificationCount = 0;

    for (const r of reports) {
      totalRecordsEvaluated += r.totalRecords;
      validCount += r.validCount;
      validWithWarningsCount += r.validWithWarningsCount;
      rejectedCount += r.rejectedCount;
      quarantinedCount += r.quarantinedCount;
      pendingVerificationCount += r.pendingVerificationCount;
    }

    return {
      totalReports: reports.length,
      totalRecordsEvaluated,
      validCount,
      validWithWarningsCount,
      rejectedCount,
      quarantinedCount,
      pendingVerificationCount,
      openRejectedRecords,
      completenessScore: avgDecimalStrings(reports.map((r) => r.completenessScore)),
      validityScore: avgDecimalStrings(reports.map((r) => r.validityScore)),
      consistencyScore: avgDecimalStrings(reports.map((r) => r.consistencyScore)),
      uniquenessScore: avgDecimalStrings(reports.map((r) => r.uniquenessScore)),
      timelinessScore: avgDecimalStrings(reports.map((r) => r.timelinessScore)),
      referentialIntegrityScore: avgDecimalStrings(reports.map((r) => r.referentialIntegrityScore)),
      geographicValidityScore: avgDecimalStrings(reports.map((r) => r.geographicValidityScore)),
      accuracyScore: avgDecimalStrings(reports.map((r) => r.accuracyScore)),
      recentReports: reports.slice(0, 15),
    };
  }

  async listValidationResults(
    tx: TenantTx,
    opts: {
      syncExecutionId?: string;
      targetEntity?: CanonicalEntityType;
      dimension?: DataQualityDimension;
      classification?: ValidationClassification;
      passed?: boolean;
      limit: number;
      afterId?: string;
    },
  ): Promise<ValidationResult[]> {
    return tx.db.validationResult.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.syncExecutionId ? { syncExecutionId: opts.syncExecutionId } : {}),
        ...(opts.targetEntity ? { targetEntity: opts.targetEntity } : {}),
        ...(opts.dimension ? { dimension: opts.dimension } : {}),
        ...(opts.classification ? { classification: opts.classification } : {}),
        ...(opts.passed !== undefined ? { passed: opts.passed } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
      },
      orderBy: [{ evaluatedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
  }

  async createRejectedRecordsBatch(
    tx: TenantTx,
    records: readonly {
      syncExecutionId?: string | null;
      integrationEventId?: string | null;
      connectorId?: string | null;
      sourceSystemId: string;
      targetEntity: CanonicalEntityType;
      sourceRecordRef: string;
      classification: ValidationClassification;
      reasonCodes: string[];
      validationEvidenceJson: TenantPrisma.InputJsonValue;
      rawPayloadJson: TenantPrisma.InputJsonValue;
      bronzeStorageKey?: string | null;
      isSynthetic?: boolean;
    }[],
  ): Promise<number> {
    if (records.length === 0) return 0;
    const res = await tx.db.tenantRejectedRecord.createMany({
      data: records.map((r) => ({
        municipalityId: tx.tenantId,
        syncExecutionId: r.syncExecutionId ?? null,
        integrationEventId: r.integrationEventId ?? null,
        connectorId: r.connectorId ?? null,
        sourceSystemId: r.sourceSystemId,
        targetEntity: r.targetEntity,
        sourceRecordRef: r.sourceRecordRef,
        classification: r.classification,
        reasonCodes: r.reasonCodes,
        validationEvidenceJson: r.validationEvidenceJson,
        rawPayloadJson: r.rawPayloadJson,
        bronzeStorageKey: r.bronzeStorageKey ?? null,
        status: TenantRejectedRecordStatus.open,
        isSynthetic: r.isSynthetic ?? false,
      })),
    });
    return res.count;
  }

  async listRejectedRecords(
    tx: TenantTx,
    opts: {
      status?: TenantRejectedRecordStatus;
      classification?: ValidationClassification;
      targetEntity?: CanonicalEntityType;
      connectorId?: string;
      limit: number;
      afterId?: string;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<TenantRejectedRecord[]> {
    return tx.db.tenantRejectedRecord.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.status ? { status: opts.status } : {}),
        ...(opts.classification ? { classification: opts.classification } : {}),
        ...(opts.targetEntity ? { targetEntity: opts.targetEntity } : {}),
        ...(opts.connectorId ? { connectorId: opts.connectorId } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
        ...(opts.sourceSystemScopeWhere ? { sourceSystem: opts.sourceSystemScopeWhere } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
  }

  async findRejectedRecordById(
    tx: TenantTx,
    id: string,
    sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput,
  ): Promise<TenantRejectedRecord | null> {
    return tx.db.tenantRejectedRecord.findFirst({
      where: {
        municipalityId: tx.tenantId,
        id,
        ...(sourceSystemScopeWhere ? { sourceSystem: sourceSystemScopeWhere } : {}),
      },
    });
  }

  async markRejectedRecordReprocessed(
    tx: TenantTx,
    id: string,
    input: {
      correctedPayloadJson: TenantPrisma.InputJsonValue;
      reprocessedCanonicalId: string;
      reprocessedBy: string;
    },
  ): Promise<TenantRejectedRecord> {
    return tx.db.tenantRejectedRecord.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      data: {
        status: TenantRejectedRecordStatus.reprocessed,
        correctedPayloadJson: input.correctedPayloadJson,
        reprocessedCanonicalId: input.reprocessedCanonicalId,
        reprocessedBy: input.reprocessedBy,
        reprocessedAt: new Date(),
        attemptCount: { increment: 1 },
      },
    });
  }

  async recordReprocessFailure(
    tx: TenantTx,
    id: string,
    input: {
      correctedPayloadJson: TenantPrisma.InputJsonValue;
      reasonCodes: string[];
      validationEvidenceJson: TenantPrisma.InputJsonValue;
      classification: ValidationClassification;
    },
  ): Promise<TenantRejectedRecord> {
    return tx.db.tenantRejectedRecord.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      data: {
        status: TenantRejectedRecordStatus.open,
        correctedPayloadJson: input.correctedPayloadJson,
        reasonCodes: input.reasonCodes,
        validationEvidenceJson: input.validationEvidenceJson,
        classification: input.classification,
        attemptCount: { increment: 1 },
      },
    });
  }

  async markRejectedRecordDismissed(
    tx: TenantTx,
    id: string,
    reason: string,
    actor: string,
  ): Promise<TenantRejectedRecord> {
    return tx.db.tenantRejectedRecord.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      data: {
        status: TenantRejectedRecordStatus.dismissed,
        dismissedReason: reason,
        reprocessedBy: actor,
        reprocessedAt: new Date(),
      },
    });
  }
}
