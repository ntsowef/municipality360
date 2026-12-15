import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceInvalidTransitionError,
  GovernanceOverlapConflictError,
  GovernanceStrategyRepository,
  GovernanceVersionImmutableError,
  IdempotencyRepository,
  OutboxRepository,
  type KeyPerformanceAreaWithRelations,
  type ObjectiveProgrammeLinkWithRelations,
  type StrategicInitiativeWithRelations,
  type StrategicObjectiveWithRelations,
  type StrategicPlanVersionWithRelations,
  type StrategicPlanWithRelations,
  type StrategicProgrammeWithRelations,
} from '@m360/database';
import {
  formatIdpCycleLabel,
  generateSyntheticGovernanceDataset,
  GOVERNANCE_METRO_CODES,
  type GovernanceMetroCode,
  type StrategicPriorityItem,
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
  ApproveStrategicPlanVersionGqlInput,
  CreateStrategicPlanGqlInput,
  CreateStrategicPlanVersionGqlInput,
  GovernanceOverviewType,
  GovernanceSyntheticImportResultType,
  ImportSyntheticGovernanceBaselineGqlInput,
  KeyPerformanceAreasArgs,
  KeyPerformanceAreaType,
  LinkObjectiveToProgrammeGqlInput,
  ObjectiveProgrammeLinkType,
  StrategicInitiativeType,
  StrategicObjectivesArgs,
  StrategicObjectiveType,
  StrategicPlansArgs,
  StrategicPlanTypeDto,
  StrategicPlanVersionType,
  StrategicPriorityItemType,
  StrategicProgrammesArgs,
  StrategicProgrammeType,
  UpsertKeyPerformanceAreaGqlInput,
  UpsertStrategicInitiativeGqlInput,
  UpsertStrategicObjectiveGqlInput,
  UpsertStrategicProgrammeGqlInput,
} from './governance.types.js';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function mapPriorities(raw: unknown): StrategicPriorityItemType[] {
  if (!Array.isArray(raw)) return [];
  const list: StrategicPriorityItemType[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (typeof rec['code'] === 'string' && typeof rec['title'] === 'string') {
        list.push({
          code: rec['code'],
          title: rec['title'],
          description: typeof rec['description'] === 'string' ? rec['description'] : null,
        });
      }
    }
  }
  return list;
}

function normalisePrioritiesInput(
  items?: readonly { code: string; title: string; description?: string | null }[] | null,
): StrategicPriorityItem[] {
  if (!items) return [];
  return items.map((item) => ({
    code: item.code,
    title: item.title,
    ...(item.description ? { description: item.description } : {}),
  }));
}

