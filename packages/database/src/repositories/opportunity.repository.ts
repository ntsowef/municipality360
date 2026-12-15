import type { PlatformClient } from '../client.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  OpportunityDataAvailability,
  OpportunityEffort,
  OpportunityFeasibility,
  OpportunityProcurementStatus,
  OpportunityRecommendation,
  OpportunityStage,
} from '../generated/prisma/enums.js';

export interface OpportunityActivityEntry {
  at: string;
  actor: string;
  action: string;
  fromStage?: OpportunityStage;
  toStage?: OpportunityStage;
  note?: string;
}

/**
 * Allowed 9-stage commercial opportunity transitions (Phase 2 §17):
 * Identified -> Researching -> Validated -> Qualified -> Proposal Preparation -> Procurement Opportunity -> Won / Lost / Archived.
 */
export const ALLOWED_OPPORTUNITY_TRANSITIONS: Readonly<
  Record<OpportunityStage, readonly OpportunityStage[]>
> = {
  [OpportunityStage.identified]: [OpportunityStage.researching, OpportunityStage.archived],
  [OpportunityStage.researching]: [
    OpportunityStage.validated,
    OpportunityStage.lost,
    OpportunityStage.archived,
  ],
  [OpportunityStage.validated]: [
    OpportunityStage.qualified,
    OpportunityStage.researching,
    OpportunityStage.lost,
    OpportunityStage.archived,
  ],
  [OpportunityStage.qualified]: [
    OpportunityStage.proposal_preparation,
    OpportunityStage.validated,
    OpportunityStage.lost,
    OpportunityStage.archived,
  ],
  [OpportunityStage.proposal_preparation]: [
    OpportunityStage.procurement_opportunity,
    OpportunityStage.qualified,
    OpportunityStage.lost,
    OpportunityStage.archived,
  ],
  [OpportunityStage.procurement_opportunity]: [
    OpportunityStage.won,
    OpportunityStage.lost,
    OpportunityStage.archived,
  ],
  [OpportunityStage.won]: [OpportunityStage.archived],
  [OpportunityStage.lost]: [OpportunityStage.researching, OpportunityStage.archived],
  [OpportunityStage.archived]: [OpportunityStage.researching],
};

export interface CreateBusinessOpportunityInput {
  code: string;
  demarcationCode: string;
  title: string;
  operationalProblem: string;
  supportingEvidenceJson?: Prisma.InputJsonValue | null;
  existingTechSummary?: string | null;
  proposedIntervention: string;
  targetProductCode: string;
  potentialSponsor?: string | null;
  estimatedEffort?: OpportunityEffort;
  dataAvailability?: OpportunityDataAvailability;
  integrationDependencies?: string | null;
  commercialFeasibility?: OpportunityFeasibility;
  procurementStatus?: OpportunityProcurementStatus;
  ownerSubject: string;
  nextAction?: string | null;
  nextActionDueDate?: Date | null;
  actorSubject: string;
  isSynthetic?: boolean;
}

export interface UpdateBusinessOpportunityInput {
  id: string;
  title?: string;
  operationalProblem?: string;
  supportingEvidenceJson?: Prisma.InputJsonValue | null;
  existingTechSummary?: string | null;
  proposedIntervention?: string;
  targetProductCode?: string;
  potentialSponsor?: string | null;
  estimatedEffort?: OpportunityEffort;
  dataAvailability?: OpportunityDataAvailability;
  integrationDependencies?: string | null;
  commercialFeasibility?: OpportunityFeasibility;
  procurementStatus?: OpportunityProcurementStatus;
  stage?: OpportunityStage;
  ownerSubject?: string;
  nextAction?: string | null;
  nextActionDueDate?: Date | null;
  activityNote?: string | null;
  actorSubject: string;
}

export interface RecordOpportunityAssessmentInput {
  opportunityId: string;
  assessedBy: string;
  commercialScoreNote: string;
  riskSummary: string;
  goNoGoRecommendation: OpportunityRecommendation;
  recommendedNextSteps: string;
}

/**
 * Repository for internal Splitz Smart Solutions commercial opportunity management (`control.business_opportunity`).
 * Strictly isolated from customer-facing municipal tenants (Phase 2 §17 & §20).
 */
