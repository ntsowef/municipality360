import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  BusinessRulesRepository,
  OutboxRepository,
  type BusinessRuleWithVersions,
  type RuleSimulationWithResults,
  type RuleVersion,
  type TenantPrisma,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import {
  businessRuleConfigSchema,
  computeRuleConfigHash,
  simulateRuleAgainstFacts,
} from '@m360/rules-engine';
import { DomainEvent } from '@m360/shared-types';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  BusinessRulesArgs,
  BusinessRuleType,
  CreateBusinessRuleInput,
  EvaluateBusinessRulesInput,
  PublishBusinessRuleInput,
  RuleEvaluationTriggerResultType,
  RuleSimulationResultsArgs,
  RuleSimulationType,
  RuleVersionsArgs,
  RuleVersionType,
  SimulateBusinessRuleInput,
} from './connect-sprint4.types.js';

function mapRuleVersion(v: RuleVersion): RuleVersionType {
  return {
    id: v.id,
    businessRuleId: v.businessRuleId,
    versionNumber: v.versionNumber,
    ruleConfigJson: v.ruleConfigJson,
    ruleConfigSha256: v.ruleConfigSha256,
    status: v.status,
    effectiveFrom: v.effectiveFrom,
    effectiveTo: v.effectiveTo,
    createdBy: v.createdBy,
    publishedBy: v.publishedBy,
    publishedAt: v.publishedAt,
    createdAt: v.createdAt,
  };
}