function mapPlanVersion(row: StrategicPlanVersionWithRelations): StrategicPlanVersionType {
  return {
    id: row.id,
    strategicPlanId: row.strategicPlanId,
    versionNumber: row.versionNumber,
    title: row.title,
    status: row.status,
    vision: row.vision,
    mission: row.mission,
    strategicPriorities: mapPriorities(row.strategicPriorities),
    effectiveFrom: isoDate(row.effectiveFrom),
    effectiveTo: row.effectiveTo ? isoDate(row.effectiveTo) : null,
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
    kpaCount: row._count.keyPerformanceAreas,
    objectiveCount: row._count.objectives,
    programmeCount: row._count.programmes,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapPlan(row: StrategicPlanWithRelations): StrategicPlanTypeDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    planType: row.planType,
    municipalEntity: row.municipalEntity,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    ownerOrgUnitName: row.ownerOrgUnit?.name ?? null,
    cycleStartYear: row.cycleStartYear,
    cycleEndYear: row.cycleEndYear,
    cycleLabel: formatIdpCycleLabel(row.cycleStartYear, row.cycleEndYear),
    description: row.description,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdBy: row.createdBy,
    versions: row.versions.map(mapPlanVersion),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapKpa(row: KeyPerformanceAreaWithRelations): KeyPerformanceAreaType {
  return {
    id: row.id,
    planVersionId: row.planVersionId,
    planCode: row.planVersion.strategicPlan.code,
    planName: row.planVersion.strategicPlan.name,
    planVersionNumber: row.planVersion.versionNumber,
    planVersionStatus: row.planVersion.status,
    code: row.code,
    name: row.name,
    description: row.description,
    displayOrder: row.displayOrder,
    weightPct: row.weightPct ? row.weightPct.toString() : null,
    isDemonstrationKpa: row.isDemonstrationKpa,
    isSynthetic: row.isSynthetic,
    objectiveCount: row._count.objectives,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapObjective(row: StrategicObjectiveWithRelations): StrategicObjectiveType {
  return {
    id: row.id,
    planVersionId: row.planVersionId,
    planCode: row.planVersion.strategicPlan.code,
    planVersionNumber: row.planVersion.versionNumber,
    planVersionStatus: row.planVersion.status,
    keyPerformanceAreaId: row.keyPerformanceAreaId,
    keyPerformanceAreaCode: row.keyPerformanceArea.code,
    keyPerformanceAreaName: row.keyPerformanceArea.name,
    code: row.code,
    name: row.name,
    description: row.description,
    expectedOutcome: row.expectedOutcome,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    ownerOrgUnitName: row.ownerOrgUnit?.name ?? null,
    responsibleDepartment: row.responsibleDepartment,
    responsibleOfficialRef: row.responsibleOfficialRef,
    indicativeBudgetZar: row.indicativeBudgetZar ? row.indicativeBudgetZar.toString() : null,
    priorityOrder: row.priorityOrder,
    isSynthetic: row.isSynthetic,
    linkedProgrammes: row.programmeLinks.map((lnk) => ({
      id: lnk.id,
      targetId: lnk.programme.id,
      targetCode: lnk.programme.code,
      targetName: lnk.programme.name,
      contributionNotes: lnk.contributionNotes,
      allocationWeightPct: lnk.allocationWeightPct ? lnk.allocationWeightPct.toString() : null,
    })),
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapInitiative(
  row: StrategicInitiativeWithRelations & { strategicProgrammeId: string },
): StrategicInitiativeType {
  return {
    id: row.id,
    strategicProgrammeId: row.strategicProgrammeId,
    code: row.code,
    name: row.name,
    description: row.description,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    geoAreaId: row.geoAreaId,
    wardCode: row.wardCode ?? row.geoArea?.code ?? null,
    indicativeBudgetZar: row.indicativeBudgetZar ? row.indicativeBudgetZar.toString() : null,
    plannedStartDate: row.plannedStartDate ? isoDate(row.plannedStartDate) : null,
    plannedEndDate: row.plannedEndDate ? isoDate(row.plannedEndDate) : null,
    status: row.status,
    isSynthetic: row.isSynthetic,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapProgramme(row: StrategicProgrammeWithRelations): StrategicProgrammeType {
  return {
    id: row.id,
    planVersionId: row.planVersionId,
    planCode: row.planVersion.strategicPlan.code,
    planVersionNumber: row.planVersion.versionNumber,
    planVersionStatus: row.planVersion.status,
    code: row.code,
    name: row.name,
    description: row.description,
    ownerOrgUnitId: row.ownerOrgUnitId,
    ownerOrgUnitCode: row.ownerOrgUnit?.code ?? null,
    ownerOrgUnitName: row.ownerOrgUnit?.name ?? null,
    responsibleDepartment: row.responsibleDepartment,
    responsibleOfficialRef: row.responsibleOfficialRef,
    budgetReference: row.budgetReference,
    indicativeAllocationZar: row.indicativeAllocationZar ? row.indicativeAllocationZar.toString() : null,
    startDate: row.startDate ? isoDate(row.startDate) : null,
    endDate: row.endDate ? isoDate(row.endDate) : null,
    status: row.status,
    isSynthetic: row.isSynthetic,
    initiatives: row.initiatives.map(mapInitiative),
    linkedObjectives: row.objectiveLinks.map((lnk) => ({
      id: lnk.id,
      targetId: lnk.objective.id,
      targetCode: lnk.objective.code,
      targetName: lnk.objective.name,
      contributionNotes: lnk.contributionNotes,
      allocationWeightPct: lnk.allocationWeightPct ? lnk.allocationWeightPct.toString() : null,
    })),
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapLink(row: ObjectiveProgrammeLinkWithRelations): ObjectiveProgrammeLinkType {
  return {
    id: row.id,
    strategicObjectiveId: row.strategicObjectiveId,
    objectiveCode: row.objective.code,
    objectiveName: row.objective.name,
    strategicProgrammeId: row.strategicProgrammeId,
    programmeCode: row.programme.code,
    programmeName: row.programme.name,
    contributionNotes: row.contributionNotes,
    allocationWeightPct: row.allocationWeightPct ? row.allocationWeightPct.toString() : null,
    isSynthetic: row.isSynthetic,
    createdAt: row.createdAt,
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
      'Synthetic governance records are prohibited in production or non-demo tenants (AGENTS.md C7).',
    );
  }
}

function translateGovernanceDomainError(err: unknown): never {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    throw m360Error(M360ErrorCode.BadUserInput, `Invalid M360 Governance input: ${details}`);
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
 * Application service for Phase 5 Sprint 1 — M360 Governance Strategic Planning & IDP Management.
 * Enforces CASL abilities, Layer-3 org_unit scoping, maker-checker Segregation of Duties,
 * idempotency, hash-chained audit logging, transactional outbox publication, and OTel metrics.
 */
@Injectable()
export class GovernanceStrategyService {
  private readonly repo = new GovernanceStrategyRepository();
  private readonly audit = new AuditRepository();
  private readonly outbox = new OutboxRepository();
  private readonly idempotency = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async getOverview(tenant: ResolvedTenantContext, ability: AppAbility): Promise<GovernanceOverviewType> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view M360 Governance overviews.');
    }
    const start = Date.now();
    try {
      const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
      const summary = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.getOverviewSummary(tx, allowedOrgUnitIds),
      );
      recordGovernanceOperation({ operation: 'overview', outcome: 'ok', durationMs: Date.now() - start });
      return summary;
    } catch (err) {
      recordGovernanceOperation({ operation: 'overview', outcome: 'error', durationMs: Date.now() - start });
      throw err;
    }
  }

  async listPlans(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: StrategicPlansArgs,
  ): Promise<Connection<StrategicPlanTypeDto>> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view strategic plans.');
    }
    const start = Date.now();
    try {
      const afterId = args.after ? decodeCursor(args.after) : null;
      const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
      const result = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.listPlans(tx, {
          planType: args.planType ?? null,
          ownerOrgUnitId: args.ownerOrgUnitId ?? null,
          allowedOrgUnitIds,
          search: args.search ?? null,
          first: args.first,
          afterId,
        }),
      );
      const edges = result.items.map((item) => ({
        cursor: encodeCursor(item.id),
        node: mapPlan(item),
      }));
      recordGovernanceOperation({ operation: 'list_plans', outcome: 'ok', durationMs: Date.now() - start });
      return {
        edges,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          endCursor: edges[edges.length - 1]?.cursor ?? null,
        },
      };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'list_plans',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async getPlanById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<StrategicPlanTypeDto | null> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view strategic plans.');
    }
    const start = Date.now();
    const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
    const plan = await this.tenancy.runInTenant(tenant, (tx) => this.repo.findPlanById(tx, id));
    recordGovernanceOperation({ operation: 'get_plan', outcome: 'ok', durationMs: Date.now() - start });
    if (!plan) return null;
    if (allowedOrgUnitIds && plan.ownerOrgUnitId && !allowedOrgUnitIds.includes(plan.ownerOrgUnitId)) {
      return null;
    }
    return mapPlan(plan);
  }

  async listKeyPerformanceAreas(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: KeyPerformanceAreasArgs,
  ): Promise<KeyPerformanceAreaType[]> {
    if (!ability.can('read', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view Key Performance Areas.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listKeyPerformanceAreas(tx, {
        planVersionId: args.planVersionId ?? null,
        search: args.search ?? null,
      }),
    );
    recordGovernanceOperation({ operation: 'list_kpas', outcome: 'ok', durationMs: Date.now() - start });
    return rows.map(mapKpa);
  }

  async listObjectives(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: StrategicObjectivesArgs,
  ): Promise<StrategicObjectiveType[]> {
    if (!ability.can('read', 'StrategicObjective')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view strategic objectives.');
    }
    const start = Date.now();
    const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listObjectives(tx, {
        planVersionId: args.planVersionId ?? null,
        keyPerformanceAreaId: args.keyPerformanceAreaId ?? null,
        ownerOrgUnitId: args.ownerOrgUnitId ?? null,
        allowedOrgUnitIds,
        search: args.search ?? null,
      }),
    );
    recordGovernanceOperation({
      operation: 'list_objectives',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapObjective);
  }

  async listProgrammes(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: StrategicProgrammesArgs,
  ): Promise<StrategicProgrammeType[]> {
    if (!ability.can('read', 'StrategicProgramme')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view strategic programmes.');
    }
    const start = Date.now();
    const allowedOrgUnitIds = extractScopedOrgUnitIds(ability);
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listProgrammes(tx, {
        planVersionId: args.planVersionId ?? null,
        status: args.status ?? null,
        ownerOrgUnitId: args.ownerOrgUnitId ?? null,
        allowedOrgUnitIds,
        search: args.search ?? null,
      }),
    );
    recordGovernanceOperation({
      operation: 'list_programmes',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapProgramme);
  }

  async createStrategicPlan(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateStrategicPlanGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<StrategicPlanTypeDto> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create strategic plans.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);

    const start = Date.now();
    const payload = {
      code: input.code,
      name: input.name,
      planType: input.planType,
      municipalEntity: input.municipalEntity ?? null,
      ownerOrgUnitId: input.ownerOrgUnitId ?? null,
      ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
      cycleStartYear: input.cycleStartYear,
      cycleEndYear: input.cycleEndYear,
      description: input.description ?? null,
      initialVersionTitle: input.initialVersionTitle,
      vision: input.vision ?? null,
      mission: input.mission ?? null,
      strategicPriorities: normalisePrioritiesInput(input.strategicPriorities),
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      documentId: input.documentId ?? null,
      isDemonstrationPlan: input.isDemonstrationPlan,
      isSynthetic: input.isSynthetic,
    };

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createStrategicPlan', payload);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as { id: string };
            const fresh = await this.repo.findPlanById(tx, cached.id);
            if (fresh) return mapPlan(fresh);
          }
        }

        const saved = await this.repo.createStrategicPlan(tx, payload, principal.subject);
        const mapped = mapPlan(saved);
        const corr = correlationId ?? 'governance-plan-create';

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_plan.create',
          objectType: 'StrategicPlan',
          objectId: saved.id,
          correlationId: corr,
          diff: {
            code: saved.code,
            planType: saved.planType,
            cycleStartYear: saved.cycleStartYear,
            cycleEndYear: saved.cycleEndYear,
            initialVersionId: saved.versions[0]?.id ?? null,
          },
        });

        await this.outbox.publish(tx, {
          topic: 'governance.strategic_plan.created',
          correlationId: corr,
          payload: {
            schemaVersion: 1,
            planId: saved.id,
            planCode: saved.code,
            planType: saved.planType,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: saved.id });
        }
        return mapped;
      });
      recordGovernanceOperation({ operation: 'create_plan', outcome: 'ok', durationMs: Date.now() - start });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'create_plan',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async createStrategicPlanVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateStrategicPlanVersionGqlInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<StrategicPlanVersionType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to create strategic plan versions.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);

    const start = Date.now();
    const payload = {
      strategicPlanId: input.strategicPlanId,
      title: input.title,
      vision: input.vision ?? null,
      mission: input.mission ?? null,
      strategicPriorities: normalisePrioritiesInput(input.strategicPriorities),
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      amendmentReason: input.amendmentReason ?? null,
      documentId: input.documentId ?? null,
      cloneFromVersionId: input.cloneFromVersionId ?? null,
      isDemonstrationPlan: input.isDemonstrationPlan,
      isSynthetic: input.isSynthetic,
    };

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const hash = computeRequestHash('createStrategicPlanVersion', payload);
          const decision = await this.idempotency.begin(tx, idempotencyKey, hash);
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was previously used with a different request payload.',
            );
          }
          if (decision.kind === 'replay') {
            const cached = decision.response as { id: string };
            const fresh = await this.repo.findPlanVersionById(tx, cached.id);
            if (fresh) return mapPlanVersion(fresh);
          }
        }

        const saved = await this.repo.createStrategicPlanVersion(tx, payload, principal.subject);
        const mapped = mapPlanVersion(saved);
        const corr = correlationId ?? 'governance-plan-version-create';

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_plan_version.create',
          objectType: 'StrategicPlanVersion',
          objectId: saved.id,
          correlationId: corr,
          diff: {
            strategicPlanId: saved.strategicPlanId,
            versionNumber: saved.versionNumber,
            status: saved.status,
            clonedFromVersionId: input.cloneFromVersionId ?? null,
            snapshotSha256: saved.snapshotSha256,
          },
        });

        await this.outbox.publish(tx, {
          topic: 'governance.strategic_plan_version.created',
          correlationId: corr,
          payload: {
            schemaVersion: 1,
            planId: saved.strategicPlanId,
            planVersionId: saved.id,
            versionNumber: saved.versionNumber,
          },
        });

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, { id: saved.id });
        }
        return mapped;
      });
      recordGovernanceOperation({
        operation: 'create_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return result;
    } catch (err) {
      recordGovernanceOperation({
        operation: 'create_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async submitStrategicPlanVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    planVersionId: string,
    correlationId?: string,
  ): Promise<StrategicPlanVersionType> {
    if (!ability.can('submit', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to submit strategic plan versions.');
    }
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const updated = await this.repo.submitStrategicPlanVersion(tx, planVersionId, principal.subject);
        const corr = correlationId ?? 'governance-plan-version-submit';
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_plan_version.submit',
          objectType: 'StrategicPlanVersion',
          objectId: updated.id,
          correlationId: corr,
          diff: {
            strategicPlanId: updated.strategicPlanId,
            versionNumber: updated.versionNumber,
            status: updated.status,
            submittedBy: updated.submittedBy,
          },
        });
        await this.outbox.publish(tx, {
          topic: 'governance.strategic_plan_version.submitted',
          correlationId: corr,
          payload: {
            schemaVersion: 1,
            planId: updated.strategicPlanId,
            planVersionId: updated.id,
            versionNumber: updated.versionNumber,
          },
        });
        return updated;
      });
      recordGovernanceOperation({
        operation: 'submit_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapPlanVersion(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'submit_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async approveStrategicPlanVersion(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ApproveStrategicPlanVersionGqlInput,
    correlationId?: string,
  ): Promise<StrategicPlanVersionType> {
    if (!ability.can('approve', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to approve strategic plan versions.');
    }
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const existing = await this.repo.findPlanVersionById(tx, input.planVersionId);
        if (!existing) {
          throw new GovernanceEntityNotFoundError(
            `Strategic plan version ${input.planVersionId} was not found.`,
          );
        }
        // Maker-checker Segregation of Duties (ADR-0021, ADR-0025): approver cannot be submitter (or author if same).
        if (existing.submittedBy) {
          assertSegregatedActors(
            existing.submittedBy,
            principal.subject,
            'submitting and approving a strategic plan version',
          );
        }

        const approved = await this.repo.approveStrategicPlanVersion(
          tx,
          {
            planVersionId: input.planVersionId,
            councilResolutionRef: input.councilResolutionRef,
            approvalNotes: input.approvalNotes ?? null,
            supersedePriorApproved: input.supersedePriorApproved,
            markAsAmended: input.markAsAmended,
          },
          principal.subject,
        );

        const corr = correlationId ?? 'governance-plan-version-approve';
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_plan_version.approve',
          objectType: 'StrategicPlanVersion',
          objectId: approved.id,
          correlationId: corr,
          diff: {
            strategicPlanId: approved.strategicPlanId,
            versionNumber: approved.versionNumber,
            status: approved.status,
            councilResolutionRef: approved.councilResolutionRef,
            submittedBy: approved.submittedBy,
            approvedBy: approved.approvedBy,
            snapshotSha256: approved.snapshotSha256,
          },
        });

        await this.outbox.publish(tx, {
          topic: 'governance.strategic_plan_version.approved',
          correlationId: corr,
          payload: {
            schemaVersion: 1,
            planId: approved.strategicPlanId,
            planVersionId: approved.id,
            versionNumber: approved.versionNumber,
            status: approved.status,
            snapshotSha256: approved.snapshotSha256,
          },
        });

        return approved;
      });
      recordGovernanceOperation({
        operation: 'approve_version',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapPlanVersion(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'approve_version',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async upsertKeyPerformanceArea(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertKeyPerformanceAreaGqlInput,
    correlationId?: string,
  ): Promise<KeyPerformanceAreaType> {
    if (!ability.can('create', 'StrategicPlan')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage Key Performance Areas.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.upsertKeyPerformanceArea(tx, {
          planVersionId: input.planVersionId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          displayOrder: input.displayOrder,
          weightPct: input.weightPct ?? null,
          isDemonstrationKpa: input.isDemonstrationKpa,
          isSynthetic: input.isSynthetic,
        });
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.kpa.upsert',
          objectType: 'KeyPerformanceArea',
          objectId: row.id,
          correlationId: correlationId ?? 'governance-kpa-upsert',
          diff: { planVersionId: row.planVersionId, code: row.code, version: row.version },
        });
        return row;
      });
      recordGovernanceOperation({ operation: 'upsert_kpa', outcome: 'ok', durationMs: Date.now() - start });
      return mapKpa(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'upsert_kpa',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async upsertStrategicObjective(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertStrategicObjectiveGqlInput,
    correlationId?: string,
  ): Promise<StrategicObjectiveType> {
    if (!ability.can('create', 'StrategicObjective')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage strategic objectives.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.upsertStrategicObjective(tx, {
          planVersionId: input.planVersionId,
          keyPerformanceAreaId: input.keyPerformanceAreaId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          expectedOutcome: input.expectedOutcome ?? null,
          ownerOrgUnitId: input.ownerOrgUnitId ?? null,
          ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
          responsibleDepartment: input.responsibleDepartment,
          responsibleOfficialRef: input.responsibleOfficialRef ?? null,
          indicativeBudgetZar: input.indicativeBudgetZar ?? null,
          priorityOrder: input.priorityOrder,
          isSynthetic: input.isSynthetic,
        });
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_objective.upsert',
          objectType: 'StrategicObjective',
          objectId: row.id,
          correlationId: correlationId ?? 'governance-objective-upsert',
          diff: {
            planVersionId: row.planVersionId,
            code: row.code,
            responsibleDepartment: row.responsibleDepartment,
            version: row.version,
          },
        });
        return row;
      });
      recordGovernanceOperation({
        operation: 'upsert_objective',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapObjective(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'upsert_objective',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async upsertStrategicProgramme(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertStrategicProgrammeGqlInput,
    correlationId?: string,
  ): Promise<StrategicProgrammeType> {
    if (!ability.can('create', 'StrategicProgramme')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage strategic programmes.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.upsertStrategicProgramme(tx, {
          planVersionId: input.planVersionId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          ownerOrgUnitId: input.ownerOrgUnitId ?? null,
          ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
          responsibleDepartment: input.responsibleDepartment,
          responsibleOfficialRef: input.responsibleOfficialRef ?? null,
          budgetReference: input.budgetReference ?? null,
          indicativeAllocationZar: input.indicativeAllocationZar ?? null,
          startDate: input.startDate ?? null,
          endDate: input.endDate ?? null,
          status: input.status,
          isSynthetic: input.isSynthetic,
        });
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_programme.upsert',
          objectType: 'StrategicProgramme',
          objectId: row.id,
          correlationId: correlationId ?? 'governance-programme-upsert',
          diff: {
            planVersionId: row.planVersionId,
            code: row.code,
            status: row.status,
            version: row.version,
          },
        });
        return row;
      });
      recordGovernanceOperation({
        operation: 'upsert_programme',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapProgramme(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'upsert_programme',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async upsertStrategicInitiative(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpsertStrategicInitiativeGqlInput,
    correlationId?: string,
  ): Promise<StrategicInitiativeType> {
    if (!ability.can('create', 'StrategicProgramme')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to manage strategic initiatives.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.upsertStrategicInitiative(tx, {
          strategicProgrammeId: input.strategicProgrammeId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          ownerOrgUnitId: input.ownerOrgUnitId ?? null,
          ownerOrgUnitCode: input.ownerOrgUnitCode ?? null,
          geoAreaId: input.geoAreaId ?? null,
          wardCode: input.wardCode ?? null,
          indicativeBudgetZar: input.indicativeBudgetZar ?? null,
          plannedStartDate: input.plannedStartDate ?? null,
          plannedEndDate: input.plannedEndDate ?? null,
          status: input.status,
          isSynthetic: input.isSynthetic,
        });
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.strategic_initiative.upsert',
          objectType: 'StrategicInitiative',
          objectId: row.id,
          correlationId: correlationId ?? 'governance-initiative-upsert',
          diff: {
            strategicProgrammeId: row.strategicProgrammeId,
            code: row.code,
            status: row.status,
            version: row.version,
          },
        });
        return row;
      });
      recordGovernanceOperation({
        operation: 'upsert_initiative',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapInitiative(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'upsert_initiative',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async linkObjectiveToProgramme(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: LinkObjectiveToProgrammeGqlInput,
    correlationId?: string,
  ): Promise<ObjectiveProgrammeLinkType> {
    if (!ability.can('update', 'StrategicObjective')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to link objectives to programmes.');
    }
    assertSyntheticAllowed(tenant, input.isSynthetic);
    const start = Date.now();
    try {
      const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.linkObjectiveToProgramme(tx, {
          strategicObjectiveId: input.strategicObjectiveId,
          strategicProgrammeId: input.strategicProgrammeId,
          contributionNotes: input.contributionNotes ?? null,
          allocationWeightPct: input.allocationWeightPct ?? null,
          isSynthetic: input.isSynthetic,
        });
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.objective_programme.link',
          objectType: 'ObjectiveProgrammeLink',
          objectId: row.id,
          correlationId: correlationId ?? 'governance-link-obj-prg',
          diff: {
            strategicObjectiveId: row.strategicObjectiveId,
            strategicProgrammeId: row.strategicProgrammeId,
            allocationWeightPct: row.allocationWeightPct ? row.allocationWeightPct.toString() : null,
          },
        });
        return row;
      });
      recordGovernanceOperation({
        operation: 'link_objective_programme',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return mapLink(saved);
    } catch (err) {
      recordGovernanceOperation({
        operation: 'link_objective_programme',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }

  async importSyntheticBaseline(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticGovernanceBaselineGqlInput,
    correlationId?: string,
  ): Promise<GovernanceSyntheticImportResultType> {
    if (!ability.can('manage', 'StrategicPlan')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to import synthetic governance baselines.',
      );
    }
    assertSyntheticAllowed(tenant, true);

    const metro = input.metroCode as GovernanceMetroCode;
    if (!(GOVERNANCE_METRO_CODES as readonly string[]).includes(metro)) {
      throw m360Error(M360ErrorCode.BadUserInput, `Unsupported metroCode '${input.metroCode}'.`);
    }

    const start = Date.now();
    try {
      const dataset = generateSyntheticGovernanceDataset(metro);
      const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
        const res = await this.repo.importSyntheticGovernanceBaseline(tx, dataset, principal.subject);
        const corr = correlationId ?? 'governance-synthetic-import';
        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'governance.synthetic_baseline.import',
          objectType: 'StrategicPlan',
          objectId: tenant.tenantId,
          correlationId: corr,
          diff: {
            metroCode: res.metroCode,
            plansImported: res.plansImported,
            versionsImported: res.versionsImported,
            kpasImported: res.kpasImported,
            objectivesImported: res.objectivesImported,
            programmesImported: res.programmesImported,
            initiativesImported: res.initiativesImported,
            linksImported: res.linksImported,
          },
        });
        await this.outbox.publish(tx, {
          topic: 'governance.synthetic_baseline.imported',
          correlationId: corr,
          payload: {
            schemaVersion: 1,
            metroCode: res.metroCode,
            plansImported: res.plansImported,
          },
        });
        return res;
      });
      recordGovernanceOperation({
        operation: 'import_synthetic',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return { ...summary, isSynthetic: true };
    } catch (err) {
      recordGovernanceOperation({
        operation: 'import_synthetic',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      translateGovernanceDomainError(err);
    }
  }
}
