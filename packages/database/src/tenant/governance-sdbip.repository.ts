import {
  approvePerformancePlanVersionInputSchema,
  canTransitionPlanVersionStatus,
  computeIndicatorVersionSha256,
  computePerformancePlanVersionSha256,
  configureIndicatorBaselineInputSchema,
  configureIndicatorTargetInputSchema,
  createIndicatorDefinitionInputSchema,
  createIndicatorVersionInputSchema,
  createPerformancePlanInputSchema,
  createPerformancePlanVersionInputSchema,
  isPlanVersionEditable,
  parseIsoDateUtc,
  sumIndicativeZar,
  upsertScorecardInputSchema,
  type ApprovePerformancePlanVersionInput,
  type ConfigureIndicatorBaselineInput,
  type ConfigureIndicatorTargetInput,
  type CreateIndicatorDefinitionInput,
  type CreateIndicatorVersionInput,
  type CreatePerformancePlanInput,
  type CreatePerformancePlanVersionInput,
  type IndicatorDataSourceSpec,
  type IndicatorEvidenceRequirement,
  type ScorecardIndicatorEntry,
  type SyntheticSdbipDataset,
  type UpsertScorecardInput,
} from '@m360/governance-engine';

import {
  IndicatorMeasurementType,
  IndicatorTargetDirection,
  IndicatorVersionStatus,
  PerformancePlanScope,
  Prisma,
  ScorecardType,
  StrategicPlanVersionStatus,
  TargetPeriodType,
} from '../generated/tenant-prisma/client.js';
import {
  GovernanceCodeConflictError,
  GovernanceEntityNotFoundError,
  GovernanceInvalidTransitionError,
  GovernanceOverlapConflictError,
  GovernanceVersionImmutableError,
} from './governance-strategy.repository.js';
import type { TenantTx } from './tenant-context.js';

const PERF_PLAN_VERSION_INCLUDE = {
  document: { select: { id: true, filename: true, sha256: true } },
  _count: {
    select: {
      targets: true,
      scorecards: true,
    },
  },
} satisfies Prisma.PerformancePlanVersionInclude;

const PERF_PLAN_INCLUDE = {
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  strategicPlanVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      strategicPlan: { select: { id: true, code: true, name: true } },
    },
  },
  versions: {
    include: PERF_PLAN_VERSION_INCLUDE,
    orderBy: [{ versionNumber: 'desc' as const }],
  },
} satisfies Prisma.PerformancePlanInclude;

const INDICATOR_INCLUDE = {
  strategicObjective: { select: { id: true, code: true, name: true } },
  keyPerformanceArea: { select: { id: true, code: true, name: true } },
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  versions: {
    orderBy: [{ versionNumber: 'desc' as const }],
  },
  baselines: {
    orderBy: [{ financialYearEnd: 'desc' as const }],
  },
} satisfies Prisma.IndicatorDefinitionInclude;

const BASELINE_INCLUDE = {
  indicatorDefinition: {
    select: {
      id: true,
      code: true,
      name: true,
      unitOfMeasure: true,
      measurementType: true,
      targetDirection: true,
    },
  },
} satisfies Prisma.IndicatorBaselineInclude;

const TARGET_INCLUDE = {
  performancePlanVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      performancePlan: { select: { id: true, code: true, name: true, financialYearEnd: true } },
    },
  },
  indicatorVersion: {
    select: {
      id: true,
      versionNumber: true,
      status: true,
      indicatorDefinition: {
        select: {
          id: true,
          code: true,
          name: true,
          measurementType: true,
          targetDirection: true,
          unitOfMeasure: true,
          responsibleDepartment: true,
        },
      },
    },
  },
} satisfies Prisma.IndicatorTargetInclude;

const SCORECARD_INCLUDE = {
  performancePlanVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      performancePlan: { select: { id: true, code: true, name: true, financialYearEnd: true } },
    },
  },
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  geoArea: { select: { id: true, code: true, name: true } },
  strategicProgramme: { select: { id: true, code: true, name: true } },
} satisfies Prisma.ScorecardInclude;

export type PerformancePlanVersionWithRelations = Prisma.PerformancePlanVersionGetPayload<{
  include: typeof PERF_PLAN_VERSION_INCLUDE;
}>;
export type PerformancePlanWithRelations = Prisma.PerformancePlanGetPayload<{
  include: typeof PERF_PLAN_INCLUDE;
}>;
export type IndicatorDefinitionWithRelations = Prisma.IndicatorDefinitionGetPayload<{
  include: typeof INDICATOR_INCLUDE;
}>;
export type IndicatorVersionRecord = Prisma.IndicatorVersionGetPayload<object>;
export type IndicatorBaselineWithIndicator = Prisma.IndicatorBaselineGetPayload<{
  include: typeof BASELINE_INCLUDE;
}>;
export type IndicatorTargetWithRelations = Prisma.IndicatorTargetGetPayload<{
  include: typeof TARGET_INCLUDE;
}>;
export type ScorecardWithRelations = Prisma.ScorecardGetPayload<{
  include: typeof SCORECARD_INCLUDE;
}>;

export interface GovernanceSdbipOverview {
  totalPerformancePlans: number;
  approvedPlanVersions: number;
  draftPlanVersions: number;
  inReviewPlanVersions: number;
  supersededPlanVersions: number;
  totalIndicators: number;
  activeIndicators: number;
  totalIndicatorVersions: number;
  totalBaselines: number;
  totalTargets: number;
  totalScorecards: number;
  totalAllocatedTargetBudgetZar: string;
  hasSyntheticData: boolean;
  isDemonstrationBaseline: boolean;
}

export interface ListPerformancePlansOptions {
  financialYearEnd?: number | null;
  planScope?: PerformancePlanScope | null;
  ownerOrgUnitId?: string | null;
  allowedOrgUnitIds?: readonly string[] | null;
  search?: string | null;
  first?: number;
  afterId?: string | null;
}

export interface ListIndicatorsOptions {
  strategicObjectiveId?: string | null;
  keyPerformanceAreaId?: string | null;
  measurementType?: IndicatorMeasurementType | null;
  targetDirection?: IndicatorTargetDirection | null;
  ownerOrgUnitId?: string | null;
  allowedOrgUnitIds?: readonly string[] | null;
  activeOnly?: boolean | null;
  search?: string | null;
  first?: number;
  afterId?: string | null;
}

export interface ListBaselinesOptions {
  indicatorDefinitionId?: string | null;
  financialYearEnd?: number | null;
  search?: string | null;
}

export interface ListTargetsOptions {
  performancePlanVersionId?: string | null;
  indicatorDefinitionId?: string | null;
  indicatorVersionId?: string | null;
  periodType?: TargetPeriodType | null;
  periodCode?: string | null;
  search?: string | null;
}

export interface ListScorecardsOptions {
  performancePlanVersionId?: string | null;
  scorecardType?: ScorecardType | null;
  ownerOrgUnitId?: string | null;
  allowedOrgUnitIds?: readonly string[] | null;
  search?: string | null;
}

