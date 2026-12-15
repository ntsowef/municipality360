import {
  approveStrategicPlanVersionInputSchema,
  canTransitionPlanVersionStatus,
  computeStrategicPlanVersionSha256,
  createStrategicPlanInputSchema,
  createStrategicPlanVersionInputSchema,
  isPlanVersionEditable,
  linkObjectiveToProgrammeInputSchema,
  parseIsoDateUtc,
  sumIndicativeZar,
  upsertKeyPerformanceAreaInputSchema,
  upsertStrategicInitiativeInputSchema,
  upsertStrategicObjectiveInputSchema,
  upsertStrategicProgrammeInputSchema,
  type ApproveStrategicPlanVersionInput,
  type CreateStrategicPlanInput,
  type CreateStrategicPlanVersionInput,
  type LinkObjectiveToProgrammeInput,
  type StrategicPriorityItem,
  type SyntheticGovernanceDataset,
  type UpsertKeyPerformanceAreaInput,
  type UpsertStrategicInitiativeInput,
  type UpsertStrategicObjectiveInput,
  type UpsertStrategicProgrammeInput,
} from '@m360/governance-engine';

import {
  Prisma,
  ProgrammeStatus,
  StrategicPlanType,
  StrategicPlanVersionStatus,
} from '../generated/tenant-prisma/client.js';
import type { TenantTx } from './tenant-context.js';

export class GovernanceEntityNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceEntityNotFoundError';
  }
}

export class GovernanceVersionImmutableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceVersionImmutableError';
  }
}

export class GovernanceInvalidTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceInvalidTransitionError';
  }
}

export class GovernanceOverlapConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceOverlapConflictError';
  }
}

export class GovernanceCodeConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernanceCodeConflictError';
  }
}

const PLAN_VERSION_INCLUDE = {
  document: { select: { id: true, filename: true, sha256: true } },
  _count: {
    select: {
      keyPerformanceAreas: true,
      objectives: true,
      programmes: true,
    },
  },
} satisfies Prisma.StrategicPlanVersionInclude;

const PLAN_INCLUDE = {
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  versions: {
    include: PLAN_VERSION_INCLUDE,
    orderBy: [{ versionNumber: 'desc' as const }],
  },
} satisfies Prisma.StrategicPlanInclude;

const KPA_INCLUDE = {
  planVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      strategicPlan: { select: { id: true, code: true, name: true } },
    },
  },
  _count: { select: { objectives: true } },
} satisfies Prisma.KeyPerformanceAreaInclude;

const OBJECTIVE_INCLUDE = {
  planVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      strategicPlan: { select: { id: true, code: true, name: true } },
    },
  },
  keyPerformanceArea: { select: { id: true, code: true, name: true } },
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  programmeLinks: {
    include: {
      programme: { select: { id: true, code: true, name: true, status: true } },
    },
    orderBy: [{ createdAt: 'asc' as const }],
  },
} satisfies Prisma.StrategicObjectiveInclude;

const INITIATIVE_INCLUDE = {
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  geoArea: { select: { id: true, code: true, name: true } },
} satisfies Prisma.StrategicInitiativeInclude;

const PROGRAMME_INCLUDE = {
  planVersion: {
    select: {
      id: true,
      versionNumber: true,
      title: true,
      status: true,
      strategicPlan: { select: { id: true, code: true, name: true } },
    },
  },
  ownerOrgUnit: { select: { id: true, code: true, name: true } },
  initiatives: {
    include: INITIATIVE_INCLUDE,
    orderBy: [{ code: 'asc' as const }],
  },
  objectiveLinks: {
    include: {
      objective: { select: { id: true, code: true, name: true } },
    },
    orderBy: [{ createdAt: 'asc' as const }],
  },
} satisfies Prisma.StrategicProgrammeInclude;

const LINK_INCLUDE = {
  objective: { select: { id: true, code: true, name: true, planVersionId: true } },
  programme: { select: { id: true, code: true, name: true, planVersionId: true } },
} satisfies Prisma.ObjectiveProgrammeLinkInclude;

export type StrategicPlanVersionWithRelations = Prisma.StrategicPlanVersionGetPayload<{
  include: typeof PLAN_VERSION_INCLUDE;
}>;
export type StrategicPlanWithRelations = Prisma.StrategicPlanGetPayload<{
  include: typeof PLAN_INCLUDE;
}>;
export type KeyPerformanceAreaWithRelations = Prisma.KeyPerformanceAreaGetPayload<{
  include: typeof KPA_INCLUDE;
}>;
export type StrategicObjectiveWithRelations = Prisma.StrategicObjectiveGetPayload<{
  include: typeof OBJECTIVE_INCLUDE;
}>;
export type StrategicInitiativeWithRelations = Prisma.StrategicInitiativeGetPayload<{
  include: typeof INITIATIVE_INCLUDE;
}>;
export type StrategicProgrammeWithRelations = Prisma.StrategicProgrammeGetPayload<{
  include: typeof PROGRAMME_INCLUDE;
}>;
export type ObjectiveProgrammeLinkWithRelations = Prisma.ObjectiveProgrammeLinkGetPayload<{
  include: typeof LINK_INCLUDE;
}>;

export interface GovernanceOverviewSummary {
  totalPlans: number;
  idpPlans: number;
  approvedVersions: number;
  draftVersions: number;
  inReviewVersions: number;
  supersededVersions: number;
  totalKpas: number;
  totalObjectives: number;
  totalProgrammes: number;
  totalInitiatives: number;
  totalObjectiveProgrammeLinks: number;
  totalIndicativeAllocationZar: string;
  hasSyntheticData: boolean;
  isDemonstrationBaseline: boolean;
}

