import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  ExceptionRepository,
  OutboxRepository,
  type ExceptionStatusHistory,
  type ExceptionWithDetails,
} from '@m360/database';
import { assertSegregatedActors, SegregationOfDutiesError, type AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectExceptionEvent } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AddInvestigationNoteInput,
  AssignExceptionInput,
  ClassifyFalsePositiveInput,
  ExceptionsArgs,
  ExceptionStatusHistoryEntryType,
  ExceptionSummaryType,
  OperationalExceptionType,
  ReopenExceptionInput,
  ResolveExceptionInput,
  VerifyExceptionInput,
} from './connect-sprint4.types.js';

function mapHistory(h: ExceptionStatusHistory): ExceptionStatusHistoryEntryType {
  return {
    id: h.id,
    fromStatus: h.fromStatus,
    toStatus: h.toStatus,
    changedBy: h.changedBy,
    reason: h.reason,
    changedAt: h.changedAt,
  };
}

function mapException(e: ExceptionWithDetails): OperationalExceptionType {
  return {
    id: e.id,
    exceptionRef: e.exceptionRef,
    fingerprintSha256: e.fingerprintSha256,
    municipalEntity: e.municipalEntity,
    department: e.department,
    category: e.category,
    severity: e.severity,
    priority: e.priority,
    status: e.status,
    sourceSystems: e.sourceSystems,
    relatedRecordRefs: e.relatedRecordRefs,
    reconciliationResultId: e.reconciliationResultId,
    businessRuleId: e.businessRuleId,
    ruleVersionId: e.ruleVersionId,
    ruleCode: e.ruleCode,
    title: e.title,
    summary: e.summary,
    assignedTo: e.assignedTo,
    assignmentGroup: e.assignmentGroup,
    investigationDeadlineAt: e.investigationDeadlineAt,
    requireIndependentVerification: e.requireIndependentVerification,
    verificationStatus: e.verificationStatus,
    recurrenceCount: e.recurrenceCount,
    detectedAt: e.detectedAt,
    lastDetectedAt: e.lastDetectedAt,
    resolvedAt: e.resolvedAt,
    verifiedAt: e.verifiedAt,
    closedAt: e.closedAt,
    isSynthetic: e.isSynthetic,
    version: e.version,
    assignments: e.assignments.map((a) => ({
      id: a.id,
      assignedTo: a.assignedTo,
      assignedBy: a.assignedBy,
      assignmentGroup: a.assignmentGroup,
      previousAssignee: a.previousAssignee,
      assignmentReason: a.assignmentReason,
      assignedAt: a.assignedAt,
    })),
    comments: e.comments.map((c) => ({
      id: c.id,
      authorSubject: c.authorSubject,
      commentType: c.commentType,
      body: c.body,
      createdAt: c.createdAt,
    })),
    resolutions: e.resolutions.map((r) => ({
      id: r.id,
      resolutionReason: r.resolutionReason,
      correctiveAction: r.correctiveAction,
      evidenceRefs: r.evidenceRefs,
      resolvedBy: r.resolvedBy,
      resolvedAt: r.resolvedAt,
      verificationStatus: r.verificationStatus,
      verifiedBy: r.verifiedBy,
      verifiedAt: r.verifiedAt,
      verificationNote: r.verificationNote,
    })),
    evidence: e.evidence.map((ev) => ({
      id: ev.id,
      evidenceType: ev.evidenceType,
      title: ev.title,
      storageKey: ev.storageKey,
      sha256: ev.sha256,
      metadataJson: ev.metadataJson,
      attachedBy: ev.attachedBy,
      attachedAt: ev.attachedAt,
    })),
    statusHistory: e.statusHistory.map(mapHistory),
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

/**
 * Application service for Phase 3 Sprint 4 Exception Management:
 * assignment/reassignment, investigation notes, resolution, separation-of-duties independent
 * verification, reopening, and false-positive/dismissal disposition (AGENTS.md C2, C3, C4).
 */
@Injectable()
export class ExceptionManagementService {
  private readonly exceptionRepo = new ExceptionRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(private readonly tenantContext: TenantContextService) {}

  async listExceptions(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    args: ExceptionsArgs,
  ): Promise<Connection<OperationalExceptionType>> {
    const limit = Math.min(Math.max(args.first, 1), 100);
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor');
    }

    const { items, hasNextPage } = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.exceptionRepo.listExceptions(tx, {
        ...(args.status ? { status: args.status } : {}),
        ...(args.severity ? { severity: args.severity } : {}),
        ...(args.category ? { category: args.category } : {}),
        ...(args.assignedTo ? { assignedTo: args.assignedTo } : {}),
        ...(args.department ? { department: args.department } : {}),
        ...(args.search ? { search: args.search } : {}),
        limit,
        afterId,
      }),
    );

    const edges = items.map((e) => ({ cursor: encodeCursor(e.id), node: mapException(e) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async getException(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    id: string,
  ): Promise<OperationalExceptionType | null> {
    const found = await this.tenantContext.runInTenant(tenant, (tx) => this.exceptionRepo.findById(tx, id));
    return found ? mapException(found) : null;
  }

  async getExceptionHistory(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    exceptionId: string,
  ): Promise<ExceptionStatusHistoryEntryType[]> {
    const rows = await this.tenantContext.runInTenant(tenant, (tx) =>
      this.exceptionRepo.listStatusHistory(tx, exceptionId),
    );
    return rows.map(mapHistory);
  }

  async getSummary(
    tenant: ResolvedTenantContext,
    _ability: AppAbility,
    department?: string,
  ): Promise<ExceptionSummaryType> {
    return this.tenantContext.runInTenant(tenant, (tx) =>
      this.exceptionRepo.getSummary(tx, department ? { department } : undefined),
    );
  }

  async assignOrReassign(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: AssignExceptionInput,
    isReassignment: boolean,
    correlationId: string,
  ): Promise<OperationalExceptionType> {
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      try {
        const res = await this.exceptionRepo.assignOrReassign(tx, {
          exceptionId: input.exceptionId,
          assignedTo: input.assignedTo.trim(),
          assignedBy: principal.subject,
          assignmentGroup: input.assignmentGroup ?? null,
          reason: input.reason ?? null,
          isReassignment,
        });
        if (!res) {
          throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
        }

        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.EXCEPTION_ASSIGNED,
          correlationId,
          payload: {
            eventVersion: 1,
            exceptionId: res.id,
            exceptionRef: res.exceptionRef,
            assignedTo: res.assignedTo,
            isReassignment,
          },
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: isReassignment ? 'connect.exception.reassigned' : 'connect.exception.assigned',
          objectType: 'exception',
          objectId: res.id,
          diff: {
            exceptionRef: res.exceptionRef,
            assignedTo: res.assignedTo,
            status: res.status,
          },
          correlationId,
        });

        return res;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Cannot assign')) {
          throw m360Error(M360ErrorCode.Conflict, err.message);
        }
        throw err;
      }
    });

    return mapException(updated);
  }

  async addInvestigationNote(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: AddInvestigationNoteInput,
    correlationId: string,
  ): Promise<OperationalExceptionType> {
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      try {
        const res = await this.exceptionRepo.addInvestigationNote(tx, {
          exceptionId: input.exceptionId,
          authorSubject: principal.subject,
          body: input.note.trim(),
          moveToUnderInvestigation: input.moveToUnderInvestigation ?? true,
          moveToActionRequired: input.moveToActionRequired ?? false,
        });
        if (!res) {
          throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
        }

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.exception.note_added',
          objectType: 'exception',
          objectId: res.id,
          diff: { exceptionRef: res.exceptionRef, status: res.status },
          correlationId,
        });

        return res;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Invalid exception status')) {
          throw m360Error(M360ErrorCode.Conflict, err.message);
        }
        throw err;
      }
    });

    return mapException(updated);
  }

  async resolveException(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: ResolveExceptionInput,
    correlationId: string,
  ): Promise<OperationalExceptionType> {
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      try {
        const res = await this.exceptionRepo.resolveException(tx, {
          exceptionId: input.exceptionId,
          resolvedBy: principal.subject,
          resolutionReason: input.resolutionReason.trim(),
          correctiveAction: input.correctiveAction.trim(),
          evidenceRefs: input.evidenceRefs ?? [],
        });
        if (!res) {
          throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
        }

        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.EXCEPTION_RESOLVED,
          correlationId,
          payload: {
            eventVersion: 1,
            exceptionId: res.id,
            exceptionRef: res.exceptionRef,
            resolvedBy: principal.subject,
            requireIndependentVerification: res.requireIndependentVerification,
          },
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.exception.resolved',
          objectType: 'exception',
          objectId: res.id,
          diff: {
            exceptionRef: res.exceptionRef,
            resolutionReason: input.resolutionReason.trim(),
            verificationStatus: res.verificationStatus,
          },
          correlationId,
        });

        return res;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Cannot resolve')) {
          throw m360Error(M360ErrorCode.Conflict, err.message);
        }
        throw err;
      }
    });

    recordConnectExceptionEvent({ severity: updated.severity, event: 'resolved' });
    return mapException(updated);
  }

  /**
   * Independent verification of an exception resolution enforcing Separation of Duties
   * (`assertSegregatedActors(resolvedBy, principal.subject)` + DB CHECK constraint).
   */
  async verifyException(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: VerifyExceptionInput,
    correlationId: string,
  ): Promise<OperationalExceptionType> {
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      const current = await this.exceptionRepo.findById(tx, input.exceptionId);
      if (!current) {
        throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
      }

      const latestRes = current.resolutions[0];
      if (latestRes) {
        try {
          assertSegregatedActors(
            latestRes.resolvedBy,
            principal.subject,
            'exception resolution and independent verification',
          );
        } catch (err) {
          if (err instanceof SegregationOfDutiesError) {
            throw m360Error(M360ErrorCode.Forbidden, err.message);
          }
          throw err;
        }
      }

      try {
        const res = await this.exceptionRepo.verifyException(tx, {
          exceptionId: input.exceptionId,
          verifiedBy: principal.subject,
          approved: input.approved ?? true,
          verificationNote: input.verificationNote.trim(),
          closeAfterVerification: input.closeAfterVerification ?? true,
        });
        if (!res) {
          throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
        }

        await this.outboxRepo.publish(tx, {
          topic: DomainEvent.EXCEPTION_VERIFIED,
          correlationId,
          payload: {
            eventVersion: 1,
            exceptionId: res.id,
            exceptionRef: res.exceptionRef,
            verifiedBy: principal.subject,
            approved: input.approved ?? true,
            status: res.status,
          },
        });

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.exception.verified',
          objectType: 'exception',
          objectId: res.id,
          diff: {
            exceptionRef: res.exceptionRef,
            approved: input.approved ?? true,
            status: res.status,
          },
          correlationId,
        });

        return res;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Exception must be')) {
          throw m360Error(M360ErrorCode.Conflict, err.message);
        }
        throw err;
      }
    });

    recordConnectExceptionEvent({
      severity: updated.severity,
      event: updated.status === 'closed' ? 'closed' : 'verified',
    });
    return mapException(updated);
  }

  async reopenException(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: ReopenExceptionInput,
    correlationId: string,
  ): Promise<OperationalExceptionType> {
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      try {
        const res = await this.exceptionRepo.reopenException(tx, {
          exceptionId: input.exceptionId,
          reopenedBy: principal.subject,
          reason: input.reason.trim(),
        });
        if (!res) {
          throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
        }

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.exception.reopened',
          objectType: 'exception',
          objectId: res.id,
          diff: { exceptionRef: res.exceptionRef, reason: input.reason.trim() },
          correlationId,
        });

        return res;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Cannot reopen')) {
          throw m360Error(M360ErrorCode.Conflict, err.message);
        }
        throw err;
      }
    });

    recordConnectExceptionEvent({ severity: updated.severity, event: 'reopened' });
    return mapException(updated);
  }

  async classifyFalsePositive(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    _ability: AppAbility,
    input: ClassifyFalsePositiveInput,
    correlationId: string,
  ): Promise<OperationalExceptionType> {
    const targetStatus = input.dismissWithApproval ? 'dismissed' : 'false_positive';
    const updated = await this.tenantContext.runInTenant(tenant, async (tx) => {
      try {
        const res = await this.exceptionRepo.classifyFalsePositiveOrDismiss(tx, {
          exceptionId: input.exceptionId,
          classifiedBy: principal.subject,
          targetStatus,
          reason: input.reason.trim(),
        });
        if (!res) {
          throw m360Error(M360ErrorCode.NotFound, `Exception ${input.exceptionId} not found`);
        }

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action:
            targetStatus === 'dismissed'
              ? 'connect.exception.dismissed'
              : 'connect.exception.classified_false_positive',
          objectType: 'exception',
          objectId: res.id,
          diff: { exceptionRef: res.exceptionRef, status: res.status, reason: input.reason.trim() },
          correlationId,
        });

        return res;
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Cannot classify')) {
          throw m360Error(M360ErrorCode.Conflict, err.message);
        }
        throw err;
      }
    });

    recordConnectExceptionEvent({ severity: updated.severity, event: 'false_positive' });
    return mapException(updated);
  }
}