export interface GovernanceSdbipSyntheticImportSummary {
  metroCode: string;
  financialYearEnd: number;
  plansImported: number;
  versionsImported: number;
  indicatorsImported: number;
  indicatorVersionsImported: number;
  baselinesImported: number;
  targetsImported: number;
  scorecardsImported: number;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isPerfPlanOverlapError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.message.includes('perf_plan_ver_active_no_overlap') || err.message.includes('23P01');
}

function isIndicatorVersionOverlapError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.message.includes('ind_ver_active_no_overlap') || err.message.includes('23P01');
}

function toJsonDataSources(items: readonly IndicatorDataSourceSpec[]): Prisma.InputJsonValue {
  return items.map((item) => ({
    sourceName: item.sourceName,
    sourceType: item.sourceType,
    ...(item.datasetOrTable ? { datasetOrTable: item.datasetOrTable } : {}),
  }));
}

function toJsonEvidenceReqs(items: readonly IndicatorEvidenceRequirement[]): Prisma.InputJsonValue {
  return items.map((item) => ({
    code: item.code,
    label: item.label,
    mandatory: item.mandatory,
  }));
}

function toJsonScorecardEntries(items: readonly ScorecardIndicatorEntry[]): Prisma.InputJsonValue {
  return items.map((item) => ({
    indicatorDefinitionId: item.indicatorDefinitionId,
    groupName: item.groupName,
    weightPct: item.weightPct ?? null,
    displayOrder: item.displayOrder,
  }));
}

/**
 * Tenant-scoped persistence repository for Phase 5 Sprint 2 — M360 Governance SDBIP Management,
 * Versioned Performance Indicators, Baselines, Targets & Organisational Scorecards.
 * Accepts `TenantTx` ONLY (never raw `TenantClient`, AGENTS.md C2). All 7 tables enforce forced RLS.
 */
