import { randomUUID } from 'node:crypto';

import type { OperationalFact, RuleFactType as EngineFactType } from '@m360/rules-engine';

import type {
  BusinessRule,
  Prisma as TenantPrisma,
  RuleExecution,
  RuleSimulation,
  RuleSimulationResult,
  RuleVersion,
} from '../generated/tenant-prisma/client.js';
import { RuleFactType, RuleSeverity, RuleVersionStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type BusinessRuleWithVersions = BusinessRule & {
  versions: RuleVersion[];
};

export type RuleSimulationWithResults = RuleSimulation & {
  results: RuleSimulationResult[];
};

export interface CreateBusinessRuleInput {
  code: string;
  name: string;
  description?: string | null;
  targetFactType: RuleFactType;
  severity: RuleSeverity;
  priority: number;
  departmentScope?: string | null;
  scheduleCron?: string | null;
  suppressionWindowMinutes: number;
  ruleConfigJson: TenantPrisma.InputJsonValue;
  ruleConfigSha256: string;
  effectiveFrom?: Date;
  effectiveTo?: Date | null;
  createdBy: string;
  publishImmediately?: boolean;
  isSystemDefault?: boolean;
  isSynthetic?: boolean;
}

export interface PersistRuleSimulationInput {
  businessRuleId: string;
  ruleVersionId: string;
  totalFactsEvaluated: number;
  triggeredCount: number;
  deduplicatedExceptionCount: number;
  skippedByScopeCount: number;
  durationMs: number;
  simulatedBy: string;
  isSynthetic: boolean;
  results: Array<{
    factType: RuleFactType;
    entityExternalRef: string;
    triggered: boolean;
    skippedReason: string | null;
    fingerprintSha256: string | null;
    predicateTracesJson: TenantPrisma.InputJsonValue;
    factSnapshotJson: TenantPrisma.InputJsonValue;
  }>;
}

export interface RecordRuleExecutionInput {
  businessRuleId: string;
  ruleVersionId: string;
  idempotencyKey: string;
  reconciliationRunId?: string | null;
  factsEvaluated: number;
  triggeredCount: number;
  exceptionsCreatedCount: number;
  exceptionsDeduplicatedCount: number;
  exceptionsSuppressedCount: number;
  durationMs: number;
  triggeredBy: string;
  isSynthetic: boolean;
}

const SIM_CHUNK_SIZE = 500;

/**
 * Tenant-scoped repository for Phase 3 Sprint 4 Business Rules, Rule Versions,
 * Rule Simulations, Rule Executions, and operational fact extraction.
 * Strictly `TenantTx`-only (AGENTS.md C2).
 */
export class BusinessRulesRepository {
  async listRules(
    tx: TenantTx,
    opts: {
      targetFactType?: RuleFactType;
      severity?: RuleSeverity;
      isActive?: boolean;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: BusinessRuleWithVersions[]; hasNextPage: boolean }> {
    const rows = await tx.db.businessRule.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.targetFactType ? { targetFactType: opts.targetFactType } : {}),
        ...(opts.severity ? { severity: opts.severity } : {}),
        ...(opts.isActive !== undefined ? { isActive: opts.isActive } : {}),
      },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 10 },
      },
      orderBy: [{ priority: 'asc' }, { code: 'asc' }, { id: 'asc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findRuleById(tx: TenantTx, id: string): Promise<BusinessRuleWithVersions | null> {
    return tx.db.businessRule.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 20 },
      },
    });
  }

  async findRuleByCode(tx: TenantTx, code: string): Promise<BusinessRuleWithVersions | null> {
    return tx.db.businessRule.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
      include: {
        versions: { orderBy: { versionNumber: 'desc' }, take: 20 },
      },
    });
  }

  async listRuleVersions(
    tx: TenantTx,
    opts: {
      businessRuleId: string;
      status?: RuleVersionStatus;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: RuleVersion[]; hasNextPage: boolean }> {
    const rows = await tx.db.ruleVersion.findMany({
      where: {
        municipalityId: tx.tenantId,
        businessRuleId: opts.businessRuleId,
        ...(opts.status ? { status: opts.status } : {}),
      },
      orderBy: [{ versionNumber: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findRuleVersionById(
    tx: TenantTx,
    id: string,
  ): Promise<(RuleVersion & { businessRule: BusinessRule }) | null> {
    return tx.db.ruleVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: { businessRule: true },
    });
  }

  async createRuleWithVersion(
    tx: TenantTx,
    input: CreateBusinessRuleInput,
  ): Promise<BusinessRuleWithVersions> {
    const publish = input.publishImmediately ?? false;
    const now = new Date();

    const rule = await tx.db.businessRule.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        targetFactType: input.targetFactType,
        severity: input.severity,
        priority: input.priority,
        departmentScope: input.departmentScope ?? null,
        scheduleCron: input.scheduleCron ?? null,
        suppressionWindowMinutes: input.suppressionWindowMinutes,
        isActive: publish,
        isSystemDefault: input.isSystemDefault ?? false,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    const version = await tx.db.ruleVersion.create({
      data: {
        municipalityId: tx.tenantId,
        businessRuleId: rule.id,
        versionNumber: 1,
        ruleConfigJson: input.ruleConfigJson,
        ruleConfigSha256: input.ruleConfigSha256,
        status: publish ? RuleVersionStatus.active : RuleVersionStatus.draft,
        effectiveFrom: input.effectiveFrom ?? now,
        effectiveTo: input.effectiveTo ?? null,
        createdBy: input.createdBy,
        publishedBy: publish ? input.createdBy : null,
        publishedAt: publish ? now : null,
      },
    });

    if (publish) {
      await tx.db.businessRule.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: rule.id } },
        data: { activeVersionId: version.id },
      });
    }

    const loaded = await this.findRuleById(tx, rule.id);
    if (!loaded) {
      throw new Error(`BusinessRule ${rule.id} not found immediately after creation`);
    }
    return loaded;
  }

  async publishRuleVersion(
    tx: TenantTx,
    input: {
      ruleVersionId: string;
      publishedBy: string;
      effectiveFrom?: Date;
      effectiveTo?: Date | null;
    },
  ): Promise<BusinessRuleWithVersions | null> {
    const ver = await this.findRuleVersionById(tx, input.ruleVersionId);
    if (!ver) return null;

    const now = new Date();
    // Retire any previously active versions for this business rule
    await tx.db.ruleVersion.updateMany({
      where: {
        municipalityId: tx.tenantId,
        businessRuleId: ver.businessRuleId,
        status: RuleVersionStatus.active,
        id: { not: ver.id },
      },
      data: { status: RuleVersionStatus.retired },
    });

    await tx.db.ruleVersion.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: ver.id } },
      data: {
        status: RuleVersionStatus.active,
        publishedBy: input.publishedBy,
        publishedAt: now,
        ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
        ...(input.effectiveTo !== undefined ? { effectiveTo: input.effectiveTo } : {}),
      },
    });

    await tx.db.businessRule.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: ver.businessRuleId } },
      data: {
        activeVersionId: ver.id,
        isActive: true,
        version: { increment: 1 },
      },
    });

    return this.findRuleById(tx, ver.businessRuleId);
  }

  async deactivateRule(tx: TenantTx, businessRuleId: string): Promise<BusinessRuleWithVersions | null> {
    const existing = await this.findRuleById(tx, businessRuleId);
    if (!existing) return null;

    await tx.db.businessRule.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        isActive: false,
        version: { increment: 1 },
      },
    });

    return this.findRuleById(tx, existing.id);
  }

  async persistSimulation(
    tx: TenantTx,
    input: PersistRuleSimulationInput,
  ): Promise<RuleSimulationWithResults> {
    const sim = await tx.db.ruleSimulation.create({
      data: {
        municipalityId: tx.tenantId,
        businessRuleId: input.businessRuleId,
        ruleVersionId: input.ruleVersionId,
        totalFactsEvaluated: input.totalFactsEvaluated,
        triggeredCount: input.triggeredCount,
        deduplicatedExceptionCount: input.deduplicatedExceptionCount,
        skippedByScopeCount: input.skippedByScopeCount,
        durationMs: input.durationMs,
        simulatedBy: input.simulatedBy,
        isSynthetic: input.isSynthetic,
      },
    });

    const rows: TenantPrisma.RuleSimulationResultCreateManyInput[] = input.results.map((r) => ({
      id: randomUUID(),
      municipalityId: tx.tenantId,
      ruleSimulationId: sim.id,
      factType: r.factType,
      entityExternalRef: r.entityExternalRef,
      triggered: r.triggered,
      skippedReason: r.skippedReason,
      fingerprintSha256: r.fingerprintSha256,
      predicateTracesJson: r.predicateTracesJson,
      factSnapshotJson: r.factSnapshotJson,
      isSynthetic: input.isSynthetic,
    }));

    for (let i = 0; i < rows.length; i += SIM_CHUNK_SIZE) {
      await tx.db.ruleSimulationResult.createMany({
        data: rows.slice(i, i + SIM_CHUNK_SIZE),
      });
    }

    const loaded = await tx.db.ruleSimulation.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: sim.id } },
      include: { results: { orderBy: [{ triggered: 'desc' }, { entityExternalRef: 'asc' }], take: 200 } },
    });
    if (!loaded) {
      throw new Error(`RuleSimulation ${sim.id} not found immediately after creation`);
    }
    return loaded;
  }

  async listSimulations(
    tx: TenantTx,
    opts: {
      businessRuleId?: string;
      ruleVersionId?: string;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: RuleSimulationWithResults[]; hasNextPage: boolean }> {
    const rows = await tx.db.ruleSimulation.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.businessRuleId ? { businessRuleId: opts.businessRuleId } : {}),
        ...(opts.ruleVersionId ? { ruleVersionId: opts.ruleVersionId } : {}),
      },
      include: {
        results: {
          orderBy: [{ triggered: 'desc' }, { entityExternalRef: 'asc' }],
          take: 50,
        },
      },
      orderBy: [{ simulatedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async recordRuleExecution(tx: TenantTx, input: RecordRuleExecutionInput): Promise<RuleExecution> {
    const existing = await tx.db.ruleExecution.findUnique({
      where: {
        municipalityId_idempotencyKey: {
          municipalityId: tx.tenantId,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existing) return existing;

    return tx.db.ruleExecution.create({
      data: {
        municipalityId: tx.tenantId,
        businessRuleId: input.businessRuleId,
        ruleVersionId: input.ruleVersionId,
        idempotencyKey: input.idempotencyKey,
        reconciliationRunId: input.reconciliationRunId ?? null,
        factsEvaluated: input.factsEvaluated,
        triggeredCount: input.triggeredCount,
        exceptionsCreatedCount: input.exceptionsCreatedCount,
        exceptionsDeduplicatedCount: input.exceptionsDeduplicatedCount,
        exceptionsSuppressedCount: input.exceptionsSuppressedCount,
        durationMs: input.durationMs,
        triggeredBy: input.triggeredBy,
        isSynthetic: input.isSynthetic,
      },
    });
  }

  /**
   * Loads bounded, normalised operational facts inside `TenantTx` for rule evaluation or historical simulation.
   */
  async loadOperationalFacts(
    tx: TenantTx,
    opts: {
      factType: EngineFactType;
      reconciliationRunId?: string;
      limit?: number;
    },
  ): Promise<OperationalFact[]> {
    const take = Math.min(Math.max(opts.limit ?? 500, 1), 5_000);

    if (opts.factType === 'reconciliation_result') {
      const results = await tx.db.reconciliationResult.findMany({
        where: {
          municipalityId: tx.tenantId,
          ...(opts.reconciliationRunId ? { reconciliationRunId: opts.reconciliationRunId } : {}),
        },
        include: {
          reconciliationRun: {
            select: { destinationSyncComplete: true },
          },
          reconciliationDefinition: {
            include: {
              sourceSystem: { select: { code: true, department: true, municipalEntity: true } },
              destinationSystem: { select: { code: true } },
            },
          },
        },
        orderBy: { reconciledAt: 'desc' },
        take,
      });

      return results.map((r) => ({
        factType: 'reconciliation_result',
        entityId: r.id,
        entityExternalRef: r.sourceExternalRef,
        sourceSystems: [
          r.reconciliationDefinition.sourceSystem.code,
          r.reconciliationDefinition.destinationSystem.code,
        ],
        municipalEntity: r.reconciliationDefinition.sourceSystem.municipalEntity,
        department: r.reconciliationDefinition.sourceSystem.department,
        reconciliationResultId: r.id,
        occurredAt: r.reconciledAt,
        attributes: {
          classification: r.classification,
          destinationCount: r.destinationExternalRefs.length,
          destinationSyncComplete: r.reconciliationRun.destinationSyncComplete,
          amountDelta: r.amountDelta ? r.amountDelta.toString() : null,
          geoDistanceMeters: r.geoDistanceMeters ? r.geoDistanceMeters.toString() : null,
          confidenceScore: r.confidenceScore ? r.confidenceScore.toString() : null,
          sourceEntityType: r.sourceEntityType,
          destinationEntityType: r.destinationEntityType,
        },
      }));
    }

    if (opts.factType === 'service_request') {
      const srs = await tx.db.canonicalServiceRequest.findMany({
        where: { municipalityId: tx.tenantId },
        include: { sourceSystem: { select: { code: true } } },
        orderBy: { reportedAt: 'desc' },
        take,
      });

      return srs.map((sr) => {
        const ext =
          sr.extAttributesJson &&
          typeof sr.extAttributesJson === 'object' &&
          !Array.isArray(sr.extAttributesJson)
            ? (sr.extAttributesJson as Record<string, unknown>)
            : {};
        return {
          factType: 'service_request',
          entityId: sr.id,
          entityExternalRef: sr.externalReference,
          sourceSystems: [sr.sourceSystem.code],
          municipalEntity: sr.municipalEntity,
          department: sr.department,
          occurredAt: sr.reportedAt,
          attributes: {
            normalisedStatus: sr.normalisedStatus,
            priority: sr.priority,
            serviceCategory: sr.serviceCategory,
            reportedAt: sr.reportedAt.toISOString(),
            sourceUpdatedAt: sr.sourceUpdatedAt ? sr.sourceUpdatedAt.toISOString() : null,
            resolvedAt: sr.resolvedAt ? sr.resolvedAt.toISOString() : null,
            ward: sr.ward,
            fsmAckReceived: ext['fsm_ack_received'] ?? true,
          },
        };
      });
    }

    if (opts.factType === 'work_order') {
      const wos = await tx.db.canonicalWorkOrder.findMany({
        where: { municipalityId: tx.tenantId },
        include: { sourceSystem: { select: { code: true } } },
        orderBy: { updatedAt: 'desc' },
        take,
      });

      return wos.map((wo) => ({
        factType: 'work_order',
        entityId: wo.id,
        entityExternalRef: wo.externalWorkOrderRef,
        sourceSystems: [wo.sourceSystem.code],
        department: wo.responsibleDepartment,
        occurredAt: wo.completedAt ?? wo.startedAt ?? wo.scheduledAt ?? wo.createdAt,
        attributes: {
          normalisedStatus: wo.normalisedStatus,
          priority: wo.priority,
          workCategory: wo.workCategory,
          completionEvidenceCount: wo.completionEvidenceRefs.length,
          relatedServiceRequestCount: wo.relatedServiceRequestRefs.length,
          scheduledAt: wo.scheduledAt ? wo.scheduledAt.toISOString() : null,
          startedAt: wo.startedAt ? wo.startedAt.toISOString() : null,
          completedAt: wo.completedAt ? wo.completedAt.toISOString() : null,
        },
      }));
    }

    if (opts.factType === 'connector_health') {
      const connectors = await tx.db.connector.findMany({
        where: { municipalityId: tx.tenantId },
        include: {
          sourceSystem: { select: { code: true, department: true, municipalEntity: true } },
          healthChecks: { orderBy: { checkedAt: 'desc' }, take: 1 },
        },
        take,
      });

      return connectors.map((c) => {
        const latest = c.healthChecks[0];
        const lagSec = latest?.freshnessLagSeconds ?? null;
        const freshnessExceeded = lagSec !== null ? lagSec > c.expectedFreshnessMinutes * 60 : false;
        return {
          factType: 'connector_health',
          entityId: c.id,
          entityExternalRef: c.code,
          sourceSystems: [c.sourceSystem.code],
          municipalEntity: c.sourceSystem.municipalEntity,
          department: c.sourceSystem.department,
          occurredAt: latest?.checkedAt ?? c.updatedAt,
          attributes: {
            status: latest?.status ?? 'unknown',
            circuitState: latest?.circuitState ?? 'closed',
            consecutiveFailures: latest?.consecutiveFailures ?? 0,
            freshnessLagSeconds: lagSec,
            expectedFreshnessMinutes: c.expectedFreshnessMinutes,
            freshnessExceeded,
          },
        };
      });
    }

    // rejected_record
    const rejected = await tx.db.tenantRejectedRecord.findMany({
      where: { municipalityId: tx.tenantId },
      include: { sourceSystem: { select: { code: true, department: true, municipalEntity: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });

    return rejected.map((rej) => ({
      factType: 'rejected_record',
      entityId: rej.id,
      entityExternalRef: rej.sourceRecordRef,
      sourceSystems: [rej.sourceSystem.code],
      municipalEntity: rej.sourceSystem.municipalEntity,
      department: rej.sourceSystem.department,
      occurredAt: rej.createdAt,
      attributes: {
        status: rej.status,
        classification: rej.classification,
        targetEntity: rej.targetEntity,
        reasonCodes: rej.reasonCodes,
        attemptCount: rej.attemptCount,
      },
    }));
  }
}
