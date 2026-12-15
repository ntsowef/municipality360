import { randomUUID } from 'node:crypto';

import { isAllowedExceptionTransition, shouldSuppressRecurrence } from '@m360/rules-engine';

import type {
  Exception,
  ExceptionAssignment,
  ExceptionComment,
  ExceptionEvidence,
  ExceptionResolution,
  ExceptionStatusHistory,
  Prisma as TenantPrisma,
} from '../generated/tenant-prisma/client.js';
import {
  ExceptionCategory,
  ExceptionPriority,
  ExceptionStatus,
  ExceptionVerificationStatus,
  RuleSeverity,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type ExceptionWithDetails = Exception & {
  assignments: ExceptionAssignment[];
  comments: ExceptionComment[];
  resolutions: ExceptionResolution[];
  evidence: ExceptionEvidence[];
  statusHistory: ExceptionStatusHistory[];
};

export interface UpsertDeduplicatedExceptionInput {
  fingerprintSha256: string;
  suppressionWindowMinutes: number;
  municipalEntity?: string | null;
  department?: string | null;
  category: ExceptionCategory;
  severity: RuleSeverity;
  priority: ExceptionPriority;
  sourceSystems: string[];
  relatedRecordRefs: string[];
  reconciliationResultId?: string | null;
  businessRuleId: string;
  ruleVersionId: string;
  ruleCode: string;
  title: string;
  summary: string;
  assignmentGroup?: string | null;
  investigationDeadlineAt?: Date | null;
  requireIndependentVerification: boolean;
  evidenceMetadataJson: TenantPrisma.InputJsonValue;
  detectedBy: string;
  isSynthetic: boolean;
  now?: Date;
}

export interface UpsertDeduplicatedExceptionOutcome {
  outcome: 'created' | 'deduplicated' | 'suppressed';
  exception: Exception | null;
}

export interface ExceptionSummaryView {
  totalCount: number;
  openCount: number;
  criticalCount: number;
  highCount: number;
  overdueCount: number;
  awaitingVerificationCount: number;
  resolvedCount: number;
  closedCount: number;
  falsePositiveCount: number;
  ageingUnder24h: number;
  ageing24To72h: number;
  ageing3To7d: number;
  ageingOver7d: number;
}

const TERMINAL_STATUSES = new Set<ExceptionStatus>([
  ExceptionStatus.closed,
  ExceptionStatus.false_positive,
  ExceptionStatus.dismissed,
]);

function openKeyFor(status: ExceptionStatus, fingerprintSha256: string): string | null {
  return TERMINAL_STATUSES.has(status) ? null : fingerprintSha256;
}

function generateExceptionRef(ruleCode: string): string {
  const year = new Date().getUTCFullYear();
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const cleanRule = ruleCode
    .replace(/[^A-Z0-9-]/gi, '')
    .slice(0, 12)
    .toUpperCase();
  return `EXC-${year}-${cleanRule}-${suffix}`;
}

/**
 * Tenant-scoped repository for Phase 3 Sprint 4 Exception Management:
 * deterministic fingerprint deduplication, suppression windows, backend-validated lifecycle
 * transitions, separation-of-duties independent verification, and full audit/status history.
 * Strictly `TenantTx`-only (AGENTS.md C2, C3, C4).
 */
export class ExceptionRepository {
  /**
   * Creates or deduplicates an operational exception using its deterministic SHA-256 fingerprint.
   * Guarantees ZERO duplicate open exceptions across repeated evaluations and BullMQ job replays.
   */
  async upsertDeduplicatedException(
    tx: TenantTx,
    input: UpsertDeduplicatedExceptionInput,
  ): Promise<UpsertDeduplicatedExceptionOutcome> {
    const now = input.now ?? new Date();

    // 1. Check for an existing open/active exception matching the deterministic fingerprint
    const existingOpen = await tx.db.exception.findUnique({
      where: {
        municipalityId_openFingerprintKey: {
          municipalityId: tx.tenantId,
          openFingerprintKey: input.fingerprintSha256,
        },
      },
    });

    if (existingOpen) {
      const updated = await tx.db.exception.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existingOpen.id } },
        data: {
          recurrenceCount: { increment: 1 },
          lastDetectedAt: now,
        },
      });
      return { outcome: 'deduplicated', exception: updated };
    }

    // 2. Check suppression window against the most recent closed/dismissed exception with this fingerprint
    if (input.suppressionWindowMinutes > 0) {
      const recentClosed = await tx.db.exception.findFirst({
        where: {
          municipalityId: tx.tenantId,
          fingerprintSha256: input.fingerprintSha256,
          closedAt: { not: null },
        },
        orderBy: { closedAt: 'desc' },
      });

      if (
        recentClosed &&
        shouldSuppressRecurrence({
          lastClosedAt: recentClosed.closedAt,
          suppressionWindowMinutes: input.suppressionWindowMinutes,
          now,
        })
      ) {
        return { outcome: 'suppressed', exception: null };
      }
    }

    // 3. Create net-new exception + initial status history + initial rule evidence
    const created = await tx.db.exception.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionRef: generateExceptionRef(input.ruleCode),
        fingerprintSha256: input.fingerprintSha256,
        openFingerprintKey: input.fingerprintSha256,
        municipalEntity: input.municipalEntity ?? null,
        department: input.department ?? null,
        category: input.category,
        severity: input.severity,
        priority: input.priority,
        status: ExceptionStatus.detected,
        sourceSystems: input.sourceSystems,
        relatedRecordRefs: input.relatedRecordRefs,
        reconciliationResultId: input.reconciliationResultId ?? null,
        businessRuleId: input.businessRuleId,
        ruleVersionId: input.ruleVersionId,
        ruleCode: input.ruleCode,
        title: input.title.slice(0, 240),
        summary: input.summary,
        assignmentGroup: input.assignmentGroup ?? null,
        investigationDeadlineAt: input.investigationDeadlineAt ?? null,
        requireIndependentVerification: input.requireIndependentVerification,
        verificationStatus: input.requireIndependentVerification
          ? ExceptionVerificationStatus.pending
          : ExceptionVerificationStatus.not_required,
        recurrenceCount: 1,
        detectedAt: now,
        lastDetectedAt: now,
        isSynthetic: input.isSynthetic,
      },
    });

    await tx.db.exceptionStatusHistory.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: created.id,
        fromStatus: null,
        toStatus: ExceptionStatus.detected,
        changedBy: input.detectedBy,
        reason: `Detected by rule ${input.ruleCode}`,
        changedAt: now,
        isSynthetic: input.isSynthetic,
      },
    });

    await tx.db.exceptionEvidence.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: created.id,
        evidenceType: 'rule_evaluation_trace',
        title: `Rule ${input.ruleCode} detection evidence`,
        metadataJson: input.evidenceMetadataJson,
        attachedBy: input.detectedBy,
        attachedAt: now,
        isSynthetic: input.isSynthetic,
      },
    });

    return { outcome: 'created', exception: created };
  }

  async listExceptions(
    tx: TenantTx,
    opts: {
      status?: ExceptionStatus;
      severity?: RuleSeverity;
      category?: ExceptionCategory;
      assignedTo?: string;
      department?: string;
      search?: string;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: ExceptionWithDetails[]; hasNextPage: boolean }> {
    const rows = await tx.db.exception.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.status ? { status: opts.status } : {}),
        ...(opts.severity ? { severity: opts.severity } : {}),
        ...(opts.category ? { category: opts.category } : {}),
        ...(opts.assignedTo ? { assignedTo: opts.assignedTo } : {}),
        ...(opts.department ? { department: opts.department } : {}),
        ...(opts.search
          ? {
              OR: [
                { exceptionRef: { contains: opts.search, mode: 'insensitive' } },
                { title: { contains: opts.search, mode: 'insensitive' } },
                { ruleCode: { contains: opts.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        assignments: { orderBy: { assignedAt: 'desc' }, take: 5 },
        comments: { orderBy: { createdAt: 'desc' }, take: 5 },
        resolutions: { orderBy: { resolvedAt: 'desc' }, take: 3 },
        evidence: { orderBy: { attachedAt: 'desc' }, take: 5 },
        statusHistory: { orderBy: { changedAt: 'desc' }, take: 10 },
      },
      orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.afterId ? { cursor: { id: opts.afterId }, skip: 1 } : {}),
    });

    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findById(tx: TenantTx, id: string): Promise<ExceptionWithDetails | null> {
    return tx.db.exception.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        assignments: { orderBy: { assignedAt: 'desc' }, take: 50 },
        comments: { orderBy: { createdAt: 'desc' }, take: 100 },
        resolutions: { orderBy: { resolvedAt: 'desc' }, take: 20 },
        evidence: { orderBy: { attachedAt: 'desc' }, take: 50 },
        statusHistory: { orderBy: { changedAt: 'desc' }, take: 100 },
      },
    });
  }

  async listStatusHistory(tx: TenantTx, exceptionId: string): Promise<ExceptionStatusHistory[]> {
    return tx.db.exceptionStatusHistory.findMany({
      where: { municipalityId: tx.tenantId, exceptionId },
      orderBy: { changedAt: 'asc' },
      take: 200,
    });
  }

  async getSummary(tx: TenantTx, opts?: { department?: string }): Promise<ExceptionSummaryView> {
    const rows = await tx.db.exception.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts?.department ? { department: opts.department } : {}),
      },
      select: {
        status: true,
        severity: true,
        detectedAt: true,
        investigationDeadlineAt: true,
        verificationStatus: true,
      },
      take: 10_000,
    });

    const nowMs = Date.now();
    let openCount = 0;
    let criticalCount = 0;
    let highCount = 0;
    let overdueCount = 0;
    let awaitingVerificationCount = 0;
    let resolvedCount = 0;
    let closedCount = 0;
    let falsePositiveCount = 0;
    let ageingUnder24h = 0;
    let ageing24To72h = 0;
    let ageing3To7d = 0;
    let ageingOver7d = 0;

    for (const r of rows) {
      const isClosed = TERMINAL_STATUSES.has(r.status);
      if (!isClosed) {
        openCount += 1;
        if (r.severity === RuleSeverity.critical) criticalCount += 1;
        if (r.severity === RuleSeverity.high) highCount += 1;
        if (r.investigationDeadlineAt && r.investigationDeadlineAt.getTime() < nowMs) {
          overdueCount += 1;
        }
        const ageHours = (nowMs - r.detectedAt.getTime()) / 3_600_000;
        if (ageHours < 24) ageingUnder24h += 1;
        else if (ageHours < 72) ageing24To72h += 1;
        else if (ageHours < 168) ageing3To7d += 1;
        else ageingOver7d += 1;
      }
      if (r.status === ExceptionStatus.resolved) {
        resolvedCount += 1;
        if (r.verificationStatus === ExceptionVerificationStatus.pending) {
          awaitingVerificationCount += 1;
        }
      }
      if (r.status === ExceptionStatus.closed) closedCount += 1;
      if (r.status === ExceptionStatus.false_positive) falsePositiveCount += 1;
    }

    return {
      totalCount: rows.length,
      openCount,
      criticalCount,
      highCount,
      overdueCount,
      awaitingVerificationCount,
      resolvedCount,
      closedCount,
      falsePositiveCount,
      ageingUnder24h,
      ageing24To72h,
      ageing3To7d,
      ageingOver7d,
    };
  }

  async assignOrReassign(
    tx: TenantTx,
    input: {
      exceptionId: string;
      assignedTo: string;
      assignedBy: string;
      assignmentGroup?: string | null;
      reason?: string | null;
      isReassignment: boolean;
    },
  ): Promise<ExceptionWithDetails | null> {
    const existing = await this.findById(tx, input.exceptionId);
    if (!existing) return null;

    if (TERMINAL_STATUSES.has(existing.status)) {
      throw new Error(`Cannot assign exception in terminal status '${existing.status}'`);
    }

    const nextStatus =
      existing.status === ExceptionStatus.detected || existing.status === ExceptionStatus.reopened
        ? ExceptionStatus.assigned
        : existing.status;

    const now = new Date();
    await tx.db.exception.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        assignedTo: input.assignedTo,
        ...(input.assignmentGroup !== undefined ? { assignmentGroup: input.assignmentGroup } : {}),
        status: nextStatus,
        openFingerprintKey: openKeyFor(nextStatus, existing.fingerprintSha256),
        version: { increment: 1 },
      },
    });

    await tx.db.exceptionAssignment.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        assignedTo: input.assignedTo,
        assignedBy: input.assignedBy,
        assignmentGroup: input.assignmentGroup ?? existing.assignmentGroup,
        previousAssignee: existing.assignedTo,
        assignmentReason:
          input.reason ??
          (input.isReassignment ? 'Reassigned for investigation' : 'Assigned for investigation'),
        assignedAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    if (nextStatus !== existing.status) {
      await tx.db.exceptionStatusHistory.create({
        data: {
          municipalityId: tx.tenantId,
          exceptionId: existing.id,
          fromStatus: existing.status,
          toStatus: nextStatus,
          changedBy: input.assignedBy,
          reason: input.reason ?? `Assigned to ${input.assignedTo}`,
          changedAt: now,
          isSynthetic: existing.isSynthetic,
        },
      });
    }

    return this.findById(tx, existing.id);
  }

  async addInvestigationNote(
    tx: TenantTx,
    input: {
      exceptionId: string;
      authorSubject: string;
      body: string;
      moveToUnderInvestigation?: boolean;
      moveToActionRequired?: boolean;
    },
  ): Promise<ExceptionWithDetails | null> {
    const existing = await this.findById(tx, input.exceptionId);
    if (!existing) return null;

    const now = new Date();
    await tx.db.exceptionComment.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        authorSubject: input.authorSubject,
        commentType: 'investigation_note',
        body: input.body,
        createdAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    let targetStatus: ExceptionStatus | null = null;
    if (input.moveToActionRequired) {
      targetStatus = ExceptionStatus.action_required;
    } else if (
      input.moveToUnderInvestigation &&
      (existing.status === ExceptionStatus.detected ||
        existing.status === ExceptionStatus.assigned ||
        existing.status === ExceptionStatus.reopened)
    ) {
      targetStatus = ExceptionStatus.under_investigation;
    }

    if (targetStatus && targetStatus !== existing.status) {
      if (!isAllowedExceptionTransition(existing.status, targetStatus)) {
        throw new Error(`Invalid exception status transition from '${existing.status}' to '${targetStatus}'`);
      }
      await tx.db.exception.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          status: targetStatus,
          openFingerprintKey: openKeyFor(targetStatus, existing.fingerprintSha256),
          version: { increment: 1 },
        },
      });
      await tx.db.exceptionStatusHistory.create({
        data: {
          municipalityId: tx.tenantId,
          exceptionId: existing.id,
          fromStatus: existing.status,
          toStatus: targetStatus,
          changedBy: input.authorSubject,
          reason: 'Investigation update recorded',
          changedAt: now,
          isSynthetic: existing.isSynthetic,
        },
      });
    }

    return this.findById(tx, existing.id);
  }

  async resolveException(
    tx: TenantTx,
    input: {
      exceptionId: string;
      resolvedBy: string;
      resolutionReason: string;
      correctiveAction: string;
      evidenceRefs: string[];
    },
  ): Promise<ExceptionWithDetails | null> {
    const existing = await this.findById(tx, input.exceptionId);
    if (!existing) return null;

    if (!isAllowedExceptionTransition(existing.status, 'resolved')) {
      throw new Error(`Cannot resolve exception from status '${existing.status}'`);
    }

    const now = new Date();
    const nextVerificationStatus = existing.requireIndependentVerification
      ? ExceptionVerificationStatus.pending
      : ExceptionVerificationStatus.not_required;

    await tx.db.exceptionResolution.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        resolutionReason: input.resolutionReason,
        correctiveAction: input.correctiveAction,
        evidenceRefs: input.evidenceRefs,
        resolvedBy: input.resolvedBy,
        resolvedAt: now,
        verificationStatus: nextVerificationStatus,
        isSynthetic: existing.isSynthetic,
      },
    });

    await tx.db.exception.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: ExceptionStatus.resolved,
        openFingerprintKey: existing.fingerprintSha256,
        verificationStatus: nextVerificationStatus,
        resolvedAt: now,
        version: { increment: 1 },
      },
    });

    await tx.db.exceptionStatusHistory.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        fromStatus: existing.status,
        toStatus: ExceptionStatus.resolved,
        changedBy: input.resolvedBy,
        reason: input.resolutionReason,
        changedAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    return this.findById(tx, existing.id);
  }

  /**
   * Independent verification of a resolved exception.
   * Separation of duties (`verifiedBy !== latestResolution.resolvedBy`) is enforced here AND by DB CHECK.
   */
  async verifyException(
    tx: TenantTx,
    input: {
      exceptionId: string;
      verifiedBy: string;
      approved: boolean;
      verificationNote: string;
      closeAfterVerification: boolean;
    },
  ): Promise<ExceptionWithDetails | null> {
    const existing = await this.findById(tx, input.exceptionId);
    if (!existing) return null;

    if (existing.status !== ExceptionStatus.resolved) {
      throw new Error(`Exception must be in 'resolved' status to verify (current: '${existing.status}')`);
    }

    const latestRes = existing.resolutions[0];
    if (!latestRes) {
      throw new Error('No resolution record found for this exception');
    }
    if (latestRes.resolvedBy === input.verifiedBy) {
      throw new Error(
        'Separation of duties violation: independent verifier must differ from the actor who resolved the exception.',
      );
    }

    const now = new Date();
    const verStatus = input.approved
      ? ExceptionVerificationStatus.verified
      : ExceptionVerificationStatus.rejected;

    await tx.db.exceptionResolution.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: latestRes.id } },
      data: {
        verificationStatus: verStatus,
        verifiedBy: input.verifiedBy,
        verifiedAt: now,
        verificationNote: input.verificationNote,
      },
    });

    const finalStatus = input.approved
      ? input.closeAfterVerification
        ? ExceptionStatus.closed
        : ExceptionStatus.verified
      : ExceptionStatus.reopened;

    await tx.db.exception.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: finalStatus,
        openFingerprintKey: openKeyFor(finalStatus, existing.fingerprintSha256),
        verificationStatus: verStatus,
        verifiedAt: input.approved ? now : null,
        closedAt: finalStatus === ExceptionStatus.closed ? now : null,
        version: { increment: 1 },
      },
    });

    await tx.db.exceptionStatusHistory.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        fromStatus: ExceptionStatus.resolved,
        toStatus: input.approved ? ExceptionStatus.verified : ExceptionStatus.reopened,
        changedBy: input.verifiedBy,
        reason: input.verificationNote,
        changedAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    if (input.approved && input.closeAfterVerification) {
      await tx.db.exceptionStatusHistory.create({
        data: {
          municipalityId: tx.tenantId,
          exceptionId: existing.id,
          fromStatus: ExceptionStatus.verified,
          toStatus: ExceptionStatus.closed,
          changedBy: input.verifiedBy,
          reason: 'Closed automatically upon independent verification',
          changedAt: new Date(now.getTime() + 1),
          isSynthetic: existing.isSynthetic,
        },
      });
    }

    return this.findById(tx, existing.id);
  }

  async reopenException(
    tx: TenantTx,
    input: {
      exceptionId: string;
      reopenedBy: string;
      reason: string;
    },
  ): Promise<ExceptionWithDetails | null> {
    const existing = await this.findById(tx, input.exceptionId);
    if (!existing) return null;

    if (!isAllowedExceptionTransition(existing.status, 'reopened')) {
      throw new Error(`Cannot reopen exception from status '${existing.status}'`);
    }

    const now = new Date();
    await tx.db.exception.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: ExceptionStatus.reopened,
        openFingerprintKey: existing.fingerprintSha256,
        closedAt: null,
        verificationStatus: existing.requireIndependentVerification
          ? ExceptionVerificationStatus.pending
          : ExceptionVerificationStatus.not_required,
        version: { increment: 1 },
      },
    });

    await tx.db.exceptionComment.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        authorSubject: input.reopenedBy,
        commentType: 'reopen_reason',
        body: input.reason,
        createdAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    await tx.db.exceptionStatusHistory.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        fromStatus: existing.status,
        toStatus: ExceptionStatus.reopened,
        changedBy: input.reopenedBy,
        reason: input.reason,
        changedAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    return this.findById(tx, existing.id);
  }

  async classifyFalsePositiveOrDismiss(
    tx: TenantTx,
    input: {
      exceptionId: string;
      classifiedBy: string;
      targetStatus: 'false_positive' | 'dismissed';
      reason: string;
      now?: Date;
    },
  ): Promise<ExceptionWithDetails | null> {
    const existing = await this.findById(tx, input.exceptionId);
    if (!existing) return null;

    const dbTarget =
      input.targetStatus === 'dismissed' ? ExceptionStatus.dismissed : ExceptionStatus.false_positive;
    if (!isAllowedExceptionTransition(existing.status, input.targetStatus)) {
      throw new Error(
        `Cannot classify exception as '${input.targetStatus}' from status '${existing.status}'`,
      );
    }

    const now = input.now ?? new Date();
    await tx.db.exception.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: dbTarget,
        openFingerprintKey: null,
        closedAt: now,
        version: { increment: 1 },
      },
    });

    await tx.db.exceptionComment.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        authorSubject: input.classifiedBy,
        commentType: input.targetStatus === 'dismissed' ? 'dismissal_approval' : 'false_positive_note',
        body: input.reason,
        createdAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    await tx.db.exceptionStatusHistory.create({
      data: {
        municipalityId: tx.tenantId,
        exceptionId: existing.id,
        fromStatus: existing.status,
        toStatus: dbTarget,
        changedBy: input.classifiedBy,
        reason: input.reason,
        changedAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    return this.findById(tx, existing.id);
  }
}