export class GovernanceSdbipRepository {
  private async resolveOrgUnitId(
    tx: TenantTx,
    orgUnitId?: string | null,
    orgUnitCode?: string | null,
  ): Promise<string | null> {
    if (orgUnitId) {
      const found = await tx.db.orgUnit.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: orgUnitId } },
        select: { id: true },
      });
      if (!found) {
        throw new GovernanceEntityNotFoundError(
          `Organisational unit ${orgUnitId} was not found in this tenant.`,
        );
      }
      return found.id;
    }
    if (orgUnitCode && orgUnitCode.trim().length > 0) {
      const found = await tx.db.orgUnit.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: orgUnitCode.trim() } },
        select: { id: true },
      });
      return found ? found.id : null;
    }
    return null;
  }

  private async verifyDocumentExists(tx: TenantTx, documentId?: string | null): Promise<string | null> {
    if (!documentId) return null;
    const found = await tx.db.document.findFirst({
      where: { municipalityId: tx.tenantId, id: documentId, deletedAt: null },
      select: { id: true },
    });
    if (!found) {
      throw new GovernanceEntityNotFoundError(
        `Document attachment ${documentId} was not found in this tenant.`,
      );
    }
    return found.id;
  }

  private async requireEditablePerformancePlanVersion(
    tx: TenantTx,
    planVersionId: string,
  ): Promise<{ id: string; status: StrategicPlanVersionStatus; performancePlanId: string }> {
    const version = await tx.db.performancePlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: planVersionId } },
      select: { id: true, status: true, performancePlanId: true },
    });
    if (!version) {
      throw new GovernanceEntityNotFoundError(`Performance plan version ${planVersionId} was not found.`);
    }
    if (!isPlanVersionEditable(version.status)) {
      throw new GovernanceVersionImmutableError(
        `Performance plan version ${planVersionId} is '${version.status}' and is immutable. Create a new draft adjusted SDBIP version instead.`,
      );
    }
    return version;
  }

  async getSdbipOverview(
    tx: TenantTx,
    allowedOrgUnitIds?: readonly string[] | null,
  ): Promise<GovernanceSdbipOverview> {
    const orgScopeFilter =
      allowedOrgUnitIds && allowedOrgUnitIds.length > 0
        ? { OR: [{ ownerOrgUnitId: null }, { ownerOrgUnitId: { in: [...allowedOrgUnitIds] } }] }
        : {};

    const [
      totalPerformancePlans,
      versionCounts,
      totalIndicators,
      activeIndicators,
      totalIndicatorVersions,
      totalBaselines,
      targets,
      totalScorecards,
      syntheticPlans,
      syntheticIndicators,
      demoPlanCount,
    ] = await Promise.all([
      tx.db.performancePlan.count({ where: { municipalityId: tx.tenantId, ...orgScopeFilter } }),
      tx.db.performancePlanVersion.groupBy({
        by: ['status'],
        where: { municipalityId: tx.tenantId },
        _count: { _all: true },
      }),
      tx.db.indicatorDefinition.count({ where: { municipalityId: tx.tenantId, ...orgScopeFilter } }),
      tx.db.indicatorDefinition.count({
        where: { municipalityId: tx.tenantId, isActive: true, ...orgScopeFilter },
      }),
      tx.db.indicatorVersion.count({ where: { municipalityId: tx.tenantId } }),
      tx.db.indicatorBaseline.count({ where: { municipalityId: tx.tenantId } }),
      tx.db.indicatorTarget.findMany({
        where: { municipalityId: tx.tenantId },
        select: { allocatedBudgetZar: true },
      }),
      tx.db.scorecard.count({ where: { municipalityId: tx.tenantId, ...orgScopeFilter } }),
      tx.db.performancePlan.count({ where: { municipalityId: tx.tenantId, isSynthetic: true } }),
      tx.db.indicatorDefinition.count({ where: { municipalityId: tx.tenantId, isSynthetic: true } }),
      tx.db.performancePlanVersion.count({
        where: { municipalityId: tx.tenantId, isDemonstrationPlan: true },
      }),
    ]);

    const byStatus = new Map<StrategicPlanVersionStatus, number>();
    for (const row of versionCounts) {
      byStatus.set(row.status, row._count._all);
    }

    const totalAllocatedTargetBudgetZar = sumIndicativeZar(
      targets.map((t) => (t.allocatedBudgetZar ? t.allocatedBudgetZar.toString() : null)),
    );

    return {
      totalPerformancePlans,
      approvedPlanVersions:
        (byStatus.get(StrategicPlanVersionStatus.approved) ?? 0) +
        (byStatus.get(StrategicPlanVersionStatus.amended) ?? 0),
      draftPlanVersions: byStatus.get(StrategicPlanVersionStatus.draft) ?? 0,
      inReviewPlanVersions: byStatus.get(StrategicPlanVersionStatus.in_review) ?? 0,
      supersededPlanVersions: byStatus.get(StrategicPlanVersionStatus.superseded) ?? 0,
      totalIndicators,
      activeIndicators,
      totalIndicatorVersions,
      totalBaselines,
      totalTargets: targets.length,
      totalScorecards,
      totalAllocatedTargetBudgetZar,
      hasSyntheticData: syntheticPlans > 0 || syntheticIndicators > 0,
      isDemonstrationBaseline: demoPlanCount > 0,
    };
  }

  async listPerformancePlans(
    tx: TenantTx,
    options: ListPerformancePlansOptions = {},
  ): Promise<{ items: PerformancePlanWithRelations[]; hasNextPage: boolean }> {
    const first = Math.min(Math.max(options.first ?? 25, 1), 100);
    const andClauses: Prisma.PerformancePlanWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.financialYearEnd) {
      andClauses.push({ financialYearEnd: options.financialYearEnd });
    }
    if (options.planScope) {
      andClauses.push({ planScope: options.planScope });
    }
    if (options.ownerOrgUnitId) {
      andClauses.push({ ownerOrgUnitId: options.ownerOrgUnitId });
    }
    if (options.allowedOrgUnitIds && options.allowedOrgUnitIds.length > 0) {
      andClauses.push({
        OR: [{ ownerOrgUnitId: null }, { ownerOrgUnitId: { in: [...options.allowedOrgUnitIds] } }],
      });
    }
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { code: { contains: q, mode: 'insensitive' } },
          { name: { contains: q, mode: 'insensitive' } },
          { responsibleDepartment: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const rows = await tx.db.performancePlan.findMany({
      where: { AND: andClauses },
      include: PERF_PLAN_INCLUDE,
      orderBy: [{ financialYearEnd: 'desc' }, { code: 'asc' }, { id: 'asc' }],
      take: first + 1,
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > first;
    return {
      items: hasNextPage ? rows.slice(0, first) : rows,
      hasNextPage,
    };
  }

  async findPerformancePlanById(tx: TenantTx, id: string): Promise<PerformancePlanWithRelations | null> {
    return tx.db.performancePlan.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: PERF_PLAN_INCLUDE,
    });
  }

  async findPerformancePlanVersionById(
    tx: TenantTx,
    id: string,
  ): Promise<
    | (PerformancePlanVersionWithRelations & {
        performancePlan: {
          id: string;
          code: string;
          name: string;
          planScope: PerformancePlanScope;
          financialYearEnd: number;
        };
      })
    | null
  > {
    return tx.db.performancePlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        ...PERF_PLAN_VERSION_INCLUDE,
        performancePlan: {
          select: { id: true, code: true, name: true, planScope: true, financialYearEnd: true },
        },
      },
    });
  }

  async createPerformancePlan(
    tx: TenantTx,
    rawInput: CreatePerformancePlanInput,
    actorSubject: string,
  ): Promise<PerformancePlanWithRelations> {
    const input = createPerformancePlanInputSchema.parse(rawInput);

    const existing = await tx.db.performancePlan.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
      select: { id: true },
    });
    if (existing) {
      throw new GovernanceCodeConflictError(
        `Performance plan code '${input.code}' already exists in this municipality.`,
      );
    }

    let strategicPlanVersionId: string | null = null;
    if (input.strategicPlanVersionId) {
      const spv = await tx.db.strategicPlanVersion.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicPlanVersionId } },
        select: { id: true },
      });
      if (!spv) {
        throw new GovernanceEntityNotFoundError(
          `Strategic plan version ${input.strategicPlanVersionId} was not found in this tenant.`,
        );
      }
      strategicPlanVersionId = spv.id;
    }

    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);
    const documentId = await this.verifyDocumentExists(tx, input.documentId);

    const snapshotSha256 = computePerformancePlanVersionSha256({
      planCode: input.code,
      planScope: input.planScope,
      financialYearEnd: input.financialYearEnd,
      versionNumber: 1,
      title: input.initialVersionTitle,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      mayorApprovalRef: input.mayorApprovalRef ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      isDemonstrationPlan: input.isDemonstrationPlan,
    });

    return tx.db.performancePlan.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        planScope: input.planScope,
        financialYearEnd: input.financialYearEnd,
        strategicPlanVersionId,
        ownerOrgUnitId,
        responsibleDepartment: input.responsibleDepartment,
        description: input.description ?? null,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
        versions: {
          create: {
            versionNumber: 1,
            title: input.initialVersionTitle,
            status: StrategicPlanVersionStatus.draft,
            effectiveFrom: parseIsoDateUtc(input.effectiveFrom),
            effectiveTo: input.effectiveTo ? parseIsoDateUtc(input.effectiveTo) : null,
            mayorApprovalRef: input.mayorApprovalRef ?? null,
            councilResolutionRef: input.councilResolutionRef ?? null,
            documentId,
            snapshotSha256,
            isDemonstrationPlan: input.isDemonstrationPlan,
            isSynthetic: input.isSynthetic,
            createdBy: actorSubject,
          },
        },
      },
      include: PERF_PLAN_INCLUDE,
    });
  }

  async createPerformancePlanVersion(
    tx: TenantTx,
    rawInput: CreatePerformancePlanVersionInput,
    actorSubject: string,
  ): Promise<PerformancePlanVersionWithRelations> {
    const input = createPerformancePlanVersionInputSchema.parse(rawInput);
    const plan = await tx.db.performancePlan.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.performancePlanId } },
      select: { id: true, code: true, planScope: true, financialYearEnd: true },
    });
    if (!plan) {
      throw new GovernanceEntityNotFoundError(`Performance plan ${input.performancePlanId} was not found.`);
    }

    const documentId = await this.verifyDocumentExists(tx, input.documentId);
    const latest = await tx.db.performancePlanVersion.findFirst({
      where: { municipalityId: tx.tenantId, performancePlanId: plan.id },
      orderBy: [{ versionNumber: 'desc' }],
      select: { versionNumber: true },
    });
    const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

    const snapshotSha256 = computePerformancePlanVersionSha256({
      planCode: plan.code,
      planScope: plan.planScope,
      financialYearEnd: plan.financialYearEnd,
      versionNumber: nextVersionNumber,
      title: input.title,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      mayorApprovalRef: input.mayorApprovalRef ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      isDemonstrationPlan: input.isDemonstrationPlan,
    });

    const created = await tx.db.performancePlanVersion.create({
      data: {
        municipalityId: tx.tenantId,
        performancePlanId: plan.id,
        versionNumber: nextVersionNumber,
        title: input.title,
        status: StrategicPlanVersionStatus.draft,
        effectiveFrom: parseIsoDateUtc(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? parseIsoDateUtc(input.effectiveTo) : null,
        mayorApprovalRef: input.mayorApprovalRef ?? null,
        councilResolutionRef: input.councilResolutionRef ?? null,
        amendmentReason: input.amendmentReason ?? null,
        documentId,
        snapshotSha256,
        isDemonstrationPlan: input.isDemonstrationPlan,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
      },
      include: PERF_PLAN_VERSION_INCLUDE,
    });

    if (input.cloneFromVersionId) {
      const sourceVersion = await tx.db.performancePlanVersion.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.cloneFromVersionId } },
        include: { targets: true },
      });
      if (!sourceVersion || sourceVersion.performancePlanId !== plan.id) {
        throw new GovernanceEntityNotFoundError(
          `Source performance plan version ${input.cloneFromVersionId} does not belong to plan ${plan.id}.`,
        );
      }

      for (const tgt of sourceVersion.targets) {
        await tx.db.indicatorTarget.create({
          data: {
            municipalityId: tx.tenantId,
            performancePlanVersionId: created.id,
            indicatorVersionId: tgt.indicatorVersionId,
            periodType: tgt.periodType,
            periodCode: tgt.periodCode,
            periodStart: tgt.periodStart,
            periodEnd: tgt.periodEnd,
            targetValue: tgt.targetValue,
            thresholdMin: tgt.thresholdMin,
            thresholdMax: tgt.thresholdMax,
            targetText: tgt.targetText,
            budgetReference: tgt.budgetReference,
            allocatedBudgetZar: tgt.allocatedBudgetZar,
            isDemonstrationTarget: tgt.isDemonstrationTarget,
            isSynthetic: input.isSynthetic || tgt.isSynthetic,
            createdBy: actorSubject,
          },
        });
      }

      return tx.db.performancePlanVersion.findUniqueOrThrow({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: created.id } },
        include: PERF_PLAN_VERSION_INCLUDE,
      });
    }

    return created;
  }

  async submitPerformancePlanVersion(
    tx: TenantTx,
    planVersionId: string,
    actorSubject: string,
  ): Promise<PerformancePlanVersionWithRelations> {
    const version = await tx.db.performancePlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: planVersionId } },
      select: { id: true, status: true },
    });
    if (!version) {
      throw new GovernanceEntityNotFoundError(`Performance plan version ${planVersionId} was not found.`);
    }
    if (!canTransitionPlanVersionStatus(version.status, 'in_review')) {
      throw new GovernanceInvalidTransitionError(
        `Cannot submit performance plan version from status '${version.status}'. Only 'draft' versions can be submitted.`,
      );
    }

    return tx.db.performancePlanVersion.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: planVersionId } },
      data: {
        status: StrategicPlanVersionStatus.in_review,
        submittedBy: actorSubject,
        submittedAt: new Date(),
        rowVersion: { increment: 1 },
      },
      include: PERF_PLAN_VERSION_INCLUDE,
    });
  }

  async approvePerformancePlanVersion(
    tx: TenantTx,
    rawInput: ApprovePerformancePlanVersionInput,
    approverSubject: string,
  ): Promise<PerformancePlanVersionWithRelations> {
    const input = approvePerformancePlanVersionInputSchema.parse(rawInput);
    const version = await tx.db.performancePlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.planVersionId } },
      include: {
        performancePlan: {
          select: { id: true, code: true, planScope: true, financialYearEnd: true },
        },
      },
    });
    if (!version) {
      throw new GovernanceEntityNotFoundError(
        `Performance plan version ${input.planVersionId} was not found.`,
      );
    }

    const targetStatus: StrategicPlanVersionStatus = input.markAsAmended
      ? StrategicPlanVersionStatus.amended
      : StrategicPlanVersionStatus.approved;

    if (!canTransitionPlanVersionStatus(version.status, targetStatus)) {
      throw new GovernanceInvalidTransitionError(
        `Cannot approve performance plan version from status '${version.status}'. Version must be in 'in_review' status first.`,
      );
    }

    if (input.supersedePriorApproved) {
      await tx.db.performancePlanVersion.updateMany({
        where: {
          municipalityId: tx.tenantId,
          performancePlanId: version.performancePlanId,
          id: { not: version.id },
          status: { in: [StrategicPlanVersionStatus.approved, StrategicPlanVersionStatus.amended] },
        },
        data: {
          status: StrategicPlanVersionStatus.superseded,
          rowVersion: { increment: 1 },
        },
      });
    }

    const updatedHash = computePerformancePlanVersionSha256({
      planCode: version.performancePlan.code,
      planScope: version.performancePlan.planScope,
      financialYearEnd: version.performancePlan.financialYearEnd,
      versionNumber: version.versionNumber,
      title: version.title,
      effectiveFrom: isoDate(version.effectiveFrom),
      effectiveTo: version.effectiveTo ? isoDate(version.effectiveTo) : null,
      mayorApprovalRef: input.mayorApprovalRef,
      councilResolutionRef: input.councilResolutionRef ?? version.councilResolutionRef,
      isDemonstrationPlan: version.isDemonstrationPlan,
    });

    try {
      return await tx.db.performancePlanVersion.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: version.id } },
        data: {
          status: targetStatus,
          mayorApprovalRef: input.mayorApprovalRef,
          councilResolutionRef: input.councilResolutionRef ?? version.councilResolutionRef,
          approvalNotes: input.approvalNotes ?? null,
          approvedBy: approverSubject,
          approvedAt: new Date(),
          snapshotSha256: updatedHash,
          rowVersion: { increment: 1 },
        },
        include: PERF_PLAN_VERSION_INCLUDE,
      });
    } catch (err) {
      if (isPerfPlanOverlapError(err)) {
        throw new GovernanceOverlapConflictError(
          `Active SDBIP effective period [${isoDate(version.effectiveFrom)}, ${version.effectiveTo ? isoDate(version.effectiveTo) : 'open'}) overlaps another approved version of plan '${version.performancePlan.code}'. Enable supersedePriorApproved or adjust effective dates.`,
        );
      }
      throw err;
    }
  }

  async listIndicators(
    tx: TenantTx,
    options: ListIndicatorsOptions = {},
  ): Promise<{ items: IndicatorDefinitionWithRelations[]; hasNextPage: boolean }> {
    const first = Math.min(Math.max(options.first ?? 25, 1), 100);
    const andClauses: Prisma.IndicatorDefinitionWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.strategicObjectiveId) {
      andClauses.push({ strategicObjectiveId: options.strategicObjectiveId });
    }
    if (options.keyPerformanceAreaId) {
      andClauses.push({ keyPerformanceAreaId: options.keyPerformanceAreaId });
    }
    if (options.measurementType) {
      andClauses.push({ measurementType: options.measurementType });
    }
    if (options.targetDirection) {
      andClauses.push({ targetDirection: options.targetDirection });
    }
    if (options.ownerOrgUnitId) {
      andClauses.push({ ownerOrgUnitId: options.ownerOrgUnitId });
    }
    if (options.activeOnly) {
      andClauses.push({ isActive: true });
    }
    if (options.allowedOrgUnitIds && options.allowedOrgUnitIds.length > 0) {
      andClauses.push({
        OR: [{ ownerOrgUnitId: null }, { ownerOrgUnitId: { in: [...options.allowedOrgUnitIds] } }],
      });
    }
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { code: { contains: q, mode: 'insensitive' } },
          { name: { contains: q, mode: 'insensitive' } },
          { responsibleDepartment: { contains: q, mode: 'insensitive' } },
          { referenceFrameworkTag: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const rows = await tx.db.indicatorDefinition.findMany({
      where: { AND: andClauses },
      include: INDICATOR_INCLUDE,
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      take: first + 1,
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > first;
    return {
      items: hasNextPage ? rows.slice(0, first) : rows,
      hasNextPage,
    };
  }

  async findIndicatorById(tx: TenantTx, id: string): Promise<IndicatorDefinitionWithRelations | null> {
    return tx.db.indicatorDefinition.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: INDICATOR_INCLUDE,
    });
  }

  async createIndicatorDefinition(
    tx: TenantTx,
    rawInput: CreateIndicatorDefinitionInput,
    actorSubject: string,
  ): Promise<IndicatorDefinitionWithRelations> {
    const input = createIndicatorDefinitionInputSchema.parse(rawInput);

    const existing = await tx.db.indicatorDefinition.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
      select: { id: true },
    });
    if (existing) {
      throw new GovernanceCodeConflictError(
        `Indicator code '${input.code}' already exists in this municipality.`,
      );
    }

    if (input.strategicObjectiveId) {
      const obj = await tx.db.strategicObjective.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicObjectiveId } },
        select: { id: true },
      });
      if (!obj) {
        throw new GovernanceEntityNotFoundError(
          `Strategic objective ${input.strategicObjectiveId} was not found in this tenant.`,
        );
      }
    }

    if (input.keyPerformanceAreaId) {
      const kpa = await tx.db.keyPerformanceArea.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.keyPerformanceAreaId } },
        select: { id: true },
      });
      if (!kpa) {
        throw new GovernanceEntityNotFoundError(
          `Key Performance Area ${input.keyPerformanceAreaId} was not found in this tenant.`,
        );
      }
    }

    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);

    const versionSha256 = computeIndicatorVersionSha256({
      indicatorCode: input.code,
      versionNumber: 1,
      measurementType: input.measurementType,
      targetDirection: input.targetDirection,
      calculationMethodology: input.calculationMethodology,
      numeratorDefinition: input.numeratorDefinition ?? null,
      denominatorDefinition: input.denominatorDefinition ?? null,
      applicablePopulation: input.applicablePopulation ?? null,
      approvedExclusions: input.approvedExclusions ?? null,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
    });

    return tx.db.indicatorDefinition.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        strategicObjectiveId: input.strategicObjectiveId ?? null,
        keyPerformanceAreaId: input.keyPerformanceAreaId ?? null,
        ownerOrgUnitId,
        responsibleDepartment: input.responsibleDepartment,
        responsibleOfficialRef: input.responsibleOfficialRef ?? null,
        reviewerOfficialRef: input.reviewerOfficialRef ?? null,
        measurementType: input.measurementType,
        targetDirection: input.targetDirection,
        reportingFrequency: input.reportingFrequency,
        aggregationMethod: input.aggregationMethod,
        unitOfMeasure: input.unitOfMeasure,
        referenceFrameworkTag: input.referenceFrameworkTag ?? null,
        isDemonstrationIndicator: input.isDemonstrationIndicator,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
        versions: {
          create: {
            versionNumber: 1,
            status: input.autoApproveInitialVersion
              ? IndicatorVersionStatus.approved
              : IndicatorVersionStatus.draft,
            calculationMethodology: input.calculationMethodology,
            numeratorDefinition: input.numeratorDefinition ?? null,
            denominatorDefinition: input.denominatorDefinition ?? null,
            applicablePopulation: input.applicablePopulation ?? null,
            approvedExclusions: input.approvedExclusions ?? null,
            dataSources: toJsonDataSources(input.dataSources),
            evidenceRequirements: toJsonEvidenceReqs(input.evidenceRequirements),
            effectiveFrom: parseIsoDateUtc(input.effectiveFrom),
            effectiveTo: input.effectiveTo ? parseIsoDateUtc(input.effectiveTo) : null,
            versionSha256,
            isSynthetic: input.isSynthetic,
            createdBy: actorSubject,
          },
        },
      },
      include: INDICATOR_INCLUDE,
    });
  }

  async createIndicatorVersion(
    tx: TenantTx,
    rawInput: CreateIndicatorVersionInput,
    actorSubject: string,
  ): Promise<IndicatorVersionRecord> {
    const input = createIndicatorVersionInputSchema.parse(rawInput);
    const indicator = await tx.db.indicatorDefinition.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.indicatorDefinitionId } },
      select: { id: true, code: true, measurementType: true, targetDirection: true },
    });
    if (!indicator) {
      throw new GovernanceEntityNotFoundError(
        `Indicator definition ${input.indicatorDefinitionId} was not found.`,
      );
    }

    const latest = await tx.db.indicatorVersion.findFirst({
      where: { municipalityId: tx.tenantId, indicatorDefinitionId: indicator.id },
      orderBy: [{ versionNumber: 'desc' }],
      select: { versionNumber: true },
    });
    const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

    if (input.status === IndicatorVersionStatus.approved && input.supersedePriorApproved) {
      await tx.db.indicatorVersion.updateMany({
        where: {
          municipalityId: tx.tenantId,
          indicatorDefinitionId: indicator.id,
          status: IndicatorVersionStatus.approved,
        },
        data: { status: IndicatorVersionStatus.superseded },
      });
    }

    const versionSha256 = computeIndicatorVersionSha256({
      indicatorCode: indicator.code,
      versionNumber: nextVersionNumber,
      measurementType: indicator.measurementType,
      targetDirection: indicator.targetDirection,
      calculationMethodology: input.calculationMethodology,
      numeratorDefinition: input.numeratorDefinition ?? null,
      denominatorDefinition: input.denominatorDefinition ?? null,
      applicablePopulation: input.applicablePopulation ?? null,
      approvedExclusions: input.approvedExclusions ?? null,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
    });

    try {
      return await tx.db.indicatorVersion.create({
        data: {
          municipalityId: tx.tenantId,
          indicatorDefinitionId: indicator.id,
          versionNumber: nextVersionNumber,
          status: input.status,
          calculationMethodology: input.calculationMethodology,
          numeratorDefinition: input.numeratorDefinition ?? null,
          denominatorDefinition: input.denominatorDefinition ?? null,
          applicablePopulation: input.applicablePopulation ?? null,
          approvedExclusions: input.approvedExclusions ?? null,
          dataSources: toJsonDataSources(input.dataSources),
          evidenceRequirements: toJsonEvidenceReqs(input.evidenceRequirements),
          effectiveFrom: parseIsoDateUtc(input.effectiveFrom),
          effectiveTo: input.effectiveTo ? parseIsoDateUtc(input.effectiveTo) : null,
          versionSha256,
          isSynthetic: input.isSynthetic,
          createdBy: actorSubject,
        },
      });
    } catch (err) {
      if (isIndicatorVersionOverlapError(err)) {
        throw new GovernanceOverlapConflictError(
          `Approved indicator methodology period [${input.effectiveFrom}, ${input.effectiveTo ?? 'open'}) overlaps another approved version of indicator '${indicator.code}'. Enable supersedePriorApproved or adjust effective dates.`,
        );
      }
      throw err;
    }
  }

  async listBaselines(
    tx: TenantTx,
    options: ListBaselinesOptions = {},
  ): Promise<IndicatorBaselineWithIndicator[]> {
    const andClauses: Prisma.IndicatorBaselineWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.indicatorDefinitionId) {
      andClauses.push({ indicatorDefinitionId: options.indicatorDefinitionId });
    }
    if (options.financialYearEnd) {
      andClauses.push({ financialYearEnd: options.financialYearEnd });
    }
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { sourceReference: { contains: q, mode: 'insensitive' } },
          { indicatorDefinition: { code: { contains: q, mode: 'insensitive' } } },
          { indicatorDefinition: { name: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    return tx.db.indicatorBaseline.findMany({
      where: { AND: andClauses },
      include: BASELINE_INCLUDE,
      orderBy: [{ financialYearEnd: 'desc' }, { createdAt: 'desc' }],
      take: 250,
    });
  }

  async configureIndicatorBaseline(
    tx: TenantTx,
    rawInput: ConfigureIndicatorBaselineInput,
    actorSubject: string,
  ): Promise<IndicatorBaselineWithIndicator> {
    const input = configureIndicatorBaselineInputSchema.parse(rawInput);
    const indicator = await tx.db.indicatorDefinition.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.indicatorDefinitionId } },
      select: { id: true },
    });
    if (!indicator) {
      throw new GovernanceEntityNotFoundError(
        `Indicator definition ${input.indicatorDefinitionId} was not found.`,
      );
    }

    return tx.db.indicatorBaseline.upsert({
      where: {
        municipalityId_indicatorDefinitionId_financialYearEnd: {
          municipalityId: tx.tenantId,
          indicatorDefinitionId: indicator.id,
          financialYearEnd: input.financialYearEnd,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        indicatorDefinitionId: indicator.id,
        financialYearEnd: input.financialYearEnd,
        baselineValue: input.baselineValue ?? null,
        baselineText: input.baselineText ?? null,
        sourceReference: input.sourceReference,
        auditStatus: input.auditStatus,
        isVerifiedBaseline: input.isVerifiedBaseline,
        isSynthetic: input.isSynthetic,
        recordedBy: actorSubject,
      },
      update: {
        baselineValue: input.baselineValue ?? null,
        baselineText: input.baselineText ?? null,
        sourceReference: input.sourceReference,
        auditStatus: input.auditStatus,
        isVerifiedBaseline: input.isVerifiedBaseline,
        recordedBy: actorSubject,
      },
      include: BASELINE_INCLUDE,
    });
  }

  async listTargets(tx: TenantTx, options: ListTargetsOptions = {}): Promise<IndicatorTargetWithRelations[]> {
    const andClauses: Prisma.IndicatorTargetWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.performancePlanVersionId) {
      andClauses.push({ performancePlanVersionId: options.performancePlanVersionId });
    }
    if (options.indicatorVersionId) {
      andClauses.push({ indicatorVersionId: options.indicatorVersionId });
    }
    if (options.indicatorDefinitionId) {
      andClauses.push({
        indicatorVersion: { indicatorDefinitionId: options.indicatorDefinitionId },
      });
    }
    if (options.periodType) {
      andClauses.push({ periodType: options.periodType });
    }
    if (options.periodCode) {
      andClauses.push({ periodCode: options.periodCode });
    }
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { periodCode: { contains: q, mode: 'insensitive' } },
          { budgetReference: { contains: q, mode: 'insensitive' } },
          {
            indicatorVersion: {
              indicatorDefinition: { code: { contains: q, mode: 'insensitive' } },
            },
          },
          {
            indicatorVersion: {
              indicatorDefinition: { name: { contains: q, mode: 'insensitive' } },
            },
          },
        ],
      });
    }

    return tx.db.indicatorTarget.findMany({
      where: { AND: andClauses },
      include: TARGET_INCLUDE,
      orderBy: [{ periodStart: 'asc' }, { periodCode: 'asc' }],
      take: 300,
    });
  }

  async configureIndicatorTarget(
    tx: TenantTx,
    rawInput: ConfigureIndicatorTargetInput,
    actorSubject: string,
  ): Promise<IndicatorTargetWithRelations> {
    const input = configureIndicatorTargetInputSchema.parse(rawInput);
    await this.requireEditablePerformancePlanVersion(tx, input.performancePlanVersionId);

    const indVer = await tx.db.indicatorVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.indicatorVersionId } },
      select: { id: true },
    });
    if (!indVer) {
      throw new GovernanceEntityNotFoundError(
        `Indicator version ${input.indicatorVersionId} was not found in this tenant.`,
      );
    }

    return tx.db.indicatorTarget.upsert({
      where: {
        municipalityId_performancePlanVersionId_indicatorVersionId_periodCode: {
          municipalityId: tx.tenantId,
          performancePlanVersionId: input.performancePlanVersionId,
          indicatorVersionId: indVer.id,
          periodCode: input.periodCode,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        performancePlanVersionId: input.performancePlanVersionId,
        indicatorVersionId: indVer.id,
        periodType: input.periodType,
        periodCode: input.periodCode,
        periodStart: parseIsoDateUtc(input.periodStart),
        periodEnd: parseIsoDateUtc(input.periodEnd),
        targetValue: input.targetValue ?? null,
        thresholdMin: input.thresholdMin ?? null,
        thresholdMax: input.thresholdMax ?? null,
        targetText: input.targetText ?? null,
        budgetReference: input.budgetReference ?? null,
        allocatedBudgetZar: input.allocatedBudgetZar ?? null,
        isDemonstrationTarget: input.isDemonstrationTarget,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
      },
      update: {
        periodType: input.periodType,
        periodStart: parseIsoDateUtc(input.periodStart),
        periodEnd: parseIsoDateUtc(input.periodEnd),
        targetValue: input.targetValue ?? null,
        thresholdMin: input.thresholdMin ?? null,
        thresholdMax: input.thresholdMax ?? null,
        targetText: input.targetText ?? null,
        budgetReference: input.budgetReference ?? null,
        allocatedBudgetZar: input.allocatedBudgetZar ?? null,
        isDemonstrationTarget: input.isDemonstrationTarget,
        version: { increment: 1 },
      },
      include: TARGET_INCLUDE,
    });
  }

  async listScorecards(tx: TenantTx, options: ListScorecardsOptions = {}): Promise<ScorecardWithRelations[]> {
    const andClauses: Prisma.ScorecardWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.performancePlanVersionId) {
      andClauses.push({ performancePlanVersionId: options.performancePlanVersionId });
    }
    if (options.scorecardType) {
      andClauses.push({ scorecardType: options.scorecardType });
    }
    if (options.ownerOrgUnitId) {
      andClauses.push({ ownerOrgUnitId: options.ownerOrgUnitId });
    }
    if (options.allowedOrgUnitIds && options.allowedOrgUnitIds.length > 0) {
      andClauses.push({
        OR: [{ ownerOrgUnitId: null }, { ownerOrgUnitId: { in: [...options.allowedOrgUnitIds] } }],
      });
    }
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }],
      });
    }

    return tx.db.scorecard.findMany({
      where: { AND: andClauses },
      include: SCORECARD_INCLUDE,
      orderBy: [{ scorecardType: 'asc' }, { code: 'asc' }],
      take: 200,
    });
  }

  async upsertScorecard(
    tx: TenantTx,
    rawInput: UpsertScorecardInput,
    actorSubject: string,
  ): Promise<ScorecardWithRelations> {
    const input = upsertScorecardInputSchema.parse(rawInput);

    const planVersion = await tx.db.performancePlanVersion.findUnique({
      where: {
        municipalityId_id: { municipalityId: tx.tenantId, id: input.performancePlanVersionId },
      },
      select: { id: true },
    });
    if (!planVersion) {
      throw new GovernanceEntityNotFoundError(
        `Performance plan version ${input.performancePlanVersionId} was not found.`,
      );
    }

    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);

    if (input.geoAreaId) {
      const geo = await tx.db.geoArea.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.geoAreaId } },
        select: { id: true },
      });
      if (!geo) {
        throw new GovernanceEntityNotFoundError(
          `Geographic area ${input.geoAreaId} was not found in this tenant.`,
        );
      }
    }

    if (input.strategicProgrammeId) {
      const prg = await tx.db.strategicProgramme.findUnique({
        where: {
          municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicProgrammeId },
        },
        select: { id: true },
      });
      if (!prg) {
        throw new GovernanceEntityNotFoundError(
          `Strategic programme ${input.strategicProgrammeId} was not found in this tenant.`,
        );
      }
    }

    if (input.indicatorEntries.length > 0) {
      const uniqueIds = [...new Set(input.indicatorEntries.map((e) => e.indicatorDefinitionId))];
      const foundIndicators = await tx.db.indicatorDefinition.findMany({
        where: { municipalityId: tx.tenantId, id: { in: uniqueIds } },
        select: { id: true },
      });
      if (foundIndicators.length !== uniqueIds.length) {
        throw new GovernanceEntityNotFoundError(
          'One or more indicatorDefinitionId entries in the scorecard do not exist in this tenant.',
        );
      }
    }

    return tx.db.scorecard.upsert({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
      create: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        scorecardType: input.scorecardType,
        performancePlanVersionId: planVersion.id,
        ownerOrgUnitId,
        geoAreaId: input.geoAreaId ?? null,
        strategicProgrammeId: input.strategicProgrammeId ?? null,
        description: input.description ?? null,
        indicatorEntries: toJsonScorecardEntries(input.indicatorEntries),
        allowCompositeScore: input.allowCompositeScore,
        compositeMethodologyRef: input.compositeMethodologyRef ?? null,
        isDemonstrationScorecard: input.isDemonstrationScorecard,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
      },
      update: {
        name: input.name,
        scorecardType: input.scorecardType,
        performancePlanVersionId: planVersion.id,
        ownerOrgUnitId,
        geoAreaId: input.geoAreaId ?? null,
        strategicProgrammeId: input.strategicProgrammeId ?? null,
        description: input.description ?? null,
        indicatorEntries: toJsonScorecardEntries(input.indicatorEntries),
        allowCompositeScore: input.allowCompositeScore,
        compositeMethodologyRef: input.compositeMethodologyRef ?? null,
        isDemonstrationScorecard: input.isDemonstrationScorecard,
        version: { increment: 1 },
      },
      include: SCORECARD_INCLUDE,
    });
  }

  /**
   * Idempotently imports a deterministic synthetic 8-metro FY2026/27 SDBIP, indicator, baseline,
   * target, and scorecard baseline (`isSynthetic = true`). Safe to replay with zero duplicates.
   */
  async importSyntheticSdbipBaseline(
    tx: TenantTx,
    dataset: SyntheticSdbipDataset,
    actorSubject = 'synthetic-sdbip-seeder',
  ): Promise<GovernanceSdbipSyntheticImportSummary> {
    const [orgUnits, kpas, objectives, approvedIdpVersions] = await Promise.all([
      tx.db.orgUnit.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, code: true },
      }),
      tx.db.keyPerformanceArea.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, code: true },
      }),
      tx.db.strategicObjective.findMany({
        where: { municipalityId: tx.tenantId },
        select: { id: true, code: true },
      }),
      tx.db.strategicPlanVersion.findMany({
        where: {
          municipalityId: tx.tenantId,
          status: { in: [StrategicPlanVersionStatus.approved, StrategicPlanVersionStatus.amended] },
        },
        select: { id: true, strategicPlan: { select: { code: true } } },
        orderBy: [{ versionNumber: 'desc' }],
      }),
    ]);

    const orgByCode = new Map(orgUnits.map((o) => [o.code, o.id]));
    const kpaByCode = new Map(kpas.map((k) => [k.code, k.id]));
    const objByCode = new Map(objectives.map((o) => [o.code, o.id]));
    const idpVerByPlanCode = new Map<string, string>();
    for (const v of approvedIdpVersions) {
      if (!idpVerByPlanCode.has(v.strategicPlan.code)) {
        idpVerByPlanCode.set(v.strategicPlan.code, v.id);
      }
    }

    let plansImported = 0;
    let versionsImported = 0;
    let indicatorsImported = 0;
    let indicatorVersionsImported = 0;
    let baselinesImported = 0;
    let targetsImported = 0;
    let scorecardsImported = 0;

    const indDefByCode = new Map<string, string>();
    const indVerV1ByCode = new Map<string, string>();

    for (const indFx of dataset.indicators) {
      let ind = await tx.db.indicatorDefinition.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: indFx.code } },
        select: { id: true },
      });
      if (!ind) {
        ind = await tx.db.indicatorDefinition.create({
          data: {
            municipalityId: tx.tenantId,
            code: indFx.code,
            name: indFx.name,
            description: indFx.description,
            strategicObjectiveId: objByCode.get(indFx.objectiveCode) ?? null,
            keyPerformanceAreaId: kpaByCode.get(indFx.kpaCode) ?? null,
            ownerOrgUnitId: orgByCode.get(indFx.ownerOrgUnitCode) ?? null,
            responsibleDepartment: indFx.responsibleDepartment,
            responsibleOfficialRef: indFx.responsibleOfficialRef,
            reviewerOfficialRef: indFx.reviewerOfficialRef,
            measurementType: indFx.measurementType,
            targetDirection: indFx.targetDirection,
            reportingFrequency: indFx.reportingFrequency,
            aggregationMethod: indFx.aggregationMethod,
            unitOfMeasure: indFx.unitOfMeasure,
            referenceFrameworkTag: indFx.referenceFrameworkTag,
            isDemonstrationIndicator: true,
            isActive: true,
            isSynthetic: true,
            createdBy: actorSubject,
          },
          select: { id: true },
        });
        indicatorsImported += 1;
      }
      indDefByCode.set(indFx.code, ind.id);

      let indVer = await tx.db.indicatorVersion.findUnique({
        where: {
          municipalityId_indicatorDefinitionId_versionNumber: {
            municipalityId: tx.tenantId,
            indicatorDefinitionId: ind.id,
            versionNumber: 1,
          },
        },
        select: { id: true },
      });
      if (!indVer) {
        indVer = await tx.db.indicatorVersion.create({
          data: {
            municipalityId: tx.tenantId,
            indicatorDefinitionId: ind.id,
            versionNumber: 1,
            status: IndicatorVersionStatus.approved,
            calculationMethodology: indFx.calculationMethodology,
            numeratorDefinition: indFx.numeratorDefinition,
            denominatorDefinition: indFx.denominatorDefinition,
            applicablePopulation: indFx.applicablePopulation,
            approvedExclusions: indFx.approvedExclusions,
            dataSources: toJsonDataSources(indFx.dataSources),
            evidenceRequirements: toJsonEvidenceReqs(indFx.evidenceRequirements),
            effectiveFrom: parseIsoDateUtc(indFx.effectiveFrom),
            effectiveTo: parseIsoDateUtc(indFx.effectiveTo),
            versionSha256: indFx.versionSha256,
            isSynthetic: true,
            createdBy: actorSubject,
          },
          select: { id: true },
        });
        indicatorVersionsImported += 1;
      }
      indVerV1ByCode.set(indFx.code, indVer.id);

      const existingBase = await tx.db.indicatorBaseline.findUnique({
        where: {
          municipalityId_indicatorDefinitionId_financialYearEnd: {
            municipalityId: tx.tenantId,
            indicatorDefinitionId: ind.id,
            financialYearEnd: indFx.baselineFinancialYearEnd,
          },
        },
        select: { id: true },
      });
      if (!existingBase) {
        await tx.db.indicatorBaseline.create({
          data: {
            municipalityId: tx.tenantId,
            indicatorDefinitionId: ind.id,
            financialYearEnd: indFx.baselineFinancialYearEnd,
            baselineValue: indFx.baselineValue,
            baselineText: indFx.baselineText,
            sourceReference: indFx.baselineSourceRef,
            auditStatus: 'demonstration',
            isVerifiedBaseline: false,
            isSynthetic: true,
            recordedBy: actorSubject,
          },
        });
        baselinesImported += 1;
      }
    }

    const planVerByCodeNum = new Map<string, string>();
    for (const planFx of dataset.plans) {
      let plan = await tx.db.performancePlan.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: planFx.code } },
        select: { id: true },
      });
      if (!plan) {
        plan = await tx.db.performancePlan.create({
          data: {
            municipalityId: tx.tenantId,
            code: planFx.code,
            name: planFx.name,
            planScope: planFx.planScope,
            financialYearEnd: planFx.financialYearEnd,
            strategicPlanVersionId: idpVerByPlanCode.get(planFx.strategicPlanCode) ?? null,
            ownerOrgUnitId: orgByCode.get(planFx.ownerOrgUnitCode) ?? null,
            responsibleDepartment: planFx.responsibleDepartment,
            description: planFx.description,
            isSynthetic: true,
            createdBy: actorSubject,
          },
          select: { id: true },
        });
        plansImported += 1;
      }

      for (const verFx of planFx.versions) {
        let ver = await tx.db.performancePlanVersion.findUnique({
          where: {
            municipalityId_performancePlanId_versionNumber: {
              municipalityId: tx.tenantId,
              performancePlanId: plan.id,
              versionNumber: verFx.versionNumber,
            },
          },
          select: { id: true },
        });
        if (!ver) {
          const isApproved = verFx.status === 'approved' || verFx.status === 'amended';
          ver = await tx.db.performancePlanVersion.create({
            data: {
              municipalityId: tx.tenantId,
              performancePlanId: plan.id,
              versionNumber: verFx.versionNumber,
              title: verFx.title,
              status: verFx.status,
              effectiveFrom: parseIsoDateUtc(verFx.effectiveFrom),
              effectiveTo: parseIsoDateUtc(verFx.effectiveTo),
              mayorApprovalRef: verFx.mayorApprovalRef,
              councilResolutionRef: verFx.councilResolutionRef,
              amendmentReason: verFx.amendmentReason,
              snapshotSha256: verFx.snapshotSha256,
              isDemonstrationPlan: true,
              isSynthetic: true,
              createdBy: verFx.submittedBy ?? actorSubject,
              submittedBy: verFx.submittedBy,
              submittedAt: verFx.submittedBy ? new Date('2026-07-01T08:00:00.000Z') : null,
              approvedBy: isApproved ? verFx.approvedBy : null,
              approvedAt: isApproved ? new Date('2026-07-01T09:00:00.000Z') : null,
            },
            select: { id: true },
          });
          versionsImported += 1;
        }
        planVerByCodeNum.set(`${planFx.code}#${String(verFx.versionNumber)}`, ver.id);

        for (const tgtFx of verFx.targets) {
          const indVerId = indVerV1ByCode.get(tgtFx.indicatorCode);
          if (!indVerId) continue;
          const existingTgt = await tx.db.indicatorTarget.findUnique({
            where: {
              municipalityId_performancePlanVersionId_indicatorVersionId_periodCode: {
                municipalityId: tx.tenantId,
                performancePlanVersionId: ver.id,
                indicatorVersionId: indVerId,
                periodCode: tgtFx.periodCode,
              },
            },
            select: { id: true },
          });
          if (!existingTgt) {
            await tx.db.indicatorTarget.create({
              data: {
                municipalityId: tx.tenantId,
                performancePlanVersionId: ver.id,
                indicatorVersionId: indVerId,
                periodType: tgtFx.periodType,
                periodCode: tgtFx.periodCode,
                periodStart: parseIsoDateUtc(tgtFx.periodStart),
                periodEnd: parseIsoDateUtc(tgtFx.periodEnd),
                targetValue: tgtFx.targetValue,
                thresholdMin: tgtFx.thresholdMin,
                thresholdMax: tgtFx.thresholdMax,
                targetText: tgtFx.targetText,
                budgetReference: tgtFx.budgetReference,
                allocatedBudgetZar: tgtFx.allocatedBudgetZar,
                isDemonstrationTarget: true,
                isSynthetic: true,
                createdBy: actorSubject,
              },
            });
            targetsImported += 1;
          }
        }
      }
    }

    for (const scFx of dataset.scorecards) {
      const planVerId = planVerByCodeNum.get(
        `${scFx.performancePlanCode}#${String(scFx.performancePlanVersionNumber)}`,
      );
      if (!planVerId) continue;
      const existingSc = await tx.db.scorecard.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: scFx.code } },
        select: { id: true },
      });
      if (!existingSc) {
        const entries: ScorecardIndicatorEntry[] = [];
        for (const e of scFx.entries) {
          const indDefId = indDefByCode.get(e.indicatorCode);
          if (!indDefId) continue;
          entries.push({
            indicatorDefinitionId: indDefId,
            groupName: e.groupName,
            weightPct: e.weightPct,
            displayOrder: e.displayOrder,
          });
        }
        await tx.db.scorecard.create({
          data: {
            municipalityId: tx.tenantId,
            code: scFx.code,
            name: scFx.name,
            scorecardType: scFx.scorecardType,
            performancePlanVersionId: planVerId,
            ownerOrgUnitId: scFx.ownerOrgUnitCode ? (orgByCode.get(scFx.ownerOrgUnitCode) ?? null) : null,
            description: scFx.description,
            indicatorEntries: toJsonScorecardEntries(entries),
            allowCompositeScore: false,
            isDemonstrationScorecard: true,
            isSynthetic: true,
            createdBy: actorSubject,
          },
        });
        scorecardsImported += 1;
      }
    }

    return {
      metroCode: dataset.metroCode,
      financialYearEnd: dataset.financialYearEnd,
      plansImported,
      versionsImported,
      indicatorsImported,
      indicatorVersionsImported,
      baselinesImported,
      targetsImported,
      scorecardsImported,
    };
  }
}
