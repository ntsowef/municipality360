import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  OutboxRepository,
  SlaCategory,
  SlaEscalationRepository,
  WorkflowOptimisticConcurrencyError,
  WorkflowRepository,
  WorkflowTransitionDeniedError,
  type WorkflowDefinitionWithVersions,
  type WorkflowInstanceWithDetails,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectWorkflowTransition } from '@m360/telemetry';
import { getAvailableWorkflowTransitions, workflowDefinitionConfigSchema } from '@m360/workflow-engine';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  CreateWorkflowDefinitionInput,
  ExecuteWorkflowTransitionInput,
  StartWorkflowInstanceInput,
  WorkflowDefinitionsArgs,
  WorkflowDefinitionType,
  WorkflowInstancesArgs,
  WorkflowInstanceType,
} from './connect-sprint5.types.js';

function mapDefinition(def: WorkflowDefinitionWithVersions): WorkflowDefinitionType {
  return {
    id: def.id,
    code: def.code,
    name: def.name,
    description: def.description,
    entityType: def.entityType,
    department: def.department,
    isActive: def.isActive,
    version: def.version,
    isSynthetic: def.isSynthetic,
    createdAt: def.createdAt,
    updatedAt: def.updatedAt,
    versions: def.versions.map((v) => ({
      id: v.id,
      workflowDefinitionId: v.workflowDefinitionId,
      versionNumber: v.versionNumber,
      status: v.status,
      configSha256: v.configSha256,
      configJson: v.configJson,
      effectiveFrom: v.effectiveFrom,
      effectiveTo: v.effectiveTo,
      publishedBy: v.publishedBy,
      publishedAt: v.publishedAt,
      states: v.states.map((s) => ({
        id: s.id,
        stateCode: s.stateCode,
        displayName: s.displayName,
        description: s.description,
        isInitial: s.isInitial,
        isTerminal: s.isTerminal,
        slaPause: s.slaPause,
        timeoutHours: s.timeoutHours,
        sortOrder: s.sortOrder,
      })),
      transitions: v.transitions.map((t) => ({
        id: t.id,
        actionCode: t.actionCode,
        displayName: t.displayName,
        fromStateCode: t.fromStateCode,
        toStateCode: t.toStateCode,
        requiredRoles: t.requiredRoles,
        requiresApproval: t.requiresApproval,
        requiresEvidence: t.requiresEvidence,
        enforceSegregationOfDuties: t.enforceSegregationOfDuties,
        requiredFields: t.requiredFields,
        autoAssignGroup: t.autoAssignGroup,
        description: t.description,
      })),
    })),
  };
}

function mapInstance(
  inst: WorkflowInstanceWithDetails,
  actorSubject: string,
  actorRoles: readonly string[],
): WorkflowInstanceType {
  const parsed = workflowDefinitionConfigSchema.safeParse(inst.wfVersion.configJson);
  const available = parsed.success
    ? getAvailableWorkflowTransitions({
        config: parsed.data,
        currentStateCode: inst.currentStateCode,
        actorSubject,
        actorRoles,
        assignedTo: inst.assignedTo,
        priorActors: inst.priorActors,
      }).map((t) => t.actionCode)
    : [];

  return {
    id: inst.id,
    workflowDefinitionId: inst.workflowDefinitionId,
    workflowCode: inst.definition.code,
    workflowName: inst.definition.name,
    workflowVersionId: inst.workflowVersionId,
    pinnedVersionNumber: inst.wfVersion.versionNumber,
    entityType: inst.entityType,
    entityId: inst.entityId,
    entityRef: inst.entityRef,
    currentStateCode: inst.currentStateCode,
    status: inst.status,
    assignedTo: inst.assignedTo,
    assignmentGroup: inst.assignmentGroup,
    priorActors: inst.priorActors,
    availableActions: available,
    stateEnteredAt: inst.stateEnteredAt,
    stateTimeoutAt: inst.stateTimeoutAt,
    startedBy: inst.startedBy,
    startedAt: inst.startedAt,
    completedAt: inst.completedAt,
    version: inst.version,
    isSynthetic: inst.isSynthetic,
    history: inst.history.map((h) => ({
      id: h.id,
      fromStateCode: h.fromStateCode,
      toStateCode: h.toStateCode,
      actionCode: h.actionCode,
      actorSubject: h.actorSubject,
      actorRoles: h.actorRoles,
      approvedBy: h.approvedBy,
      evidenceRefs: h.evidenceRefs,
      note: h.note,
      transitionedAt: h.transitionedAt,
    })),
  };
}