export class OpportunityRepository {
  constructor(private readonly db: PlatformClient) {}

  async createOpportunity(input: CreateBusinessOpportunityInput) {
    const initialHistory: OpportunityActivityEntry[] = [
      {
        at: new Date().toISOString(),
        actor: input.actorSubject,
        action: 'opportunity.created',
        toStage: OpportunityStage.identified,
        note: `Created targeting M360 module "${input.targetProductCode}".`,
      },
    ];

    return this.db.businessOpportunity.create({
      data: {
        code: input.code.trim().toUpperCase(),
        demarcationCode: input.demarcationCode.trim().toUpperCase(),
        title: input.title.trim(),
        operationalProblem: input.operationalProblem.trim(),
        ...(input.supportingEvidenceJson !== undefined && input.supportingEvidenceJson !== null
          ? { supportingEvidenceJson: input.supportingEvidenceJson }
          : {}),
        existingTechSummary: input.existingTechSummary?.trim() ?? null,
        proposedIntervention: input.proposedIntervention.trim(),
        targetProductCode: input.targetProductCode.trim().toLowerCase(),
        potentialSponsor: input.potentialSponsor?.trim() ?? null,
        estimatedEffort: input.estimatedEffort ?? OpportunityEffort.medium,
        dataAvailability: input.dataAvailability ?? OpportunityDataAvailability.public_only,
        integrationDependencies: input.integrationDependencies?.trim() ?? null,
        commercialFeasibility: input.commercialFeasibility ?? OpportunityFeasibility.unassessed,
        procurementStatus: input.procurementStatus ?? OpportunityProcurementStatus.no_active_tender,
        stage: OpportunityStage.identified,
        ownerSubject: input.ownerSubject.trim(),
        nextAction: input.nextAction?.trim() ?? null,
        nextActionDueDate: input.nextActionDueDate ?? null,
        activityHistoryJson: initialHistory as unknown as Prisma.InputJsonValue,
        isSynthetic: input.isSynthetic ?? false,
      },
      include: { assessments: { orderBy: { assessedAt: 'desc' } } },
    });
  }