export interface ListStrategicPlansOptions {
  planType?: StrategicPlanType | null;
  search?: string | null;
  ownerOrgUnitId?: string | null;
  allowedOrgUnitIds?: readonly string[] | null;
  first?: number;
  afterId?: string | null;
}

export interface ListKpasOptions {
  planVersionId?: string | null;
  search?: string | null;
}

export interface ListObjectivesOptions {
  planVersionId?: string | null;
  keyPerformanceAreaId?: string | null;
  ownerOrgUnitId?: string | null;
  allowedOrgUnitIds?: readonly string[] | null;
  search?: string | null;
}

export interface ListProgrammesOptions {
  planVersionId?: string | null;
  status?: ProgrammeStatus | null;
  ownerOrgUnitId?: string | null;
  allowedOrgUnitIds?: readonly string[] | null;
  search?: string | null;
}

export interface GovernanceSyntheticImportSummary {
  metroCode: string;
  plansImported: number;
  versionsImported: number;
  kpasImported: number;
  objectivesImported: number;
  programmesImported: number;
  initiativesImported: number;
  linksImported: number;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isExclusionOverlapError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message;
  return msg.includes('strat_plan_ver_active_no_overlap') || msg.includes('23P01');
}

function parsePriorities(raw: unknown): StrategicPriorityItem[] {
  if (!Array.isArray(raw)) return [];
  const items: StrategicPriorityItem[] = [];
  for (const entry of raw) {
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      if (typeof rec['code'] === 'string' && typeof rec['title'] === 'string') {
        items.push({
          code: rec['code'],
          title: rec['title'],
          ...(typeof rec['description'] === 'string' ? { description: rec['description'] } : {}),
        });
      }
    }
  }
  return items;
}

function toJsonPriorities(items: readonly StrategicPriorityItem[]): Prisma.InputJsonValue {
  return items.map((item) => ({
    code: item.code,
    title: item.title,
    ...(item.description ? { description: item.description } : {}),
  }));
}

/**
 * Tenant-scoped persistence repository for Phase 5 Sprint 1 — M360 Governance Strategic Planning & IDP Management.
 * Accepts `TenantTx` ONLY (never raw `TenantClient`, AGENTS.md C2). All 7 underlying tables enforce forced RLS.
 */
export class GovernanceStrategyRepository {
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