/**
 * Application service for versioned state-machine workflows (Phase 3 §18).
 * Enforces CASL, optimistic concurrency, SoD, SLA pause/resume synchronisation,
 * SHA-256 audit logging, and outbox event publication inside one `TenantTx`.
 */
@Injectable()
export class WorkflowService {
  private readonly wfRepo = new WorkflowRepository();
  private readonly slaRepo = new SlaEscalationRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async listDefinitions(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: WorkflowDefinitionsArgs,
  ): Promise<Connection<WorkflowDefinitionType>> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to view workflow definitions.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.wfRepo.listDefinitions(tx, {
        ...(args.entityType ? { entityType: args.entityType } : {}),
        ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
        limit: args.first,
        afterId,
      }),
    );

    const edges = items.map((d) => ({ cursor: encodeCursor(d.id), node: mapDefinition(d) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async createDefinition(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CreateWorkflowDefinitionInput,
    correlationId: string,
  ): Promise<WorkflowDefinitionType> {
    if (!ability.can('manage', 'SourceSystem')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to manage workflow definitions.');
    }

    const parsed = workflowDefinitionConfigSchema.safeParse({
      ...input.configJson,
      entityType: input.entityType,
    });
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw m360Error(M360ErrorCode.BadUserInput, `Invalid workflow state-machine configuration: ${msg}`);
    }

    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      const def = await this.wfRepo.createOrVersionDefinition(tx, {
        code: input.code.trim(),
        name: input.name.trim(),
        description: input.description?.trim() ?? null,
        entityType: input.entityType,
        department: input.department?.trim() ?? null,
        config: parsed.data,
        activateImmediately: input.activateImmediately ?? true,
        createdBy: principal.subject,
        isSynthetic: tenant.isDemo,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.workflow_definition.configured',
        objectType: 'workflow_definition',
        objectId: def.id,
        diff: {
          code: def.code,
          version: def.version,
          entityType: def.entityType,
          latestVersionNumber: def.versions[0]?.versionNumber ?? 1,
        },
        correlationId,
      });

      return def;
    });

    return mapDefinition(saved);
  }

  async listInstances(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: WorkflowInstancesArgs,
  ): Promise<Connection<WorkflowInstanceType>> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to view workflow instances.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.wfRepo.listInstances(tx, {
        ...(args.entityType ? { entityType: args.entityType } : {}),
        ...(args.entityId ? { entityId: args.entityId } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(args.assignedTo ? { assignedTo: args.assignedTo } : {}),
        limit: args.first,
        afterId,
      }),
    );

    const edges = items.map((inst) => ({
      cursor: encodeCursor(inst.id),
      node: mapInstance(inst, principal.subject, principal.roles),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async startInstance(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: StartWorkflowInstanceInput,
    correlationId: string,
  ): Promise<WorkflowInstanceType> {
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to start workflow instances.');
    }

    try {
      const started = await this.tenancy.runInTenant(tenant, async (tx) => {
        const inst = await this.wfRepo.startInstance(tx, {
          workflowDefinitionId: input.workflowDefinitionId,
          entityType: input.entityType,
          entityId: input.entityId,
          entityRef: input.entityRef.trim(),
          assignedTo: input.assignedTo?.trim() ?? null,
          assignmentGroup: input.assignmentGroup?.trim() ?? null,
          startedBy: principal.subject,
          isSynthetic: tenant.isDemo,
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.workflow_instance.started',
          objectType: 'workflow_instance',
          objectId: inst.id,
          diff: {
            workflowCode: inst.definition.code,
            pinnedVersionNumber: inst.wfVersion.versionNumber,
            entityType: inst.entityType,
            entityId: inst.entityId,
            currentStateCode: inst.currentStateCode,
          },
          correlationId,
        });

        return inst;
      });

      return mapInstance(started, principal.subject, principal.roles);
    } catch (err) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        err instanceof Error ? err.message : 'Unable to start workflow instance.',
      );
    }
  }

  async executeTransition(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ExecuteWorkflowTransitionInput,
    correlationId: string,
  ): Promise<WorkflowInstanceType> {
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to execute workflow transitions.');
    }

    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const { instance, evaluation } = await this.wfRepo.executeTransition(tx, {
          workflowInstanceId: input.workflowInstanceId,
          actionCode: input.actionCode,
          expectedVersion: input.expectedVersion,
          actorSubject: principal.subject,
          actorRoles: [...principal.roles],
          note: input.note?.trim() ?? null,
          assigneeSubject: input.assigneeSubject?.trim() ?? null,
          evidenceRefs: input.evidenceRefs ?? [],
          approvalConfirmed: input.approvalConfirmed ?? false,
          approvedBy: input.approvedBy?.trim() ?? (input.approvalConfirmed ? principal.subject : null),
        });

        // Synchronise linked exception SLA clock pause/resume state automatically
        if (instance.entityType === 'exception') {
          const linkedClock = await this.slaRepo.findClockByEntity(
            tx,
            SlaCategory.exception_resolution,
            'exception',
            instance.entityId,
          );
          if (linkedClock) {
            if (evaluation.slaShouldPause && !linkedClock.pausedAt && !linkedClock.resolvedAt) {
              await this.slaRepo.pauseClock(tx, {
                clockId: linkedClock.id,
                actorSubject: principal.subject,
                reason: `Workflow entered pause state '${instance.currentStateCode}'`,
              });
            } else if (!evaluation.slaShouldPause && linkedClock.pausedAt) {
              await this.slaRepo.resumeClock(tx, {
                clockId: linkedClock.id,
                actorSubject: principal.subject,
                reason: `Workflow transitioned to '${instance.currentStateCode}'`,
              });
            }
          }
        }

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.workflow_instance.transitioned',
          objectType: 'workflow_instance',
          objectId: instance.id,
          diff: {
            actionCode: input.actionCode,
            currentStateCode: instance.currentStateCode,
            status: instance.status,
            pinnedVersionNumber: instance.wfVersion.versionNumber,
            version: instance.version,
          },
          correlationId,
        });

        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.WORKFLOW_TRANSITIONED,
          correlationId,
          payload: {
            eventVersion: 1,
            workflowInstanceId: instance.id,
            workflowCode: instance.definition.code,
            entityType: instance.entityType,
            entityId: instance.entityId,
            actionCode: input.actionCode,
            currentStateCode: instance.currentStateCode,
            status: instance.status,
          },
        });

        return instance;
      });

      recordConnectWorkflowTransition({
        entityType: updated.entityType,
        actionCode: input.actionCode,
        outcome: 'completed',
      });
      return mapInstance(updated, principal.subject, principal.roles);
    } catch (err) {
      recordConnectWorkflowTransition({
        entityType: 'workflow_instance',
        actionCode: input.actionCode,
        outcome: 'denied',
      });
      if (err instanceof WorkflowOptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      if (err instanceof WorkflowTransitionDeniedError) {
        throw m360Error(
          err.isAuthorisationOrSod ? M360ErrorCode.Forbidden : M360ErrorCode.Conflict,
          err.message,
        );
      }
      const msg = err instanceof Error ? err.message : 'Workflow transition failed.';
      if (msg.includes('not found')) {
        throw m360Error(M360ErrorCode.NotFound, msg);
      }
      throw m360Error(M360ErrorCode.BadUserInput, msg);
    }
  }
}
