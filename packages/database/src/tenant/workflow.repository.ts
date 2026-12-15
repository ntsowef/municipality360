import {
  computeWorkflowConfigHash,
  evaluateWorkflowTransition,
  workflowDefinitionConfigSchema,
  type EvaluateWorkflowTransitionResult,
  type WorkflowDefinitionConfig,
} from '@m360/workflow-engine';

import type {
  Prisma as TenantPrisma,
  WorkflowDefinition,
  WorkflowExecutionHistory,
  WorkflowInstance,
  WorkflowState,
  WorkflowTransition,
  WorkflowVersion,
} from '../generated/tenant-prisma/client.js';
import {
  WorkflowEntityType,
  WorkflowInstanceStatus,
  WorkflowVersionStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type WorkflowVersionWithGraph = WorkflowVersion & {
  states: WorkflowState[];
  transitions: WorkflowTransition[];
};

export type WorkflowDefinitionWithVersions = WorkflowDefinition & {
  versions: WorkflowVersionWithGraph[];
};

export type WorkflowInstanceWithDetails = WorkflowInstance & {
  definition: WorkflowDefinition;
  wfVersion: WorkflowVersionWithGraph;
  history: WorkflowExecutionHistory[];
};

export interface CreateWorkflowDefinitionInput {
  code: string;
  name: string;
  description?: string | null;
  entityType: WorkflowEntityType;
  department?: string | null;
  config: WorkflowDefinitionConfig;
  activateImmediately: boolean;
  createdBy: string;
  isSynthetic?: boolean;
}

export interface StartWorkflowInstanceInput {
  workflowDefinitionId: string;
  entityType: WorkflowEntityType;
  entityId: string;
  entityRef: string;
  assignedTo?: string | null;
  assignmentGroup?: string | null;
  startedBy: string;
  isSynthetic?: boolean;
}

export interface ExecuteWorkflowTransitionInput {
  workflowInstanceId: string;
  actionCode: string;
  expectedVersion: number;
  actorSubject: string;
  actorRoles: string[];
  note?: string | null;
  assigneeSubject?: string | null;
  evidenceRefs?: string[];
  approvalConfirmed?: boolean;
  approvedBy?: string | null;
  payloadFields?: Record<string, unknown>;
}

export class WorkflowOptimisticConcurrencyError extends Error {
  constructor(expected: number, actual: number) {
    super(`Workflow instance version conflict (expected ${expected}, current ${actual}).`);
    this.name = 'WorkflowOptimisticConcurrencyError';
  }
}

export class WorkflowTransitionDeniedError extends Error {
  constructor(
    message: string,
    public readonly evaluation: EvaluateWorkflowTransitionResult,
    public readonly isAuthorisationOrSod: boolean,
  ) {
    super(message);
    this.name = 'WorkflowTransitionDeniedError';
  }
}

/**
 * Tenant-scoped repository for versioned state-machine workflows (Phase 3 §18).
 * Enforces version pinning on active instances, backend guard evaluation, SoD,
 * optimistic concurrency, and append-only execution history. Strictly `TenantTx`-only.
 */
export class WorkflowRepository {
  async listDefinitions(
    tx: TenantTx,
    opts: {
      entityType?: WorkflowEntityType;
      isActive?: boolean;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: WorkflowDefinitionWithVersions[]; hasNextPage: boolean }> {
    const rows = await tx.db.workflowDefinition.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.entityType ? { entityType: opts.entityType } : {}),
        ...(opts.isActive !== undefined ? { isActive: opts.isActive } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
      },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 5,
          include: {
            states: { orderBy: { sortOrder: 'asc' } },
            transitions: { orderBy: [{ fromStateCode: 'asc' }, { actionCode: 'asc' }] },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findDefinitionById(tx: TenantTx, id: string): Promise<WorkflowDefinitionWithVersions | null> {
    return tx.db.workflowDefinition.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            states: { orderBy: { sortOrder: 'asc' } },
            transitions: { orderBy: [{ fromStateCode: 'asc' }, { actionCode: 'asc' }] },
          },
        },
      },
    });
  }

  async findActiveDefinitionByCode(
    tx: TenantTx,
    code: string,
  ): Promise<WorkflowDefinitionWithVersions | null> {
    return tx.db.workflowDefinition.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code } },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            states: { orderBy: { sortOrder: 'asc' } },
            transitions: { orderBy: [{ fromStateCode: 'asc' }, { actionCode: 'asc' }] },
          },
        },
      },
    });
  }

  /**
   * Creates a new workflow definition or publishes a new immutable version on an existing code.
   * Existing `WorkflowInstance` rows remain pinned to their original `workflowVersionId`.
   */
  async createOrVersionDefinition(
    tx: TenantTx,
    input: CreateWorkflowDefinitionInput,
  ): Promise<WorkflowDefinitionWithVersions> {
    const validatedConfig = workflowDefinitionConfigSchema.parse(input.config);
    const configSha256 = computeWorkflowConfigHash(validatedConfig);
    const now = new Date();
    const isSynthetic = input.isSynthetic ?? false;

    const existing = await tx.db.workflowDefinition.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });

    let defId: string;
    let nextVersionNumber = 1;

    if (existing) {
      defId = existing.id;
      nextVersionNumber = (existing.versions[0]?.versionNumber ?? 0) + 1;
      await tx.db.workflowDefinition.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          name: input.name,
          description: input.description ?? existing.description,
          department: input.department ?? existing.department,
          version: { increment: 1 },
        },
      });
      if (input.activateImmediately) {
        await tx.db.workflowVersion.updateMany({
          where: {
            municipalityId: tx.tenantId,
            workflowDefinitionId: existing.id,
            status: WorkflowVersionStatus.active,
          },
          data: { status: WorkflowVersionStatus.deprecated, effectiveTo: now },
        });
      }
    } else {
      const created = await tx.db.workflowDefinition.create({
        data: {
          municipalityId: tx.tenantId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          entityType: input.entityType,
          department: input.department ?? null,
          isActive: true,
          isSynthetic,
          createdBy: input.createdBy,
        },
      });
      defId = created.id;
    }

    const ver = await tx.db.workflowVersion.create({
      data: {
        municipalityId: tx.tenantId,
        workflowDefinitionId: defId,
        versionNumber: nextVersionNumber,
        status: input.activateImmediately ? WorkflowVersionStatus.active : WorkflowVersionStatus.draft,
        configJson: validatedConfig,
        configSha256,
        effectiveFrom: now,
        publishedBy: input.activateImmediately ? input.createdBy : null,
        publishedAt: input.activateImmediately ? now : null,
        createdBy: input.createdBy,
        isSynthetic,
      },
    });

    await tx.db.workflowState.createMany({
      data: validatedConfig.states.map((s) => ({
        municipalityId: tx.tenantId,
        workflowVersionId: ver.id,
        stateCode: s.stateCode,
        displayName: s.displayName,
        description: s.description ?? null,
        isInitial: s.isInitial,
        isTerminal: s.isTerminal,
        slaPause: s.slaPause,
        timeoutHours: s.timeoutHours ?? null,
        sortOrder: s.sortOrder,
        isSynthetic,
      })),
    });

    await tx.db.workflowTransition.createMany({
      data: validatedConfig.transitions.map((t) => ({
        municipalityId: tx.tenantId,
        workflowVersionId: ver.id,
        actionCode: t.actionCode,
        displayName: t.displayName,
        fromStateCode: t.fromStateCode,
        toStateCode: t.toStateCode,
        requiredRoles: t.requiredRoles,
        requiresApproval: t.requiresApproval,
        requiresEvidence: t.requiresEvidence,
        enforceSegregationOfDuties: t.enforceSegregationOfDuties,
        requiredFields: t.requiredFields,
        autoAssignGroup: t.autoAssignGroup ?? null,
        description: t.description ?? null,
        isSynthetic,
      })),
    });

    const loaded = await this.findDefinitionById(tx, defId);
    if (!loaded) {
      throw new Error('Failed to reload created WorkflowDefinition.');
    }
    return loaded;
  }

  async listInstances(
    tx: TenantTx,
    opts: {
      entityType?: WorkflowEntityType;
      entityId?: string;
      status?: WorkflowInstanceStatus;
      assignedTo?: string;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: WorkflowInstanceWithDetails[]; hasNextPage: boolean }> {
    const rows = await tx.db.workflowInstance.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.entityType ? { entityType: opts.entityType } : {}),
        ...(opts.entityId ? { entityId: opts.entityId } : {}),
        ...(opts.status ? { status: opts.status } : {}),
        ...(opts.assignedTo ? { assignedTo: opts.assignedTo } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
      },
      include: {
        definition: true,
        wfVersion: {
          include: {
            states: { orderBy: { sortOrder: 'asc' } },
            transitions: { orderBy: [{ fromStateCode: 'asc' }, { actionCode: 'asc' }] },
          },
        },
        history: { orderBy: { transitionedAt: 'asc' }, take: 50 },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findInstanceById(tx: TenantTx, id: string): Promise<WorkflowInstanceWithDetails | null> {
    return tx.db.workflowInstance.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        definition: true,
        wfVersion: {
          include: {
            states: { orderBy: { sortOrder: 'asc' } },
            transitions: { orderBy: [{ fromStateCode: 'asc' }, { actionCode: 'asc' }] },
          },
        },
        history: { orderBy: { transitionedAt: 'asc' }, take: 100 },
      },
    });
  }

  /**
   * Starts (or idempotently returns an existing) workflow instance pinned to the definition's
   * currently active `WorkflowVersion`.
   */
  async startInstance(tx: TenantTx, input: StartWorkflowInstanceInput): Promise<WorkflowInstanceWithDetails> {
    const existing = await tx.db.workflowInstance.findUnique({
      where: {
        municipalityId_entityType_entityId_workflowDefinitionId: {
          municipalityId: tx.tenantId,
          entityType: input.entityType,
          entityId: input.entityId,
          workflowDefinitionId: input.workflowDefinitionId,
        },
      },
    });
    if (existing) {
      const full = await this.findInstanceById(tx, existing.id);
      if (full) return full;
    }

    const def = await this.findDefinitionById(tx, input.workflowDefinitionId);
    if (!def || !def.isActive) {
      throw new Error('Workflow definition not found or inactive.');
    }
    const activeVer = def.versions.find((v) => v.status === WorkflowVersionStatus.active);
    if (!activeVer) {
      throw new Error(`Workflow definition '${def.code}' has no active version.`);
    }
    const initialState = activeVer.states.find((s) => s.isInitial);
    if (!initialState) {
      throw new Error(`Workflow version v${activeVer.versionNumber} has no initial state.`);
    }

    const now = new Date();
    const timeoutAt =
      initialState.timeoutHours !== null
        ? new Date(now.getTime() + initialState.timeoutHours * 3_600_000)
        : null;
    const isSynthetic = input.isSynthetic ?? def.isSynthetic;

    const created = await tx.db.workflowInstance.create({
      data: {
        municipalityId: tx.tenantId,
        workflowDefinitionId: def.id,
        workflowVersionId: activeVer.id,
        entityType: input.entityType,
        entityId: input.entityId,
        entityRef: input.entityRef,
        currentStateCode: initialState.stateCode,
        status: initialState.slaPause ? WorkflowInstanceStatus.paused : WorkflowInstanceStatus.active,
        assignedTo: input.assignedTo ?? null,
        assignmentGroup: input.assignmentGroup ?? null,
        priorActors: [],
        stateEnteredAt: now,
        stateTimeoutAt: timeoutAt,
        startedBy: input.startedBy,
        startedAt: now,
        isSynthetic,
      },
    });

    await tx.db.workflowExecutionHistory.create({
      data: {
        municipalityId: tx.tenantId,
        workflowInstanceId: created.id,
        fromStateCode: null,
        toStateCode: initialState.stateCode,
        actionCode: 'workflow_started',
        actorSubject: input.startedBy,
        actorRoles: [],
        evidenceRefs: [],
        note: `Started workflow '${def.code}' pinned to v${activeVer.versionNumber}`,
        transitionedAt: now,
        isSynthetic,
      },
    });

    const loaded = await this.findInstanceById(tx, created.id);
    if (!loaded) {
      throw new Error('Failed to reload started WorkflowInstance.');
    }
    return loaded;
  }

  /**
   * Executes a backend-validated workflow state transition against the instance's pinned version,
   * checking optimistic concurrency (`expectedVersion`), role/approval/evidence/SoD guards, and
   * recording an immutable `WorkflowExecutionHistory` entry.
   */
  async executeTransition(
    tx: TenantTx,
    input: ExecuteWorkflowTransitionInput,
  ): Promise<{
    instance: WorkflowInstanceWithDetails;
    evaluation: EvaluateWorkflowTransitionResult;
  }> {
    const existing = await this.findInstanceById(tx, input.workflowInstanceId);
    if (!existing) {
      throw new Error('Workflow instance not found.');
    }

    if (existing.version !== input.expectedVersion) {
      throw new WorkflowOptimisticConcurrencyError(input.expectedVersion, existing.version);
    }

    const parsedConfig = workflowDefinitionConfigSchema.parse(existing.wfVersion.configJson);

    const payloadFields: Record<string, unknown> = {
      ...(input.payloadFields ?? {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.assigneeSubject !== undefined ? { assigneeSubject: input.assigneeSubject } : {}),
    };

    const evaluation = evaluateWorkflowTransition({
      config: parsedConfig,
      currentStateCode: existing.currentStateCode,
      actionCode: input.actionCode,
      actorSubject: input.actorSubject,
      actorRoles: input.actorRoles,
      assignedTo: existing.assignedTo,
      priorActors: existing.priorActors,
      evidenceRefs: input.evidenceRefs ?? [],
      approvalConfirmed: input.approvalConfirmed ?? false,
      approvedBy: input.approvedBy ?? null,
      payloadFields,
    });

    if (!evaluation.allowed || !evaluation.nextStateCode) {
      const isAuthOrSod = evaluation.violations.some(
        (v) => v.code === 'ROLE_NOT_AUTHORISED' || v.code === 'SEGREGATION_OF_DUTIES',
      );
      const summary = evaluation.violations.map((v) => v.message).join(' | ');
      throw new WorkflowTransitionDeniedError(summary, evaluation, isAuthOrSod);
    }

    const now = new Date();
    const nextStatus = evaluation.nextStateIsTerminal
      ? evaluation.nextStateCode === 'cancelled'
        ? WorkflowInstanceStatus.cancelled
        : WorkflowInstanceStatus.completed
      : evaluation.slaShouldPause
        ? WorkflowInstanceStatus.paused
        : WorkflowInstanceStatus.active;

    const updatedActors = Array.from(new Set([...existing.priorActors, input.actorSubject]));
    const nextTimeoutAt =
      evaluation.timeoutHours !== null ? new Date(now.getTime() + evaluation.timeoutHours * 3_600_000) : null;

    await tx.db.workflowInstance.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        currentStateCode: evaluation.nextStateCode,
        status: nextStatus,
        ...(input.assigneeSubject ? { assignedTo: input.assigneeSubject } : {}),
        ...(evaluation.autoAssignGroup ? { assignmentGroup: evaluation.autoAssignGroup } : {}),
        priorActors: updatedActors,
        stateEnteredAt: now,
        stateTimeoutAt: nextTimeoutAt,
        completedAt: evaluation.nextStateIsTerminal ? now : null,
        version: { increment: 1 },
      },
    });

    const metaJson: TenantPrisma.InputJsonValue = {
      workflowVersionNumber: existing.wfVersion.versionNumber,
      slaShouldPause: evaluation.slaShouldPause,
      approvalConfirmed: input.approvalConfirmed ?? false,
    };

    await tx.db.workflowExecutionHistory.create({
      data: {
        municipalityId: tx.tenantId,
        workflowInstanceId: existing.id,
        fromStateCode: existing.currentStateCode,
        toStateCode: evaluation.nextStateCode,
        actionCode: input.actionCode,
        actorSubject: input.actorSubject,
        actorRoles: input.actorRoles,
        approvedBy: input.approvedBy ?? null,
        evidenceRefs: input.evidenceRefs ?? [],
        note: input.note ?? null,
        metadataJson: metaJson,
        transitionedAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    const reloaded = await this.findInstanceById(tx, existing.id);
    if (!reloaded) {
      throw new Error('Failed to reload transitioned WorkflowInstance.');
    }

    return { instance: reloaded, evaluation };
  }
}