  private async requireEditablePlanVersion(
    tx: TenantTx,
    planVersionId: string,
  ): Promise<{ id: string; status: StrategicPlanVersionStatus; strategicPlanId: string }> {
    const version = await tx.db.strategicPlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: planVersionId } },
      select: { id: true, status: true, strategicPlanId: true },
    });
    if (!version) {
      throw new GovernanceEntityNotFoundError(`Strategic plan version ${planVersionId} was not found.`);
    }
    if (!isPlanVersionEditable(version.status)) {
      throw new GovernanceVersionImmutableError(
        `Strategic plan version ${planVersionId} is '${version.status}' and is immutable. Create a new draft amendment version instead.`,
      );
    }
    return version;
  }

  async getOverviewSummary(
    tx: TenantTx,
    allowedOrgUnitIds?: readonly string[] | null,
  ): Promise<GovernanceOverviewSummary> {
    const orgScopeFilter =
      allowedOrgUnitIds && allowedOrgUnitIds.length > 0
        ? { OR: [{ ownerOrgUnitId: null }, { ownerOrgUnitId: { in: [...allowedOrgUnitIds] } }] }
        : {};

    const [
      totalPlans,
      idpPlans,
      versionCounts,
      totalKpas,
      totalObjectives,
      programmes,
      totalInitiatives,
      totalObjectiveProgrammeLinks,
      syntheticCount,
      demoPlanCount,
    ] = await Promise.all([
      tx.db.strategicPlan.count({ where: { municipalityId: tx.tenantId, ...orgScopeFilter } }),
      tx.db.strategicPlan.count({
        where: { municipalityId: tx.tenantId, planType: StrategicPlanType.idp, ...orgScopeFilter },
      }),
      tx.db.strategicPlanVersion.groupBy({
        by: ['status'],
        where: { municipalityId: tx.tenantId },
        _count: { _all: true },
      }),
      tx.db.keyPerformanceArea.count({ where: { municipalityId: tx.tenantId } }),
      tx.db.strategicObjective.count({ where: { municipalityId: tx.tenantId, ...orgScopeFilter } }),
      tx.db.strategicProgramme.findMany({
        where: { municipalityId: tx.tenantId, ...orgScopeFilter },
        select: { indicativeAllocationZar: true },
      }),
      tx.db.strategicInitiative.count({ where: { municipalityId: tx.tenantId, ...orgScopeFilter } }),
      tx.db.objectiveProgrammeLink.count({ where: { municipalityId: tx.tenantId } }),
      tx.db.strategicPlan.count({ where: { municipalityId: tx.tenantId, isSynthetic: true } }),
      tx.db.strategicPlanVersion.count({ where: { municipalityId: tx.tenantId, isDemonstrationPlan: true } }),
    ]);

    const byStatus = new Map<StrategicPlanVersionStatus, number>();
    for (const row of versionCounts) {
      byStatus.set(row.status, row._count._all);
    }

    const totalIndicativeAllocationZar = sumIndicativeZar(
      programmes.map((p) => (p.indicativeAllocationZar ? p.indicativeAllocationZar.toString() : null)),
    );

    return {
      totalPlans,
      idpPlans,
      approvedVersions:
        (byStatus.get(StrategicPlanVersionStatus.approved) ?? 0) +
        (byStatus.get(StrategicPlanVersionStatus.amended) ?? 0),
      draftVersions: byStatus.get(StrategicPlanVersionStatus.draft) ?? 0,
      inReviewVersions: byStatus.get(StrategicPlanVersionStatus.in_review) ?? 0,
      supersededVersions: byStatus.get(StrategicPlanVersionStatus.superseded) ?? 0,
      totalKpas,
      totalObjectives,
      totalProgrammes: programmes.length,
      totalInitiatives,
      totalObjectiveProgrammeLinks,
      totalIndicativeAllocationZar,
      hasSyntheticData: syntheticCount > 0,
      isDemonstrationBaseline: demoPlanCount > 0,
    };
  }

  async listPlans(
    tx: TenantTx,
    options: ListStrategicPlansOptions = {},
  ): Promise<{ items: StrategicPlanWithRelations[]; hasNextPage: boolean }> {
    const first = Math.min(Math.max(options.first ?? 25, 1), 100);
    const andClauses: Prisma.StrategicPlanWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.planType) {
      andClauses.push({ planType: options.planType });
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
          { municipalEntity: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const rows = await tx.db.strategicPlan.findMany({
      where: { AND: andClauses },
      include: PLAN_INCLUDE,
      orderBy: [{ cycleEndYear: 'desc' }, { code: 'asc' }, { id: 'asc' }],
      take: first + 1,
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > first;
    return {
      items: hasNextPage ? rows.slice(0, first) : rows,
      hasNextPage,
    };
  }

  async findPlanById(tx: TenantTx, id: string): Promise<StrategicPlanWithRelations | null> {
    return tx.db.strategicPlan.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: PLAN_INCLUDE,
    });
  }

  async findPlanVersionById(
    tx: TenantTx,
    id: string,
  ): Promise<
    | (StrategicPlanVersionWithRelations & {
        strategicPlan: { id: string; code: string; name: string; planType: StrategicPlanType };
      })
    | null
  > {
    return tx.db.strategicPlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        ...PLAN_VERSION_INCLUDE,
        strategicPlan: { select: { id: true, code: true, name: true, planType: true } },
      },
    });
  }

  async createStrategicPlan(
    tx: TenantTx,
    rawInput: CreateStrategicPlanInput,
    actorSubject: string,
  ): Promise<StrategicPlanWithRelations> {
    const input = createStrategicPlanInputSchema.parse(rawInput);
    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);
    const documentId = await this.verifyDocumentExists(tx, input.documentId);

    const existing = await tx.db.strategicPlan.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
      select: { id: true },
    });
    if (existing) {
      throw new GovernanceCodeConflictError(
        `Strategic plan code '${input.code}' already exists in this municipality.`,
      );
    }

    const snapshotSha256 = computeStrategicPlanVersionSha256({
      planCode: input.code,
      planType: input.planType,
      versionNumber: 1,
      title: input.initialVersionTitle,
      vision: input.vision ?? null,
      mission: input.mission ?? null,
      strategicPriorities: input.strategicPriorities,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      isDemonstrationPlan: input.isDemonstrationPlan,
    });

    const plan = await tx.db.strategicPlan.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        planType: input.planType,
        municipalEntity: input.municipalEntity ?? null,
        ownerOrgUnitId,
        cycleStartYear: input.cycleStartYear,
        cycleEndYear: input.cycleEndYear,
        description: input.description ?? null,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
        versions: {
          create: {
            versionNumber: 1,
            title: input.initialVersionTitle,
            status: StrategicPlanVersionStatus.draft,
            vision: input.vision ?? null,
            mission: input.mission ?? null,
            strategicPriorities: toJsonPriorities(input.strategicPriorities),
            effectiveFrom: parseIsoDateUtc(input.effectiveFrom),
            effectiveTo: input.effectiveTo ? parseIsoDateUtc(input.effectiveTo) : null,
            councilResolutionRef: input.councilResolutionRef ?? null,
            documentId,
            snapshotSha256,
            isDemonstrationPlan: input.isDemonstrationPlan,
            isSynthetic: input.isSynthetic,
            createdBy: actorSubject,
          },
        },
      },
      include: PLAN_INCLUDE,
    });

    return plan;
  }

  async createStrategicPlanVersion(
    tx: TenantTx,
    rawInput: CreateStrategicPlanVersionInput,
    actorSubject: string,
  ): Promise<StrategicPlanVersionWithRelations> {
    const input = createStrategicPlanVersionInputSchema.parse(rawInput);
    const plan = await tx.db.strategicPlan.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicPlanId } },
      select: { id: true, code: true, planType: true },
    });
    if (!plan) {
      throw new GovernanceEntityNotFoundError(`Strategic plan ${input.strategicPlanId} was not found.`);
    }
    const documentId = await this.verifyDocumentExists(tx, input.documentId);

    const latest = await tx.db.strategicPlanVersion.findFirst({
      where: { municipalityId: tx.tenantId, strategicPlanId: plan.id },
      orderBy: [{ versionNumber: 'desc' }],
      select: { versionNumber: true },
    });
    const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;

    const snapshotSha256 = computeStrategicPlanVersionSha256({
      planCode: plan.code,
      planType: plan.planType,
      versionNumber: nextVersionNumber,
      title: input.title,
      vision: input.vision ?? null,
      mission: input.mission ?? null,
      strategicPriorities: input.strategicPriorities,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      councilResolutionRef: input.councilResolutionRef ?? null,
      isDemonstrationPlan: input.isDemonstrationPlan,
    });

    const created = await tx.db.strategicPlanVersion.create({
      data: {
        municipalityId: tx.tenantId,
        strategicPlanId: plan.id,
        versionNumber: nextVersionNumber,
        title: input.title,
        status: StrategicPlanVersionStatus.draft,
        vision: input.vision ?? null,
        mission: input.mission ?? null,
        strategicPriorities: toJsonPriorities(input.strategicPriorities),
        effectiveFrom: parseIsoDateUtc(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? parseIsoDateUtc(input.effectiveTo) : null,
        councilResolutionRef: input.councilResolutionRef ?? null,
        amendmentReason: input.amendmentReason ?? null,
        documentId,
        snapshotSha256,
        isDemonstrationPlan: input.isDemonstrationPlan,
        isSynthetic: input.isSynthetic,
        createdBy: actorSubject,
      },
      include: PLAN_VERSION_INCLUDE,
    });

    if (input.cloneFromVersionId) {
      const sourceVersion = await tx.db.strategicPlanVersion.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.cloneFromVersionId } },
        include: {
          keyPerformanceAreas: { orderBy: [{ displayOrder: 'asc' }] },
          objectives: { orderBy: [{ priorityOrder: 'asc' }] },
          programmes: {
            include: { initiatives: true, objectiveLinks: true },
            orderBy: [{ code: 'asc' }],
          },
        },
      });
      if (!sourceVersion || sourceVersion.strategicPlanId !== plan.id) {
        throw new GovernanceEntityNotFoundError(
          `Source version ${input.cloneFromVersionId} does not belong to strategic plan ${plan.id}.`,
        );
      }

      const kpaIdMap = new Map<string, string>();
      for (const kpa of sourceVersion.keyPerformanceAreas) {
        const clonedKpa = await tx.db.keyPerformanceArea.create({
          data: {
            municipalityId: tx.tenantId,
            planVersionId: created.id,
            code: kpa.code,
            name: kpa.name,
            description: kpa.description,
            displayOrder: kpa.displayOrder,
            weightPct: kpa.weightPct,
            isDemonstrationKpa: kpa.isDemonstrationKpa,
            isSynthetic: input.isSynthetic || kpa.isSynthetic,
          },
        });
        kpaIdMap.set(kpa.id, clonedKpa.id);
      }

      const objIdMap = new Map<string, string>();
      for (const obj of sourceVersion.objectives) {
        const mappedKpaId = kpaIdMap.get(obj.keyPerformanceAreaId);
        if (!mappedKpaId) continue;
        const clonedObj = await tx.db.strategicObjective.create({
          data: {
            municipalityId: tx.tenantId,
            planVersionId: created.id,
            keyPerformanceAreaId: mappedKpaId,
            code: obj.code,
            name: obj.name,
            description: obj.description,
            expectedOutcome: obj.expectedOutcome,
            ownerOrgUnitId: obj.ownerOrgUnitId,
            responsibleDepartment: obj.responsibleDepartment,
            responsibleOfficialRef: obj.responsibleOfficialRef,
            indicativeBudgetZar: obj.indicativeBudgetZar,
            priorityOrder: obj.priorityOrder,
            isSynthetic: input.isSynthetic || obj.isSynthetic,
          },
        });
        objIdMap.set(obj.id, clonedObj.id);
      }

      for (const prg of sourceVersion.programmes) {
        const clonedPrg = await tx.db.strategicProgramme.create({
          data: {
            municipalityId: tx.tenantId,
            planVersionId: created.id,
            code: prg.code,
            name: prg.name,
            description: prg.description,
            ownerOrgUnitId: prg.ownerOrgUnitId,
            responsibleDepartment: prg.responsibleDepartment,
            responsibleOfficialRef: prg.responsibleOfficialRef,
            budgetReference: prg.budgetReference,
            indicativeAllocationZar: prg.indicativeAllocationZar,
            startDate: prg.startDate,
            endDate: prg.endDate,
            status: prg.status,
            isSynthetic: input.isSynthetic || prg.isSynthetic,
          },
        });

        for (const init of prg.initiatives) {
          await tx.db.strategicInitiative.create({
            data: {
              municipalityId: tx.tenantId,
              strategicProgrammeId: clonedPrg.id,
              code: init.code,
              name: init.name,
              description: init.description,
              ownerOrgUnitId: init.ownerOrgUnitId,
              geoAreaId: init.geoAreaId,
              wardCode: init.wardCode,
              indicativeBudgetZar: init.indicativeBudgetZar,
              plannedStartDate: init.plannedStartDate,
              plannedEndDate: init.plannedEndDate,
              status: init.status,
              isSynthetic: input.isSynthetic || init.isSynthetic,
            },
          });
        }

        for (const link of prg.objectiveLinks) {
          const mappedObjId = objIdMap.get(link.strategicObjectiveId);
          if (!mappedObjId) continue;
          await tx.db.objectiveProgrammeLink.create({
            data: {
              municipalityId: tx.tenantId,
              strategicObjectiveId: mappedObjId,
              strategicProgrammeId: clonedPrg.id,
              contributionNotes: link.contributionNotes,
              allocationWeightPct: link.allocationWeightPct,
              isSynthetic: input.isSynthetic || link.isSynthetic,
            },
          });
        }
      }

      const refreshed = await tx.db.strategicPlanVersion.findUniqueOrThrow({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: created.id } },
        include: PLAN_VERSION_INCLUDE,
      });
      return refreshed;
    }

    return created;
  }

  async submitStrategicPlanVersion(
    tx: TenantTx,
    planVersionId: string,
    actorSubject: string,
  ): Promise<StrategicPlanVersionWithRelations> {
    const version = await tx.db.strategicPlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: planVersionId } },
      select: { id: true, status: true },
    });
    if (!version) {
      throw new GovernanceEntityNotFoundError(`Strategic plan version ${planVersionId} was not found.`);
    }
    if (!canTransitionPlanVersionStatus(version.status, 'in_review')) {
      throw new GovernanceInvalidTransitionError(
        `Cannot submit strategic plan version from status '${version.status}'. Only 'draft' versions can be submitted.`,
      );
    }

    return tx.db.strategicPlanVersion.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: planVersionId } },
      data: {
        status: StrategicPlanVersionStatus.in_review,
        submittedBy: actorSubject,
        submittedAt: new Date(),
        rowVersion: { increment: 1 },
      },
      include: PLAN_VERSION_INCLUDE,
    });
  }

  async approveStrategicPlanVersion(
    tx: TenantTx,
    rawInput: ApproveStrategicPlanVersionInput,
    approverSubject: string,
  ): Promise<StrategicPlanVersionWithRelations> {
    const input = approveStrategicPlanVersionInputSchema.parse(rawInput);
    const version = await tx.db.strategicPlanVersion.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.planVersionId } },
      include: {
        strategicPlan: { select: { id: true, code: true, planType: true } },
      },
    });
    if (!version) {
      throw new GovernanceEntityNotFoundError(`Strategic plan version ${input.planVersionId} was not found.`);
    }

    const targetStatus: StrategicPlanVersionStatus = input.markAsAmended
      ? StrategicPlanVersionStatus.amended
      : StrategicPlanVersionStatus.approved;

    if (!canTransitionPlanVersionStatus(version.status, targetStatus)) {
      throw new GovernanceInvalidTransitionError(
        `Cannot approve strategic plan version from status '${version.status}'. Version must be in 'in_review' status first.`,
      );
    }

    if (input.supersedePriorApproved) {
      await tx.db.strategicPlanVersion.updateMany({
        where: {
          municipalityId: tx.tenantId,
          strategicPlanId: version.strategicPlanId,
          id: { not: version.id },
          status: { in: [StrategicPlanVersionStatus.approved, StrategicPlanVersionStatus.amended] },
        },
        data: {
          status: StrategicPlanVersionStatus.superseded,
          rowVersion: { increment: 1 },
        },
      });
    }

    const updatedHash = computeStrategicPlanVersionSha256({
      planCode: version.strategicPlan.code,
      planType: version.strategicPlan.planType,
      versionNumber: version.versionNumber,
      title: version.title,
      vision: version.vision,
      mission: version.mission,
      strategicPriorities: parsePriorities(version.strategicPriorities),
      effectiveFrom: isoDate(version.effectiveFrom),
      effectiveTo: version.effectiveTo ? isoDate(version.effectiveTo) : null,
      councilResolutionRef: input.councilResolutionRef,
      isDemonstrationPlan: version.isDemonstrationPlan,
    });

    try {
      return await tx.db.strategicPlanVersion.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: version.id } },
        data: {
          status: targetStatus,
          councilResolutionRef: input.councilResolutionRef,
          approvalNotes: input.approvalNotes ?? null,
          approvedBy: approverSubject,
          approvedAt: new Date(),
          snapshotSha256: updatedHash,
          rowVersion: { increment: 1 },
        },
        include: PLAN_VERSION_INCLUDE,
      });
    } catch (err) {
      if (isExclusionOverlapError(err)) {
        throw new GovernanceOverlapConflictError(
          `Active effective period [${isoDate(version.effectiveFrom)}, ${version.effectiveTo ? isoDate(version.effectiveTo) : 'open'}) overlaps another approved version of plan '${version.strategicPlan.code}'. Enable supersedePriorApproved or adjust effective dates.`,
        );
      }
      throw err;
    }
  }

  async listKeyPerformanceAreas(
    tx: TenantTx,
    options: ListKpasOptions = {},
  ): Promise<KeyPerformanceAreaWithRelations[]> {
    const where: Prisma.KeyPerformanceAreaWhereInput = { municipalityId: tx.tenantId };
    if (options.planVersionId) where.planVersionId = options.planVersionId;
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
      ];
    }

    return tx.db.keyPerformanceArea.findMany({
      where,
      include: KPA_INCLUDE,
      orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
      take: 200,
    });
  }

  async upsertKeyPerformanceArea(
    tx: TenantTx,
    rawInput: UpsertKeyPerformanceAreaInput,
  ): Promise<KeyPerformanceAreaWithRelations> {
    const input = upsertKeyPerformanceAreaInputSchema.parse(rawInput);
    await this.requireEditablePlanVersion(tx, input.planVersionId);

    return tx.db.keyPerformanceArea.upsert({
      where: {
        municipalityId_planVersionId_code: {
          municipalityId: tx.tenantId,
          planVersionId: input.planVersionId,
          code: input.code,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        planVersionId: input.planVersionId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        displayOrder: input.displayOrder,
        weightPct: input.weightPct ?? null,
        isDemonstrationKpa: input.isDemonstrationKpa,
        isSynthetic: input.isSynthetic,
      },
      update: {
        name: input.name,
        description: input.description ?? null,
        displayOrder: input.displayOrder,
        weightPct: input.weightPct ?? null,
        isDemonstrationKpa: input.isDemonstrationKpa,
        version: { increment: 1 },
      },
      include: KPA_INCLUDE,
    });
  }

  async listObjectives(
    tx: TenantTx,
    options: ListObjectivesOptions = {},
  ): Promise<StrategicObjectiveWithRelations[]> {
    const andClauses: Prisma.StrategicObjectiveWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.planVersionId) andClauses.push({ planVersionId: options.planVersionId });
    if (options.keyPerformanceAreaId) andClauses.push({ keyPerformanceAreaId: options.keyPerformanceAreaId });
    if (options.ownerOrgUnitId) andClauses.push({ ownerOrgUnitId: options.ownerOrgUnitId });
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

    return tx.db.strategicObjective.findMany({
      where: { AND: andClauses },
      include: OBJECTIVE_INCLUDE,
      orderBy: [{ priorityOrder: 'asc' }, { code: 'asc' }],
      take: 250,
    });
  }

  async upsertStrategicObjective(
    tx: TenantTx,
    rawInput: UpsertStrategicObjectiveInput,
  ): Promise<StrategicObjectiveWithRelations> {
    const input = upsertStrategicObjectiveInputSchema.parse(rawInput);
    await this.requireEditablePlanVersion(tx, input.planVersionId);

    const kpa = await tx.db.keyPerformanceArea.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.keyPerformanceAreaId } },
      select: { id: true, planVersionId: true },
    });
    if (!kpa || kpa.planVersionId !== input.planVersionId) {
      throw new GovernanceEntityNotFoundError(
        `Key Performance Area ${input.keyPerformanceAreaId} was not found under plan version ${input.planVersionId}.`,
      );
    }

    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);

    return tx.db.strategicObjective.upsert({
      where: {
        municipalityId_planVersionId_code: {
          municipalityId: tx.tenantId,
          planVersionId: input.planVersionId,
          code: input.code,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        planVersionId: input.planVersionId,
        keyPerformanceAreaId: kpa.id,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        expectedOutcome: input.expectedOutcome ?? null,
        ownerOrgUnitId,
        responsibleDepartment: input.responsibleDepartment,
        responsibleOfficialRef: input.responsibleOfficialRef ?? null,
        indicativeBudgetZar: input.indicativeBudgetZar ?? null,
        priorityOrder: input.priorityOrder,
        isSynthetic: input.isSynthetic,
      },
      update: {
        keyPerformanceAreaId: kpa.id,
        name: input.name,
        description: input.description ?? null,
        expectedOutcome: input.expectedOutcome ?? null,
        ownerOrgUnitId,
        responsibleDepartment: input.responsibleDepartment,
        responsibleOfficialRef: input.responsibleOfficialRef ?? null,
        indicativeBudgetZar: input.indicativeBudgetZar ?? null,
        priorityOrder: input.priorityOrder,
        version: { increment: 1 },
      },
      include: OBJECTIVE_INCLUDE,
    });
  }

  async listProgrammes(
    tx: TenantTx,
    options: ListProgrammesOptions = {},
  ): Promise<StrategicProgrammeWithRelations[]> {
    const andClauses: Prisma.StrategicProgrammeWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.planVersionId) andClauses.push({ planVersionId: options.planVersionId });
    if (options.status) andClauses.push({ status: options.status });
    if (options.ownerOrgUnitId) andClauses.push({ ownerOrgUnitId: options.ownerOrgUnitId });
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
          { budgetReference: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    return tx.db.strategicProgramme.findMany({
      where: { AND: andClauses },
      include: PROGRAMME_INCLUDE,
      orderBy: [{ code: 'asc' }],
      take: 250,
    });
  }

  async upsertStrategicProgramme(
    tx: TenantTx,
    rawInput: UpsertStrategicProgrammeInput,
  ): Promise<StrategicProgrammeWithRelations> {
    const input = upsertStrategicProgrammeInputSchema.parse(rawInput);
    await this.requireEditablePlanVersion(tx, input.planVersionId);
    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);

    return tx.db.strategicProgramme.upsert({
      where: {
        municipalityId_planVersionId_code: {
          municipalityId: tx.tenantId,
          planVersionId: input.planVersionId,
          code: input.code,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        planVersionId: input.planVersionId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        ownerOrgUnitId,
        responsibleDepartment: input.responsibleDepartment,
        responsibleOfficialRef: input.responsibleOfficialRef ?? null,
        budgetReference: input.budgetReference ?? null,
        indicativeAllocationZar: input.indicativeAllocationZar ?? null,
        startDate: input.startDate ? parseIsoDateUtc(input.startDate) : null,
        endDate: input.endDate ? parseIsoDateUtc(input.endDate) : null,
        status: input.status,
        isSynthetic: input.isSynthetic,
      },
      update: {
        name: input.name,
        description: input.description ?? null,
        ownerOrgUnitId,
        responsibleDepartment: input.responsibleDepartment,
        responsibleOfficialRef: input.responsibleOfficialRef ?? null,
        budgetReference: input.budgetReference ?? null,
        indicativeAllocationZar: input.indicativeAllocationZar ?? null,
        startDate: input.startDate ? parseIsoDateUtc(input.startDate) : null,
        endDate: input.endDate ? parseIsoDateUtc(input.endDate) : null,
        status: input.status,
        version: { increment: 1 },
      },
      include: PROGRAMME_INCLUDE,
    });
  }

  async upsertStrategicInitiative(
    tx: TenantTx,
    rawInput: UpsertStrategicInitiativeInput,
  ): Promise<StrategicInitiativeWithRelations & { strategicProgrammeId: string }> {
    const input = upsertStrategicInitiativeInputSchema.parse(rawInput);
    const programme = await tx.db.strategicProgramme.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicProgrammeId } },
      select: { id: true, planVersionId: true },
    });
    if (!programme) {
      throw new GovernanceEntityNotFoundError(
        `Strategic programme ${input.strategicProgrammeId} was not found.`,
      );
    }
    await this.requireEditablePlanVersion(tx, programme.planVersionId);

    const ownerOrgUnitId = await this.resolveOrgUnitId(tx, input.ownerOrgUnitId, input.ownerOrgUnitCode);
    let geoAreaId: string | null = null;
    if (input.geoAreaId) {
      const foundGeo = await tx.db.geoArea.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.geoAreaId } },
        select: { id: true },
      });
      if (!foundGeo) {
        throw new GovernanceEntityNotFoundError(
          `Geographic area ${input.geoAreaId} was not found in this tenant.`,
        );
      }
      geoAreaId = foundGeo.id;
    } else if (input.wardCode && input.wardCode.trim().length > 0) {
      const foundWard = await tx.db.geoArea.findFirst({
        where: { municipalityId: tx.tenantId, code: input.wardCode.trim() },
        select: { id: true },
      });
      geoAreaId = foundWard?.id ?? null;
    }

    return tx.db.strategicInitiative.upsert({
      where: {
        municipalityId_strategicProgrammeId_code: {
          municipalityId: tx.tenantId,
          strategicProgrammeId: programme.id,
          code: input.code,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        strategicProgrammeId: programme.id,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        ownerOrgUnitId,
        geoAreaId,
        wardCode: input.wardCode ?? null,
        indicativeBudgetZar: input.indicativeBudgetZar ?? null,
        plannedStartDate: input.plannedStartDate ? parseIsoDateUtc(input.plannedStartDate) : null,
        plannedEndDate: input.plannedEndDate ? parseIsoDateUtc(input.plannedEndDate) : null,
        status: input.status,
        isSynthetic: input.isSynthetic,
      },
      update: {
        name: input.name,
        description: input.description ?? null,
        ownerOrgUnitId,
        geoAreaId,
        wardCode: input.wardCode ?? null,
        indicativeBudgetZar: input.indicativeBudgetZar ?? null,
        plannedStartDate: input.plannedStartDate ? parseIsoDateUtc(input.plannedStartDate) : null,
        plannedEndDate: input.plannedEndDate ? parseIsoDateUtc(input.plannedEndDate) : null,
        status: input.status,
        version: { increment: 1 },
      },
      include: INITIATIVE_INCLUDE,
    });
  }

  async linkObjectiveToProgramme(
    tx: TenantTx,
    rawInput: LinkObjectiveToProgrammeInput,
  ): Promise<ObjectiveProgrammeLinkWithRelations> {
    const input = linkObjectiveToProgrammeInputSchema.parse(rawInput);
    const [objective, programme] = await Promise.all([
      tx.db.strategicObjective.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicObjectiveId } },
        select: { id: true, planVersionId: true },
      }),
      tx.db.strategicProgramme.findUnique({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.strategicProgrammeId } },
        select: { id: true, planVersionId: true },
      }),
    ]);

    if (!objective) {
      throw new GovernanceEntityNotFoundError(
        `Strategic objective ${input.strategicObjectiveId} was not found.`,
      );
    }
    if (!programme) {
      throw new GovernanceEntityNotFoundError(
        `Strategic programme ${input.strategicProgrammeId} was not found.`,
      );
    }
    if (objective.planVersionId !== programme.planVersionId) {
      throw new GovernanceInvalidTransitionError(
        'Strategic objective and programme must belong to the same strategic plan version to be linked.',
      );
    }
    await this.requireEditablePlanVersion(tx, objective.planVersionId);

    return tx.db.objectiveProgrammeLink.upsert({
      where: {
        municipalityId_strategicObjectiveId_strategicProgrammeId: {
          municipalityId: tx.tenantId,
          strategicObjectiveId: objective.id,
          strategicProgrammeId: programme.id,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        strategicObjectiveId: objective.id,
        strategicProgrammeId: programme.id,
        contributionNotes: input.contributionNotes ?? null,
        allocationWeightPct: input.allocationWeightPct ?? null,
        isSynthetic: input.isSynthetic,
      },
      update: {
        contributionNotes: input.contributionNotes ?? null,
        allocationWeightPct: input.allocationWeightPct ?? null,
      },
      include: LINK_INCLUDE,
    });
  }

  /**
   * Idempotently imports a deterministic synthetic 8-metro governance baseline (`isSynthetic = true`).
   * Safe to replay repeatedly with zero duplicate plans, versions, KPAs, objectives, programmes, initiatives, or links.
   */
  async importSyntheticGovernanceBaseline(
    tx: TenantTx,
    dataset: SyntheticGovernanceDataset,
    actorSubject = 'synthetic-seeder',
  ): Promise<GovernanceSyntheticImportSummary> {
    const orgUnits = await tx.db.orgUnit.findMany({
      where: { municipalityId: tx.tenantId },
      select: { id: true, code: true },
    });
    const orgByCode = new Map(orgUnits.map((o) => [o.code, o.id]));

    const geoAreas = await tx.db.geoArea.findMany({
      where: { municipalityId: tx.tenantId },
      select: { id: true, code: true },
    });
    const geoByCode = new Map(geoAreas.map((g) => [g.code, g.id]));

    let plansImported = 0;
    let versionsImported = 0;
    let kpasImported = 0;
    let objectivesImported = 0;
    let programmesImported = 0;
    let initiativesImported = 0;
    let linksImported = 0;

    for (const planFx of dataset.plans) {
      let plan = await tx.db.strategicPlan.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: planFx.code } },
        select: { id: true },
      });
      if (!plan) {
        plan = await tx.db.strategicPlan.create({
          data: {
            municipalityId: tx.tenantId,
            code: planFx.code,
            name: planFx.name,
            planType: planFx.planType,
            municipalEntity: planFx.municipalEntity,
            ownerOrgUnitId: orgByCode.get(planFx.ownerOrgUnitCode) ?? null,
            cycleStartYear: planFx.cycleStartYear,
            cycleEndYear: planFx.cycleEndYear,
            description: planFx.description,
            isSynthetic: true,
            createdBy: actorSubject,
          },
          select: { id: true },
        });
        plansImported += 1;
      }

      for (const verFx of planFx.versions) {
        let ver = await tx.db.strategicPlanVersion.findUnique({
          where: {
            municipalityId_strategicPlanId_versionNumber: {
              municipalityId: tx.tenantId,
              strategicPlanId: plan.id,
              versionNumber: verFx.versionNumber,
            },
          },
          select: { id: true },
        });
        if (!ver) {
          const isApproved = verFx.status === 'approved' || verFx.status === 'amended';
          ver = await tx.db.strategicPlanVersion.create({
            data: {
              municipalityId: tx.tenantId,
              strategicPlanId: plan.id,
              versionNumber: verFx.versionNumber,
              title: verFx.title,
              status: verFx.status,
              vision: verFx.vision,
              mission: verFx.mission,
              strategicPriorities: toJsonPriorities(verFx.strategicPriorities),
              effectiveFrom: parseIsoDateUtc(verFx.effectiveFrom),
              effectiveTo: parseIsoDateUtc(verFx.effectiveTo),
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

        const kpaByCode = new Map<string, string>();
        for (const kpaFx of verFx.kpas) {
          let kpa = await tx.db.keyPerformanceArea.findUnique({
            where: {
              municipalityId_planVersionId_code: {
                municipalityId: tx.tenantId,
                planVersionId: ver.id,
                code: kpaFx.code,
              },
            },
            select: { id: true },
          });
          if (!kpa) {
            kpa = await tx.db.keyPerformanceArea.create({
              data: {
                municipalityId: tx.tenantId,
                planVersionId: ver.id,
                code: kpaFx.code,
                name: kpaFx.name,
                description: kpaFx.description,
                displayOrder: kpaFx.displayOrder,
                weightPct: kpaFx.weightPct,
                isDemonstrationKpa: true,
                isSynthetic: true,
              },
              select: { id: true },
            });
            kpasImported += 1;
          }
          kpaByCode.set(kpaFx.code, kpa.id);
        }

        const objByCode = new Map<string, string>();
        for (const objFx of verFx.objectives) {
          const kpaId = kpaByCode.get(objFx.kpaCode);
          if (!kpaId) continue;
          let obj = await tx.db.strategicObjective.findUnique({
            where: {
              municipalityId_planVersionId_code: {
                municipalityId: tx.tenantId,
                planVersionId: ver.id,
                code: objFx.code,
              },
            },
            select: { id: true },
          });
          if (!obj) {
            obj = await tx.db.strategicObjective.create({
              data: {
                municipalityId: tx.tenantId,
                planVersionId: ver.id,
                keyPerformanceAreaId: kpaId,
                code: objFx.code,
                name: objFx.name,
                description: objFx.description,
                expectedOutcome: objFx.expectedOutcome,
                ownerOrgUnitId: orgByCode.get(objFx.ownerOrgUnitCode) ?? null,
                responsibleDepartment: objFx.responsibleDepartment,
                responsibleOfficialRef: objFx.responsibleOfficialRef,
                indicativeBudgetZar: objFx.indicativeBudgetZar,
                priorityOrder: objFx.priorityOrder,
                isSynthetic: true,
              },
              select: { id: true },
            });
            objectivesImported += 1;
          }
          objByCode.set(objFx.code, obj.id);
        }

        const prgByCode = new Map<string, string>();
        for (const prgFx of verFx.programmes) {
          let prg = await tx.db.strategicProgramme.findUnique({
            where: {
              municipalityId_planVersionId_code: {
                municipalityId: tx.tenantId,
                planVersionId: ver.id,
                code: prgFx.code,
              },
            },
            select: { id: true },
          });
          if (!prg) {
            prg = await tx.db.strategicProgramme.create({
              data: {
                municipalityId: tx.tenantId,
                planVersionId: ver.id,
                code: prgFx.code,
                name: prgFx.name,
                description: prgFx.description,
                ownerOrgUnitId: orgByCode.get(prgFx.ownerOrgUnitCode) ?? null,
                responsibleDepartment: prgFx.responsibleDepartment,
                responsibleOfficialRef: prgFx.responsibleOfficialRef,
                budgetReference: prgFx.budgetReference,
                indicativeAllocationZar: prgFx.indicativeAllocationZar,
                startDate: parseIsoDateUtc(prgFx.startDate),
                endDate: parseIsoDateUtc(prgFx.endDate),
                status: prgFx.status,
                isSynthetic: true,
              },
              select: { id: true },
            });
            programmesImported += 1;
          }
          prgByCode.set(prgFx.code, prg.id);

          for (const initFx of prgFx.initiatives) {
            const existingInit = await tx.db.strategicInitiative.findUnique({
              where: {
                municipalityId_strategicProgrammeId_code: {
                  municipalityId: tx.tenantId,
                  strategicProgrammeId: prg.id,
                  code: initFx.code,
                },
              },
              select: { id: true },
            });
            if (!existingInit) {
              await tx.db.strategicInitiative.create({
                data: {
                  municipalityId: tx.tenantId,
                  strategicProgrammeId: prg.id,
                  code: initFx.code,
                  name: initFx.name,
                  description: initFx.description,
                  ownerOrgUnitId: orgByCode.get(initFx.ownerOrgUnitCode) ?? null,
                  geoAreaId: geoByCode.get(initFx.wardCode) ?? null,
                  wardCode: initFx.wardCode,
                  indicativeBudgetZar: initFx.indicativeBudgetZar,
                  plannedStartDate: parseIsoDateUtc(initFx.plannedStartDate),
                  plannedEndDate: parseIsoDateUtc(initFx.plannedEndDate),
                  status: initFx.status,
                  isSynthetic: true,
                },
              });
              initiativesImported += 1;
            }
          }
        }

        for (const linkFx of verFx.links) {
          const objId = objByCode.get(linkFx.objectiveCode);
          const prgId = prgByCode.get(linkFx.programmeCode);
          if (!objId || !prgId) continue;
          const existingLink = await tx.db.objectiveProgrammeLink.findUnique({
            where: {
              municipalityId_strategicObjectiveId_strategicProgrammeId: {
                municipalityId: tx.tenantId,
                strategicObjectiveId: objId,
                strategicProgrammeId: prgId,
              },
            },
            select: { id: true },
          });
          if (!existingLink) {
            await tx.db.objectiveProgrammeLink.create({
              data: {
                municipalityId: tx.tenantId,
                strategicObjectiveId: objId,
                strategicProgrammeId: prgId,
                contributionNotes: linkFx.contributionNotes,
                allocationWeightPct: linkFx.allocationWeightPct,
                isSynthetic: true,
              },
            });
            linksImported += 1;
          }
        }
      }
    }

    return {
      metroCode: dataset.metroCode,
      plansImported,
      versionsImported,
      kpasImported,
      objectivesImported,
      programmesImported,
      initiativesImported,
      linksImported,
    };
  }
}
