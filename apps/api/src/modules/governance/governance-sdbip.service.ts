import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceInvalidTransitionError,
  GovernanceOverlapConflictError,
  GovernanceSdbipRepository,
  GovernanceVersionImmutableError,
  IdempotencyRepository,
  IndicatorVersionStatus,
  OutboxRepository,
  type IndicatorBaselineWithIndicator,
  type IndicatorDefinitionWithRelations,
  type IndicatorTargetWithRelations,
  type IndicatorVersionRecord,
  type PerformancePlanVersionWithRelations,
  type PerformancePlanWithRelations,
  type ScorecardWithRelations,
} from '@m360/database';
import {
  generateSyntheticSdbipDataset,
  getSaMunicipalFinancialYearBounds,
  GOVERNANCE_METRO_CODES,
  type GovernanceMetroCode,
  type IndicatorDataSourceSpec,
  type IndicatorEvidenceRequirement,
  type ScorecardIndicatorEntry,
} from '@m360/governance-engine';
import {
  assertSegregatedActors,
  orgUnitWhereForAbility,
  SegregationOfDutiesError,
  type AppAbility,
} from '@m360/permissions';
import { recordGovernanceOperation } from '@m360/telemetry';
import { ZodError } from 'zod';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ApprovePerformancePlanVersionGqlInput,
  ConfigureIndicatorBaselineGqlInput,
  ConfigureIndicatorTargetGqlInput,
  CreateIndicatorDefinitionGqlInput,
  CreateIndicatorVersionGqlInput,
  CreatePerformancePlanGqlInput,
  CreatePerformancePlanVersionGqlInput,
  GovernanceSdbipOverviewType,
  GovernanceSdbipSyntheticImportResultType,
  ImportSyntheticSdbipBaselineGqlInput,
  IndicatorBaselinesArgs,
  IndicatorBaselineType,
  IndicatorDataSourceSpecType,
  IndicatorDefinitionsArgs,
  IndicatorDefinitionType,
  IndicatorEvidenceRequirementType,
  IndicatorTargetsArgs,
  IndicatorTargetType,
  IndicatorVersionType,
  PerformancePlansArgs,
  PerformancePlanType,
  PerformancePlanVersionType,
  PerformanceScorecardsArgs,
  ScorecardIndicatorEntryType,
  ScorecardTypeDto,
  UpsertScorecardGqlInput,
} from './governance-sdbip.types.js';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fyLabel(financialYearEnd: number): string {
  return getSaMunicipalFinancialYearBounds(financialYearEnd).label;
}

function mapDataSources(raw: unknown): IndicatorDataSourceSpecType[] {
  if (!Array.isArray(raw)) return [];
  const items: IndicatorDataSourceSpecType[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      if (typeof rec['sourceName'] === 'string' && typeof rec['sourceType'] === 'string') {
        items.push({
          sourceName: rec['sourceName'],
          sourceType: rec['sourceType'],
          datasetOrTable: typeof rec['datasetOrTable'] === 'string' ? rec['datasetOrTable'] : null,
        });
      }
    }
  }
  return items;
}

function mapEvidenceReqs(raw: unknown): IndicatorEvidenceRequirementType[] {
  if (!Array.isArray(raw)) return [];
  const items: IndicatorEvidenceRequirementType[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      if (typeof rec['code'] === 'string' && typeof rec['label'] === 'string') {
        items.push({
          code: rec['code'],
          label: rec['label'],
          mandatory: typeof rec['mandatory'] === 'boolean' ? rec['mandatory'] : true,
        });
      }
    }
  }
  return items;
}

function mapScorecardEntries(raw: unknown): ScorecardIndicatorEntryType[] {
  if (!Array.isArray(raw)) return [];
  const items: ScorecardIndicatorEntryType[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      if (typeof rec['indicatorDefinitionId'] === 'string' && typeof rec['groupName'] === 'string') {
        items.push({
          indicatorDefinitionId: rec['indicatorDefinitionId'],
          groupName: rec['groupName'],
          weightPct: typeof rec['weightPct'] === 'string' ? rec['weightPct'] : null,
          displayOrder: typeof rec['displayOrder'] === 'number' ? rec['displayOrder'] : 0,
        });
      }
    }
  }
  return items;
}