  async updateOpportunity(input: UpdateBusinessOpportunityInput) {
    const existing = await this.db.businessOpportunity.findUnique({ where: { id: input.id } });
    if (!existing) throw new Error(`Business opportunity "${input.id}" not found.`);

    const history = Array.isArray(existing.activityHistoryJson)
      ? ([...existing.activityHistoryJson] as unknown as OpportunityActivityEntry[])
      : [];

    if (input.stage !== undefined && input.stage !== existing.stage) {
      const allowed = ALLOWED_OPPORTUNITY_TRANSITIONS[existing.stage];
      if (!allowed.includes(input.stage)) {
        throw new Error(
          `Invalid opportunity stage transition from "${existing.stage}" to "${input.stage}". Allowed: ${allowed.join(', ')}.`,
        );
      }
      history.push({
        at: new Date().toISOString(),
        actor: input.actorSubject,
        action: 'opportunity.stage_changed',
        fromStage: existing.stage,
        toStage: input.stage,
        ...(input.activityNote?.trim() ? { note: input.activityNote.trim() } : {}),
      });
    } else if (input.activityNote?.trim()) {
      history.push({
        at: new Date().toISOString(),
        actor: input.actorSubject,
        action: 'opportunity.updated',
        note: input.activityNote.trim(),
      });
    }

    return this.db.businessOpportunity.update({
      where: { id: input.id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.operationalProblem !== undefined
          ? { operationalProblem: input.operationalProblem.trim() }
          : {}),
        ...(input.supportingEvidenceJson !== undefined && input.supportingEvidenceJson !== null
          ? { supportingEvidenceJson: input.supportingEvidenceJson }
          : {}),
        ...(input.existingTechSummary !== undefined
          ? { existingTechSummary: input.existingTechSummary?.trim() ?? null }
          : {}),
        ...(input.proposedIntervention !== undefined
          ? { proposedIntervention: input.proposedIntervention.trim() }
          : {}),
        ...(input.targetProductCode !== undefined
          ? { targetProductCode: input.targetProductCode.trim().toLowerCase() }
          : {}),
        ...(input.potentialSponsor !== undefined
          ? { potentialSponsor: input.potentialSponsor?.trim() ?? null }
          : {}),
        ...(input.estimatedEffort !== undefined ? { estimatedEffort: input.estimatedEffort } : {}),
        ...(input.dataAvailability !== undefined ? { dataAvailability: input.dataAvailability } : {}),
        ...(input.integrationDependencies !== undefined
          ? { integrationDependencies: input.integrationDependencies?.trim() ?? null }
          : {}),
        ...(input.commercialFeasibility !== undefined
          ? { commercialFeasibility: input.commercialFeasibility }
          : {}),
        ...(input.procurementStatus !== undefined ? { procurementStatus: input.procurementStatus } : {}),
        ...(input.stage !== undefined ? { stage: input.stage } : {}),
        ...(input.ownerSubject !== undefined ? { ownerSubject: input.ownerSubject.trim() } : {}),
        ...(input.nextAction !== undefined ? { nextAction: input.nextAction?.trim() ?? null } : {}),
        ...(input.nextActionDueDate !== undefined ? { nextActionDueDate: input.nextActionDueDate } : {}),
        activityHistoryJson: history as unknown as Prisma.InputJsonValue,
      },
      include: { assessments: { orderBy: { assessedAt: 'desc' } } },
    });
  }

  async recordAssessment(input: RecordOpportunityAssessmentInput) {
    const existing = await this.db.businessOpportunity.findUnique({ where: { id: input.opportunityId } });
    if (!existing) throw new Error(`Business opportunity "${input.opportunityId}" not found.`);

    const history = Array.isArray(existing.activityHistoryJson)
      ? ([...existing.activityHistoryJson] as unknown as OpportunityActivityEntry[])
      : [];
    history.push({
      at: new Date().toISOString(),
      actor: input.assessedBy,
      action: 'opportunity.assessed',
      note: `Recommendation: ${input.goNoGoRecommendation}`,
    });

    return this.db.$transaction(async (tx) => {
      const assessment = await tx.opportunityAssessment.create({
        data: {
          opportunityId: input.opportunityId,
          assessedBy: input.assessedBy,
          commercialScoreNote: input.commercialScoreNote.trim(),
          riskSummary: input.riskSummary.trim(),
          goNoGoRecommendation: input.goNoGoRecommendation,
          recommendedNextSteps: input.recommendedNextSteps.trim(),
        },
      });
      await tx.businessOpportunity.update({
        where: { id: input.opportunityId },
        data: { activityHistoryJson: history as unknown as Prisma.InputJsonValue },
      });
      return assessment;
    });
  }

  async listOpportunities(options: {
    demarcationCode?: string | null;
    stage?: OpportunityStage | null;
    targetProductCode?: string | null;
    ownerSubject?: string | null;
    includeSynthetic?: boolean;
    first?: number;
    afterId?: string | null;
  }) {
    const take = Math.min(Math.max(options.first ?? 25, 1), 100);
    const where: Prisma.BusinessOpportunityWhereInput = {};
    if (options.demarcationCode) where.demarcationCode = options.demarcationCode.trim().toUpperCase();
    if (options.stage) where.stage = options.stage;
    if (options.targetProductCode) where.targetProductCode = options.targetProductCode.trim().toLowerCase();
    if (options.ownerSubject) where.ownerSubject = options.ownerSubject.trim();
    if (!options.includeSynthetic) where.isSynthetic = false;

    const rows = await this.db.businessOpportunity.findMany({
      where,
      include: { assessments: { orderBy: { assessedAt: 'desc' } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      ...(options.afterId ? { cursor: { id: options.afterId }, skip: 1 } : {}),
      take: take + 1,
    });
    const hasNextPage = rows.length > take;
    return { items: hasNextPage ? rows.slice(0, take) : rows, hasNextPage };
  }

  async findOpportunityById(id: string) {
    return this.db.businessOpportunity.findUnique({
      where: { id },
      include: { assessments: { orderBy: { assessedAt: 'desc' } } },
    });
  }
}