function mapBusinessRule(r: BusinessRuleWithVersions): BusinessRuleType {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    targetFactType: r.targetFactType,
    severity: r.severity,
    priority: r.priority,
    departmentScope: r.departmentScope,
    scheduleCron: r.scheduleCron,
    suppressionWindowMinutes: r.suppressionWindowMinutes,
    activeVersionId: r.activeVersionId,
    isActive: r.isActive,
    isSystemDefault: r.isSystemDefault,
    isSynthetic: r.isSynthetic,
    version: r.version,
    versions: r.versions.map(mapRuleVersion),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function mapSimulation(s: RuleSimulationWithResults): RuleSimulationType {
  return {
    id: s.id,
    businessRuleId: s.businessRuleId,
    ruleVersionId: s.ruleVersionId,
    totalFactsEvaluated: s.totalFactsEvaluated,
    triggeredCount: s.triggeredCount,
    deduplicatedExceptionCount: s.deduplicatedExceptionCount,
    skippedByScopeCount: s.skippedByScopeCount,
    durationMs: s.durationMs,
    simulatedBy: s.simulatedBy,
    simulatedAt: s.simulatedAt,
    isSynthetic: s.isSynthetic,
    results: s.results.map((r) => ({
      id: r.id,
      factType: r.factType,
      entityExternalRef: r.entityExternalRef,
      triggered: r.triggered,
      skippedReason: r.skippedReason,
      fingerprintSha256: r.fingerprintSha256,
      predicateTracesJson: r.predicateTracesJson,
      factSnapshotJson: r.factSnapshotJson,
    })),
  };
}

/**
 * Application service for Phase 3 Sprint 4 Declarative Business Rules Engine:
 * rule CRUD & versioning, side-effect-free historical simulation, publication, deactivation,
 * and outbox-dispatched asynchronous rule evaluation (ADR-0020, AGENTS.md C1, C3, C4).
 */
@Injectable()
export class BusinessRulesService {
  private readonly rulesRepo = new BusinessRulesRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  async listRules(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: BusinessRulesArgs,
  ): Promise<Connection<BusinessRuleType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.rulesRepo.listRules(tx, {
        ...(args.targetFactType ? { targetFactType: args.targetFactType } : {}),
        ...(args.severity ? { severity: args.severity } : {}),
        ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((r) => ({ cursor: encodeCursor(r.id), node: mapBusinessRule(r) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listRuleVersions(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: RuleVersionsArgs,
  ): Promise<Connection<RuleVersionType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.rulesRepo.listRuleVersions(tx, {
        businessRuleId: args.businessRuleId,
        ...(args.status ? { status: args.status } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((v) => ({ cursor: encodeCursor(v.id), node: mapRuleVersion(v) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listSimulationResults(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: RuleSimulationResultsArgs,
  ): Promise<Connection<RuleSimulationType>> {
    const limit = Math.min(Math.max(args.first, 1), 50);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.rulesRepo.listSimulations(tx, {
        ...(args.businessRuleId ? { businessRuleId: args.businessRuleId } : {}),
        ...(args.ruleVersionId ? { ruleVersionId: args.ruleVersionId } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((s) => ({ cursor: encodeCursor(s.id), node: mapSimulation(s) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async createRule(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: CreateBusinessRuleInput,
    correlationId: string,
  ): Promise<BusinessRuleType> {
    const parsed = businessRuleConfigSchema.safeParse(input.ruleConfigJson);
    if (!parsed.success) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Invalid declarative business rule configuration: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const cfg = parsed.data;
    const ruleHash = computeRuleConfigHash(cfg);

    const created = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const existing = await this.rulesRepo.findRuleByCode(tx, input.code);
      if (existing) {
        throw m360Error(M360ErrorCode.Conflict, `Business rule with code '${input.code}' already exists`);
      }

      const rule = await this.rulesRepo.createRuleWithVersion(tx, {
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        targetFactType: cfg.targetFactType,
        severity: cfg.severity,
        priority: cfg.priority,
        departmentScope: cfg.departmentScope,
        scheduleCron: input.scheduleCron ?? null,
        suppressionWindowMinutes: cfg.suppressionWindowMinutes,
        ruleConfigJson: cfg,
        ruleConfigSha256: ruleHash,
        ...(input.effectiveFromIso ? { effectiveFrom: new Date(input.effectiveFromIso) } : {}),
        ...(input.effectiveToIso ? { effectiveTo: new Date(input.effectiveToIso) } : {}),
        createdBy: principal.subject,
        publishImmediately: input.publishImmediately ?? false,
        isSynthetic: input.isSynthetic ?? tenant.isDemo,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.business_rule.created',
        objectType: 'business_rule',
        objectId: rule.id,
        diff: {
          code: rule.code,
          targetFactType: rule.targetFactType,
          severity: rule.severity,
          ruleConfigSha256: ruleHash,
          published: rule.isActive,
        },
        correlationId,
      });

      return rule;
    });

    return mapBusinessRule(created);
  }

  /**
   * Executes a side-effect-free historical dry-run simulation against existing tenant operational facts.
   * Creates ZERO operational exceptions.
   */
  async simulateRule(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: SimulateBusinessRuleInput,
    correlationId: string,
  ): Promise<RuleSimulationType> {
    const sim = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const ver = await this.rulesRepo.findRuleVersionById(tx, input.ruleVersionId);
      if (!ver) {
        throw m360Error(M360ErrorCode.NotFound, `RuleVersion ${input.ruleVersionId} not found`);
      }

      const parsed = businessRuleConfigSchema.parse(ver.ruleConfigJson);
      const facts = await this.rulesRepo.loadOperationalFacts(tx, {
        factType: parsed.targetFactType,
        ...(input.reconciliationRunId ? { reconciliationRunId: input.reconciliationRunId } : {}),
        limit: input.maxFacts ?? 200,
      });

      const report = simulateRuleAgainstFacts({
        municipalityId: tx.tenantId,
        ruleCode: ver.businessRule.code,
        ruleName: ver.businessRule.name,
        ruleVersionNumber: ver.versionNumber,
        config: parsed,
        facts,
      });

      const persisted = await this.rulesRepo.persistSimulation(tx, {
        businessRuleId: ver.businessRuleId,
        ruleVersionId: ver.id,
        totalFactsEvaluated: report.totalFactsEvaluated,
        triggeredCount: report.triggeredCount,
        deduplicatedExceptionCount: report.deduplicatedExceptionCount,
        skippedByScopeCount: report.skippedByScopeCount,
        durationMs: report.durationMs,
        simulatedBy: principal.subject,
        isSynthetic: ver.businessRule.isSynthetic,
        results: report.outcomes.map((o) => ({
          factType: o.fact.factType,
          entityExternalRef: o.fact.entityExternalRef,
          triggered: o.triggered,
          skippedReason: o.skippedReason,
          fingerprintSha256: o.fingerprintSha256,
          predicateTracesJson: o.predicateTraces as unknown as TenantPrisma.InputJsonValue,
          factSnapshotJson: o.fact.attributes as TenantPrisma.InputJsonValue,
        })),
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.business_rule.simulated',
        objectType: 'rule_simulation',
        objectId: persisted.id,
        diff: {
          ruleCode: ver.businessRule.code,
          versionNumber: ver.versionNumber,
          totalFactsEvaluated: report.totalFactsEvaluated,
          triggeredCount: report.triggeredCount,
          deduplicatedExceptionCount: report.deduplicatedExceptionCount,
        },
        correlationId,
      });

      return persisted;
    });

    return mapSimulation(sim);
  }

  async publishRule(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: PublishBusinessRuleInput,
    correlationId: string,
  ): Promise<BusinessRuleType> {
    const published = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const rule = await this.rulesRepo.publishRuleVersion(tx, {
        ruleVersionId: input.ruleVersionId,
        publishedBy: principal.subject,
        ...(input.effectiveFromIso ? { effectiveFrom: new Date(input.effectiveFromIso) } : {}),
        ...(input.effectiveToIso ? { effectiveTo: new Date(input.effectiveToIso) } : {}),
      });
      if (!rule) {
        throw m360Error(M360ErrorCode.NotFound, `RuleVersion ${input.ruleVersionId} not found`);
      }

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.business_rule.published',
        objectType: 'business_rule',
        objectId: rule.id,
        diff: { code: rule.code, activeVersionId: input.ruleVersionId },
        correlationId,
      });

      return rule;
    });

    return mapBusinessRule(published);
  }

  async deactivateRule(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    businessRuleId: string,
    correlationId: string,
  ): Promise<BusinessRuleType> {
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const rule = await this.rulesRepo.deactivateRule(tx, businessRuleId);
      if (!rule) {
        throw m360Error(M360ErrorCode.NotFound, `BusinessRule ${businessRuleId} not found`);
      }

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.business_rule.deactivated',
        objectType: 'business_rule',
        objectId: rule.id,
        diff: { code: rule.code, isActive: false },
        correlationId,
      });

      return rule;
    });

    return mapBusinessRule(updated);
  }

  /** Queues an asynchronous rules-evaluation pass via transactional outbox (never enqueues uncommitted data). */
  async triggerRuleEvaluation(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: EvaluateBusinessRulesInput,
    correlationId: string,
  ): Promise<RuleEvaluationTriggerResultType> {
    const event = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const published = await this.outboxRepo.publish(tx, {
        topic: DomainEvent.RULES_EVALUATION_REQUESTED,
        correlationId,
        payload: {
          eventVersion: 1,
          ...(input.reconciliationRunId ? { reconciliationRunId: input.reconciliationRunId } : {}),
          ...(input.businessRuleId ? { businessRuleId: input.businessRuleId } : {}),
          triggeredBy: principal.subject,
        },
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.business_rules.evaluation_requested',
        objectType: 'outbox_event',
        objectId: published.id,
        diff: {
          reconciliationRunId: input.reconciliationRunId ?? null,
          businessRuleId: input.businessRuleId ?? null,
        },
        correlationId,
      });

      return published;
    });

    return {
      queued: true,
      outboxEventId: event.id,
      message: 'Business rules evaluation pass queued via transactional outbox.',
    };
  }
}