function mapPerfPlanVersion(row: PerformancePlanVersionWithRelations): PerformancePlanVersionType {
  return {
    id: row.id,
    performancePlanId: row.performancePlanId,
    versionNumber: row.versionNumber,
    title: row.title,
    status: row.status,
    effectiveFrom: isoDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? isoDate(row.effectiveTo) : null,
    mayorApprovalRef: row.mayorApprovalRef,
    councilResolutionRef: row.councilResolutionRef,
    amendmentReason: row.amendmentReason,
    approvalNotes: row.approvalNotes,
    documentId: row.documentId,
    documentFilename: row.document?.filename ?? null,
    snapshotSha256: row.snapshotSha256,
    isDemonstrationPlan: row.isDemonstrationPlan,
    isSynthetic: row.isSynthetic,
    createdBy: row.createdBy,
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    targetCount: row._count.targets,
    scorecardCount: row._count.scorecards,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapPerfPlan(row: PerformancePlanWithRelations): PerformancePlanType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    planScope: row.planScope,
    financialYearEnd: row.financialYearEnd,
    financialYearLabel: fyLabel(row.financialYearEnd),
    strategicPlanVersionId: row.strategicPlanVersionId,
    strategicPlanCode: row.strategicPlanVersion?.strategicPlan.code ?? null,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    ownerOrgUnitName: row.ownerOrgUnit?.name ?? null,
    responsibleDepartment: row.responsibleDepartment,
    description: row.description,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdBy: row.createdBy,
    versions: row.versions.map(mapPerfPlanVersion),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapIndicatorVersion(row: IndicatorVersionRecord): IndicatorVersionType {
  return {
    id: row.id,
    indicatorDefinitionId: row.indicatorDefinitionId,
    versionNumber: row.versionNumber,
    status: row.status,
    calculationMethodology: row.calculationMethodology,
    numeratorDefinition: row.numeratorDefinition,
    denominatorDefinition: row.denominatorDefinition,
    applicablePopulation: row.applicablePopulation,
    approvedExclusions: row.approvedExclusions,
    dataSources: mapDataSources(row.dataSources),
    evidenceRequirements: mapEvidenceReqs(row.evidenceRequirements),
    effectiveFrom: isoDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? isoDate(row.effectiveTo) : null,
    versionSha256: row.versionSha256,
    isSynthetic: row.isSynthetic,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapIndicator(row: IndicatorDefinitionWithRelations): IndicatorDefinitionType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    strategicObjectiveId: row.strategicObjectiveId,
    strategicObjectiveCode: row.strategicObjective?.code ?? null,
    keyPerformanceAreaId: row.keyPerformanceAreaId,
    keyPerformanceAreaCode: row.keyPerformanceArea?.code ?? null,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    responsibleDepartment: row.responsibleDepartment,
    responsibleOfficialRef: row.responsibleOfficialRef,
    reviewerOfficialRef: row.reviewerOfficialRef,
    measurementType: row.measurementType,
    targetDirection: row.targetDirection,
    reportingFrequency: row.reportingFrequency,
    aggregationMethod: row.aggregationMethod,
    unitOfMeasure: row.unitOfMeasure,
    referenceFrameworkTag: row.referenceFrameworkTag,
    isDemonstrationIndicator: row.isDemonstrationIndicator,
    isActive: row.isActive,
    isSynthetic: row.isSynthetic,
    version: row.version,
    versions: row.versions.map(mapIndicatorVersion),
    baselines: row.baselines.map((b) => ({
      id: b.id,
      financialYearEnd: b.financialYearEnd,
      financialYearLabel: fyLabel(b.financialYearEnd),
      baselineValue: b.baselineValue ? b.baselineValue.toString() : null,
      baselineText: b.baselineText,
      sourceReference: b.sourceReference,
      auditStatus: b.auditStatus,
      isVerifiedBaseline: b.isVerifiedBaseline,
    })),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapBaseline(row: IndicatorBaselineWithIndicator): IndicatorBaselineType {
  return {
    id: row.id,
    indicatorDefinitionId: row.indicatorDefinitionId,
    indicatorCode: row.indicatorDefinition.code,
    indicatorName: row.indicatorDefinition.name,
    unitOfMeasure: row.indicatorDefinition.unitOfMeasure,
    financialYearEnd: row.financialYearEnd,
    financialYearLabel: fyLabel(row.financialYearEnd),
    baselineValue: row.baselineValue ? row.baselineValue.toString() : null,
    baselineText: row.baselineText,
    sourceReference: row.sourceReference,
    auditStatus: row.auditStatus,
    isVerifiedBaseline: row.isVerifiedBaseline,
    isSynthetic: row.isSynthetic,
    recordedBy: row.recordedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapTarget(row: IndicatorTargetWithRelations): IndicatorTargetType {
  return {
    id: row.id,
    performancePlanVersionId: row.performancePlanVersionId,
    performancePlanCode: row.performancePlanVersion.performancePlan.code,
    performancePlanVersionNumber: row.performancePlanVersion.versionNumber,
    performancePlanVersionStatus: row.performancePlanVersion.status,
    indicatorVersionId: row.indicatorVersionId,
    indicatorDefinitionId: row.indicatorVersion.indicatorDefinition.id,
    indicatorCode: row.indicatorVersion.indicatorDefinition.code,
    indicatorName: row.indicatorVersion.indicatorDefinition.name,
    indicatorVersionNumber: row.indicatorVersion.versionNumber,
    measurementType: row.indicatorVersion.indicatorDefinition.measurementType,
    targetDirection: row.indicatorVersion.indicatorDefinition.targetDirection,
    unitOfMeasure: row.indicatorVersion.indicatorDefinition.unitOfMeasure,
    responsibleDepartment: row.indicatorVersion.indicatorDefinition.responsibleDepartment,
    periodType: row.periodType,
    periodCode: row.periodCode,
    periodStart: isoDate(row.periodStart),
    periodEnd: isoDate(row.periodEnd),
    targetValue: row.targetValue ? row.targetValue.toString() : null,
    thresholdMin: row.thresholdMin ? row.thresholdMin.toString() : null,
    thresholdMax: row.thresholdMax ? row.thresholdMax.toString() : null,
    targetText: row.targetText,
    budgetReference: row.budgetReference,
    allocatedBudgetZar: row.allocatedBudgetZar ? row.allocatedBudgetZar.toString() : null,
    isDemonstrationTarget: row.isDemonstrationTarget,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapScorecard(row: ScorecardWithRelations): ScorecardTypeDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    scorecardType: row.scorecardType,
    performancePlanVersionId: row.performancePlanVersionId,
    performancePlanCode: row.performancePlanVersion.performancePlan.code,
    performancePlanVersionNumber: row.performancePlanVersion.versionNumber,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    geoAreaId: row.geoAreaId,
    geoAreaCode: row.geoArea?.code ?? null,
    strategicProgrammeId: row.strategicProgrammeId,
    strategicProgrammeCode: row.strategicProgramme?.code ?? null,
    description: row.description,
    indicatorEntries: mapScorecardEntries(row.indicatorEntries),
    allowCompositeScore: row.allowCompositeScore,
    compositeMethodologyRef: row.compositeMethodologyRef,
    isDemonstrationScorecard: row.isDemonstrationScorecard,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function extractScopedOrgUnitIds(ability: AppAbility): string[] | null {
  if (!ability.can('read', 'OrgUnit')) return null;
  const where = orgUnitWhereForAbility(ability, 'read');
  if (!where.OR || !Array.isArray(where.OR)) return null;
  const ids = new Set<string>();
  for (const clause of where.OR) {
    if ('id' in clause) {
      const idCond = clause.id as { in?: string[] } | undefined;
      if (idCond?.in && Array.isArray(idCond.in)) {
        for (const id of idCond.in) ids.add(id);
      }
    }
  }
  return ids.size > 0 ? [...ids] : null;
}

function assertSyntheticAllowed(tenant: ResolvedTenantContext, isSynthetic: boolean): void {
  if (isSynthetic && (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo)) {
    throw m360Error(
      M360ErrorCode.Forbidden,
      'Synthetic SDBIP / indicator records are prohibited in production or non-demo tenants (AGENTS.md C7).',
    );
  }
}

function translateGovernanceError(err: unknown): never {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    throw m360Error(M360ErrorCode.BadUserInput, `Invalid M360 Governance SDBIP input: ${details}`);
  }
  if (err instanceof SegregationOfDutiesError) {
    throw m360Error(M360ErrorCode.Forbidden, err.message);
  }
  if (err instanceof GovernanceEntityNotFoundError) {
    throw m360Error(M360ErrorCode.NotFound, err.message);
  }
  if (err instanceof GovernanceVersionImmutableError || err instanceof GovernanceInvalidTransitionError) {
    throw m360Error(M360ErrorCode.BadUserInput, err.message);
  }
  if (err instanceof GovernanceOverlapConflictError || err instanceof GovernanceCodeConflictError) {
    throw m360Error(M360ErrorCode.Conflict, err.message);
  }
  throw err;
}

/**
 * Application service for Phase 5 Sprint 2 — M360 Governance SDBIP Management, Versioned
 * Performance Indicators, Baselines, Targets & Organisational Scorecards.
 */
@Injectable()
export class GovernanceSdbipService {
  private readonly repo = new GovernanceSdbipRepository();
  private readonly audit = new AuditRepository();
  private readonly outbox = new OutboxRepository();
  private readonly idempotency = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async getOverview(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
  ): Promise<GovernanceSdbipOverviewType> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view SDBIP overviews.');
    }
    const start = Date.now();
    try {
      const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
      const summary = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.getSdbipOverview(tx, allowedOrgUnitIds),
      );
      recordGovernanceOperation({
        operation: 'sdbip_overview',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return summary;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'sdbip_overview',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async listPerformancePlans(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: PerformancePlansArgs,
  ): Promise<Connection<PerformancePlanType>> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view performance plans.');
    }
    const start = Date.now();
    try {
      const afterId = args.after ? decodeCursor(args.after) : null;
      const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
      const result = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listPerformancePlans(tx, {
          financialYearEnd: args.financialYearEnd ?? null,
          planScope: args.planScope ?? null,
          ownerOrgUnitId: args.ownerOrgUnitId ?? null,
          allowedOrgUnitIds,
          search: args.search ?? null,
          first: args.first,
          afterId,
        }),
      );
      const edges = result.items.map((item) => ({
        cursor: encodeCursor(item.id),
        node: mapPerfPlan(item),
      }));
      recordGovernanceOperation({
        operation: 'list_sdbip_plans',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          endCursor: edges[edges.length - 1]?.cursor ?? null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'list_sdbip_plans',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async listIndicators(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndicatorDefinitionsArgs,
  ): Promise<Connection<IndicatorDefinitionType>> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view performance indicators.');
    }
    const start = Date.now();
    try {
      const afterId = args.after ? decodeCursor(args.after) : null;
      const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
      const result = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listIndicators(tx, {
          strategicObjectiveId: args.strategicObjectiveId ?? null,
          keyPerformanceAreaId: args.keyPerformanceAreaId ?? null,
          measurementType: args.measurementType ?? null,
          targetDirection: args.targetDirection ?? null,
          ownerOrgUnitId: args.ownerOrgUnitId ?? null,
          allowedOrgUnitIds,
          activeOnly: args.activeOnly ?? null,
          search: args.search ?? null,
          first: args.first,
          afterId,
        }),
      );
      const edges = result.items.map((item) => ({
        cursor: encodeCursor(item.id),
        node: mapIndicator(item),
      }));
      recordGovernanceOperation({
        operation: 'list_indicators',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return {
        edges,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          endCursor: edges[edges.length - 1]?.cursor ?? null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'list_indicators',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async listBaselines(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndicatorBaselinesArgs,
  ): Promise<IndicatorBaselineType[]> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view indicator baselines.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listBaselines(tx, {
        indicatorDefinitionId: args.indicatorDefinitionId ?? null,
        financialYearEnd: args.financialYearEnd ?? null,
        search: args.search ?? null,
      }),
    );
    recordGovernanceOperation({
      operation: 'list_baselines',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapBaseline);
  }

  async listTargets(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: IndicatorTargetsArgs,
  ): Promise<IndicatorTargetType[]> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view indicator targets.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listTargets(tx, {
        performancePlanVersionId: args.performancePlanVersionId ?? null,
        indicatorDefinitionId: args.indicatorDefinitionId ?? null,
        indicatorVersionId: args.indicatorVersionId ?? null,
        periodType: args.periodType ?? null,
        periodCode: args.periodCode ?? null,
        search: args.search ?? null,
      }),
    );
    recordGovernanceOperation({
      operation: 'list_targets',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapTarget);
  }

  async listScorecards(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: PerformanceScorecardsArgs,
  ): Promise<ScorecardTypeDto[]> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view scorecards.');
    }
    const start = Date.now();
    const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listScorecards(tx, {
        performancePlanVersionId: args.performancePlanVersionId ?? null,
        scorecardType: args.scorecardType ?? null,
        ownerOrgUnitId: args.ownerOrgUnitId ?? null,
        allowedOrgUnitIds,
        search: args.search ?? null,
      }),
    );
    recordGovernanceOperation({
      operation: 'list_scorecards',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapScorecard);
  }

  async createPerformancePlan(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreatePerformancePlanGqlInput,
    idempotencyKey?: string,
    correlationId = 'governance-sdbip-create-plan',
  ): Promise<PerformancePlanType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create performance plans.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createPerformancePlan', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with different request arguments.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as { id: string };
            const fresh = await this.repo.findPerformancePlanById(tx, cached.id);
            if (fresh) return mapPerfPlan(fresh);
          }
        }

        const created = await this.repo.createPerformancePlan(
          tx,
          {
            code: input.code,
            name: input.name,
            planScope: input.planScope,
            financialYearEnd: input.financialYearEnd,
            strategicPlanVersionId: input.strategicPlanVersionId ?? null,
            ownerOrgUnitId: input.ownerOrgUnitId ?? null,
            ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
            responsibleDepartment: input.responsibleDepartment,
            description: input.description ?? null,
            initialVersionTitle: input.initialVersionTitle,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            mayorApprovalRef: input.mayorApprovalRef ?? null,
            councilResolutionRef: input.councilResolutionRef ?? null,
            documentId: input.documentId ?? null,
            isDemonstrationPlan: input.isDemonstrationPlan ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const dto = mapPerfPlan(created);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.sdbip_plan.created',
          objectType: 'PerformancePlan',
          objectId: created.id,
          diff: {
            code: created.code,
            planScope: created.planScope,
            financialYearEnd: created.financialYearEnd,
          },
          correlationId,
        });

        await this.outbox.publish(tx, {
          topic: 'governance.sdbip_plan.created',
          correlationId,
          payload: {
            schemaVersion: 1,
            municipalityId: tenant.id,
            planId: created.id,
            code: created.code,
            financialYearEnd: created.financialYearEnd,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: created.id });
        }

        return dto;
      });
      recordGovernanceOperation({
        operation: 'create_sdbip_plan',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'create_sdbip_plan',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async createPerformancePlanVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreatePerformancePlanVersionGqlInput,
    idempotencyKey?: string,
    correlationId = 'governance-sdbip-create-version',
  ): Promise<PerformancePlanVersionType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create performance plan versions.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createPerformancePlanVersion', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with different request arguments.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as { id: string };
            const fresh = await this.repo.findPerformancePlanVersionById(tx, cached.id);
            if (fresh) return mapPerfPlanVersion(fresh);
          }
        }

        const created = await this.repo.createPerformancePlanVersion(
          tx,
          {
            performancePlanId: input.performancePlanId,
            title: input.title,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            amendmentReason: input.amendmentReason ?? null,
            mayorApprovalRef: input.mayorApprovalRef ?? null,
            councilResolutionRef: input.councilResolutionRef ?? null,
            documentId: input.documentId ?? null,
            cloneFromVersionId: input.cloneFromVersionId ?? null,
            isDemonstrationPlan: input.isDemonstrationPlan ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const dto = mapPerfPlanVersion(created);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.sdbip_version.created',
          objectType: 'PerformancePlanVersion',
          objectId: created.id,
          diff: {
            performancePlanId: created.performancePlanId,
            versionNumber: created.versionNumber,
            clonedFrom: input.cloneFromVersionId ?? null,
            targetCount: created._count.targets,
          },
          correlationId,
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: created.id });
        }
        return dto;
      });
      recordGovernanceOperation({
        operation: 'create_sdbip_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'create_sdbip_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async submitPerformancePlanVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    planVersionId: string,
    correlationId = 'governance-sdbip-submit',
  ): Promise<PerformancePlanVersionType> {
    if (!ability.can('submit', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to submit performance plan versions for approval.',
      );
    }

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        const updated = await this.repo.submitPerformancePlanVersion(tx, planVersionId, principal.subject);
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.sdbip_version.submitted',
          objectType: 'PerformancePlanVersion',
          objectId: updated.id,
          diff: { status: updated.status, versionNumber: updated.versionNumber },
          correlationId,
        });
        await this.outbox.publish(tx, {
          topic: 'governance.sdbip_version.submitted',
          correlationId,
          payload: {
            schemaVersion: 1,
            municipalityId: tenant.id,
            planVersionId: updated.id,
            submittedBy: principal.subject,
          },
        });
        return mapPerfPlanVersion(updated);
      });
      recordGovernanceOperation({
        operation: 'submit_sdbip_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'submit_sdbip_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async approvePerformancePlanVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ApprovePerformancePlanVersionGqlInput,
    correlationId = 'governance-sdbip-approve',
  ): Promise<PerformancePlanVersionType> {
    if (!ability.can('approve', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to approve municipal SDBIP versions.');
    }

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.repo.findPerformancePlanVersionById(tx, input.planVersionId);
        if (!existing) {
          throw new GovernanceEntityNotFoundError(
            `Performance plan version ${input.planVersionId} was not found.`,
          );
        }
        // Dual-layer Segregation of Duties (application + DB CHECK perf_plan_ver_sod_chk)
        assertSegregatedActors(
          existing.submittedBy ?? existing.createdBy,
          principal.subject,
          'submitting and approving an SDBIP performance plan version',
        );

        const approved = await this.repo.approvePerformancePlanVersion(
          tx,
          {
            planVersionId: input.planVersionId,
            mayorApprovalRef: input.mayorApprovalRef,
            councilResolutionRef: input.councilResolutionRef ?? null,
            approvalNotes: input.approvalNotes ?? null,
            supersedePriorApproved: input.supersedePriorApproved ?? true,
            markAsAmended: input.markAsAmended ?? false,
          },
          principal.subject,
        );

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.sdbip_version.approved',
          objectType: 'PerformancePlanVersion',
          objectId: approved.id,
          diff: {
            status: approved.status,
            mayorApprovalRef: approved.mayorApprovalRef,
            councilResolutionRef: approved.councilResolutionRef,
            snapshotSha256: approved.snapshotSha256,
          },
          correlationId,
        });

        await this.outbox.publish(tx, {
          topic: 'governance.sdbip_version.approved',
          correlationId,
          payload: {
            schemaVersion: 1,
            municipalityId: tenant.id,
            planVersionId: approved.id,
            status: approved.status,
            approvedBy: principal.subject,
          },
        });

        return mapPerfPlanVersion(approved);
      });
      recordGovernanceOperation({
        operation: 'approve_sdbip_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'approve_sdbip_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async createIndicatorDefinition(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndicatorDefinitionGqlInput,
    idempotencyKey?: string,
    correlationId = 'governance-indicator-create',
  ): Promise<IndicatorDefinitionType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to create performance indicator definitions.',
      );
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createIndicatorDefinition', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with different request arguments.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as { id: string };
            const fresh = await this.repo.findIndicatorById(tx, cached.id);
            if (fresh) return mapIndicator(fresh);
          }
        }

        const dataSources: IndicatorDataSourceSpec[] = (input.dataSources ?? []).map((ds) => ({
          sourceName: ds.sourceName,
          sourceType: ds.sourceType,
          ...(ds.datasetOrTable ? { datasetOrTable: ds.datasetOrTable } : {}),
        }));
        const evidenceRequirements: IndicatorEvidenceRequirement[] = (input.evidenceRequirements ?? []).map(
          (ev) => ({
            code: ev.code,
            label: ev.label,
            mandatory: ev.mandatory ?? true,
          }),
        );

        const created = await this.repo.createIndicatorDefinition(
          tx,
          {
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            strategicObjectiveId: input.strategicObjectiveId ?? null,
            keyPerformanceAreaId: input.keyPerformanceAreaId ?? null,
            ownerOrgUnitId: input.ownerOrgUnitId ?? null,
            ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
            responsibleDepartment: input.responsibleDepartment,
            responsibleOfficialRef: input.responsibleOfficialRef ?? null,
            reviewerOfficialRef: input.reviewerOfficialRef ?? null,
            measurementType: input.measurementType,
            targetDirection: input.targetDirection,
            reportingFrequency: input.reportingFrequency,
            aggregationMethod: input.aggregationMethod,
            unitOfMeasure: input.unitOfMeasure,
            referenceFrameworkTag: input.referenceFrameworkTag ?? null,
            isDemonstrationIndicator: input.isDemonstrationIndicator ?? true,
            isSynthetic: input.isSynthetic ?? false,
            calculationMethodology: input.calculationMethodology,
            numeratorDefinition: input.numeratorDefinition ?? null,
            denominatorDefinition: input.denominatorDefinition ?? null,
            applicablePopulation: input.applicablePopulation ?? null,
            approvedExclusions: input.approvedExclusions ?? null,
            dataSources,
            evidenceRequirements,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            autoApproveInitialVersion: input.autoApproveInitialVersion ?? false,
          },
          principal.subject,
        );
        const dto = mapIndicator(created);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.indicator.created',
          objectType: 'IndicatorDefinition',
          objectId: created.id,
          diff: {
            code: created.code,
            measurementType: created.measurementType,
            targetDirection: created.targetDirection,
          },
          correlationId,
        });

        await this.outbox.publish(tx, {
          topic: 'governance.indicator.created',
          correlationId,
          payload: {
            schemaVersion: 1,
            municipalityId: tenant.id,
            indicatorDefinitionId: created.id,
            code: created.code,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: created.id });
        }
        return dto;
      });
      recordGovernanceOperation({
        operation: 'create_indicator',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'create_indicator',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async createIndicatorVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateIndicatorVersionGqlInput,
    idempotencyKey?: string,
    correlationId = 'governance-indicator-version-create',
  ): Promise<IndicatorVersionType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to create indicator methodology versions.',
      );
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createIndicatorVersion', input);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with different request arguments.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as { id: string };
            const ind = await this.repo.findIndicatorById(tx, input.indicatorDefinitionId);
            const freshVer = ind?.versions.find((v) => v.id === cached.id);
            if (freshVer) return mapIndicatorVersion(freshVer);
          }
        }

        const dataSources: IndicatorDataSourceSpec[] = (input.dataSources ?? []).map((ds) => ({
          sourceName: ds.sourceName,
          sourceType: ds.sourceType,
          ...(ds.datasetOrTable ? { datasetOrTable: ds.datasetOrTable } : {}),
        }));
        const evidenceRequirements: IndicatorEvidenceRequirement[] = (input.evidenceRequirements ?? []).map(
          (ev) => ({
            code: ev.code,
            label: ev.label,
            mandatory: ev.mandatory ?? true,
          }),
        );

        const created = await this.repo.createIndicatorVersion(
          tx,
          {
            indicatorDefinitionId: input.indicatorDefinitionId,
            calculationMethodology: input.calculationMethodology,
            numeratorDefinition: input.numeratorDefinition ?? null,
            denominatorDefinition: input.denominatorDefinition ?? null,
            applicablePopulation: input.applicablePopulation ?? null,
            approvedExclusions: input.approvedExclusions ?? null,
            dataSources,
            evidenceRequirements,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: input.effectiveTo ?? null,
            status: input.status ?? IndicatorVersionStatus.draft,
            supersedePriorApproved: input.supersedePriorApproved ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        const dto = mapIndicatorVersion(created);

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.indicator_version.created',
          objectType: 'IndicatorVersion',
          objectId: created.id,
          diff: {
            indicatorDefinitionId: created.indicatorDefinitionId,
            versionNumber: created.versionNumber,
            status: created.status,
            versionSha256: created.versionSha256,
          },
          correlationId,
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: created.id });
        }
        return dto;
      });
      recordGovernanceOperation({
        operation: 'create_indicator_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'create_indicator_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async configureIndicatorBaseline(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ConfigureIndicatorBaselineGqlInput,
    correlationId = 'governance-baseline-configure',
  ): Promise<IndicatorBaselineType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to configure indicator baselines.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        const saved = await this.repo.configureIndicatorBaseline(
          tx,
          {
            indicatorDefinitionId: input.indicatorDefinitionId,
            financialYearEnd: input.financialYearEnd,
            baselineValue: input.baselineValue ?? null,
            baselineText: input.baselineText ?? null,
            sourceReference: input.sourceReference,
            auditStatus: input.auditStatus ?? 'demonstration',
            isVerifiedBaseline: input.isVerifiedBaseline ?? false,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.indicator_baseline.configured',
          objectType: 'IndicatorBaseline',
          objectId: saved.id,
          diff: {
            indicatorCode: saved.indicatorDefinition.code,
            financialYearEnd: saved.financialYearEnd,
            auditStatus: saved.auditStatus,
          },
          correlationId,
        });
        return mapBaseline(saved);
      });
      recordGovernanceOperation({
        operation: 'configure_baseline',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'configure_baseline',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async configureIndicatorTarget(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ConfigureIndicatorTargetGqlInput,
    correlationId = 'governance-target-configure',
  ): Promise<IndicatorTargetType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to configure SDBIP indicator targets.',
      );
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        const saved = await this.repo.configureIndicatorTarget(
          tx,
          {
            performancePlanVersionId: input.performancePlanVersionId,
            indicatorVersionId: input.indicatorVersionId,
            periodType: input.periodType,
            periodCode: input.periodCode,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            targetValue: input.targetValue ?? null,
            thresholdMin: input.thresholdMin ?? null,
            thresholdMax: input.thresholdMax ?? null,
            targetText: input.targetText ?? null,
            budgetReference: input.budgetReference ?? null,
            allocatedBudgetZar: input.allocatedBudgetZar ?? null,
            isDemonstrationTarget: input.isDemonstrationTarget ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.indicator_target.configured',
          objectType: 'IndicatorTarget',
          objectId: saved.id,
          diff: {
            planCode: saved.performancePlanVersion.performancePlan.code,
            indicatorCode: saved.indicatorVersion.indicatorDefinition.code,
            periodCode: saved.periodCode,
          },
          correlationId,
        });
        return mapTarget(saved);
      });
      recordGovernanceOperation({
        operation: 'configure_target',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'configure_target',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async upsertScorecard(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertScorecardGqlInput,
    correlationId = 'governance-scorecard-upsert',
  ): Promise<ScorecardTypeDto> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to configure organisational scorecards.',
      );
    }
    assertSyntheticAllowed(tenant, input.isSynthetic ?? false);

    const start = Date.now();
    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        const entries: ScorecardIndicatorEntry[] = (input.indicatorEntries ?? []).map((e) => ({
          indicatorDefinitionId: e.indicatorDefinitionId,
          groupName: e.groupName,
          weightPct: e.weightPct ?? null,
          displayOrder: e.displayOrder ?? 0,
        }));
        const saved = await this.repo.upsertScorecard(
          tx,
          {
            code: input.code,
            name: input.name,
            scorecardType: input.scorecardType,
            performancePlanVersionId: input.performancePlanVersionId,
            ownerOrgUnitId: input.ownerOrgUnitId ?? null,
            ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
            geoAreaId: input.geoAreaId ?? null,
            strategicProgrammeId: input.strategicProgrammeId ?? null,
            description: input.description ?? null,
            indicatorEntries: entries,
            allowCompositeScore: input.allowCompositeScore ?? false,
            compositeMethodologyRef: input.compositeMethodologyRef ?? null,
            isDemonstrationScorecard: input.isDemonstrationScorecard ?? true,
            isSynthetic: input.isSynthetic ?? false,
          },
          principal.subject,
        );
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.scorecard.upserted',
          objectType: 'Scorecard',
          objectId: saved.id,
          diff: {
            code: saved.code,
            scorecardType: saved.scorecardType,
            allowCompositeScore: saved.allowCompositeScore,
          },
          correlationId,
        });
        return mapScorecard(saved);
      });
      recordGovernanceOperation({
        operation: 'upsert_scorecard',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'upsert_scorecard',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }

  async importSyntheticSdbipBaseline(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticSdbipBaselineGqlInput,
    correlationId = 'governance-sdbip-import-synthetic',
  ): Promise<GovernanceSdbipSyntheticImportResultType> {
    if (!ability.can('manage', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Only tenant administrators can import synthetic SDBIP demonstration baselines.',
      );
    }
    assertSyntheticAllowed(tenant, true);

    const upper = input.metroCode.trim().toUpperCase();
    if (!(GOVERNANCE_METRO_CODES as readonly string[]).includes(upper)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Unsupported metroCode '${input.metroCode}'. Expected one of: ${GOVERNANCE_METRO_CODES.join(', ')}.`,
      );
    }

    const start = Date.now();
    try {
      const dataset = generateSyntheticSdbipDataset(upper as GovernanceMetroCode);
      const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.importSyntheticSdbipBaseline(tx, dataset, principal.subject);
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.sdbip_synthetic.imported',
          objectType: 'PerformancePlan',
          objectId: `synthetic-sdbip-${upper}`,
          diff: { ...res },
          correlationId,
        });
        return res;
      });
      recordGovernanceOperation({
        operation: 'import_synthetic_sdbip',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return summary;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'import_synthetic_sdbip',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceError(err);
    }
  }
}
