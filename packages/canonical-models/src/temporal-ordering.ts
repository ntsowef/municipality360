export interface ExistingCanonicalTemporalState {
  normalisedStatus: string;
  lastSourceEventAt: Date | string | null;
  recordVersion: number;
}

export interface IncomingCanonicalTemporalUpdate {
  normalisedStatus: string;
  incomingEventAt: Date | string | null;
  /** Optional explicit approval reference permitting a controlled backward status reversal. */
  approvalRef?: string | null;
  /** Explicit flag indicating an authorised status reversal event. */
  explicitReversal?: boolean;
}

export interface TemporalOrderDecision {
  applyCanonicalUpdate: boolean;
  outOfOrderIgnored: boolean;
  isReopening: boolean;
  isStatusReversal: boolean;
  reason: string;
  eventType: string;
}

const TERMINAL_OR_RESOLVED_STATUSES = new Set(['resolved', 'closed', 'completed', 'verified']);
const CANCELLED_STATUSES = new Set(['cancelled']);
const ACTIVE_REOPEN_TARGET_STATUSES = new Set(['reopened', 'open', 'assigned', 'in_progress', 'dispatched']);

function toEpochMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Deterministic temporal ordering guard (Phase 3 §13):
 * 1. Prevents delayed / out-of-order source events (`incomingEventAt < existing.lastSourceEventAt`)
 *    from silently overwriting newer canonical state.
 * 2. Permits legitimate reopening of resolved/closed service requests or work orders when the
 *    reopening event is newer than or equal to the last recorded source event.
 * 3. Permits approved status reversals (e.g. cancelled -> open) when `approvalRef` is supplied.
 */
export function evaluateCanonicalUpdateOrder(
  existing: ExistingCanonicalTemporalState | null,
  incoming: IncomingCanonicalTemporalUpdate,
): TemporalOrderDecision {
  if (!existing) {
    return {
      applyCanonicalUpdate: true,
      outOfOrderIgnored: false,
      isReopening: false,
      isStatusReversal: false,
      reason: 'Initial canonical record creation.',
      eventType: 'record.created',
    };
  }

  const existingMs = toEpochMs(existing.lastSourceEventAt);
  const incomingMs = toEpochMs(incoming.incomingEventAt);
  const hasApproval = Boolean(incoming.approvalRef && incoming.approvalRef.trim().length > 0);
  const statusChanged = existing.normalisedStatus !== incoming.normalisedStatus;

  // Guard 1: Out-of-order stale event cannot overwrite newer canonical state (unless explicit approved reversal)
  if (
    existingMs !== null &&
    incomingMs !== null &&
    incomingMs < existingMs &&
    !(hasApproval && incoming.explicitReversal)
  ) {
    return {
      applyCanonicalUpdate: false,
      outOfOrderIgnored: true,
      isReopening: false,
      isStatusReversal: false,
      reason: `Delayed source event (${new Date(incomingMs).toISOString()}) precedes current canonical timestamp (${new Date(existingMs).toISOString()}); canonical state preserved.`,
      eventType: 'event.out_of_order_ignored',
    };
  }

  // Guard 2: Legitimate reopening of resolved/closed/completed record
  if (
    statusChanged &&
    TERMINAL_OR_RESOLVED_STATUSES.has(existing.normalisedStatus) &&
    ACTIVE_REOPEN_TARGET_STATUSES.has(incoming.normalisedStatus)
  ) {
    const isExplicitReopen = incoming.normalisedStatus === 'reopened';
    if (isExplicitReopen || hasApproval) {
      return {
        applyCanonicalUpdate: true,
        outOfOrderIgnored: false,
        isReopening: true,
        isStatusReversal: !isExplicitReopen && hasApproval,
        reason: isExplicitReopen
          ? `Legitimate reopening from "${existing.normalisedStatus}" to "reopened".`
          : `Approved reopening/reversal from "${existing.normalisedStatus}" to "${incoming.normalisedStatus}" (ref: ${incoming.approvalRef}).`,
        eventType: 'status.reopened',
      };
    }

    // Without 'reopened' status or approvalRef, backward regression from terminal -> open/in_progress is rejected as unapproved reversal
    return {
      applyCanonicalUpdate: false,
      outOfOrderIgnored: true,
      isReopening: false,
      isStatusReversal: false,
      reason: `Unapproved backward status transition from "${existing.normalisedStatus}" to "${incoming.normalisedStatus}" ignored; use status "reopened" or supply an approvalRef.`,
      eventType: 'status.unapproved_regression_ignored',
    };
  }

  // Guard 3: Cancelled record reversal requires explicit approvalRef
  if (statusChanged && CANCELLED_STATUSES.has(existing.normalisedStatus)) {
    if (hasApproval) {
      return {
        applyCanonicalUpdate: true,
        outOfOrderIgnored: false,
        isReopening: incoming.normalisedStatus === 'reopened',
        isStatusReversal: true,
        reason: `Approved status reversal from "cancelled" to "${incoming.normalisedStatus}" (ref: ${incoming.approvalRef}).`,
        eventType: 'status.reversed_approved',
      };
    }
    return {
      applyCanonicalUpdate: false,
      outOfOrderIgnored: true,
      isReopening: false,
      isStatusReversal: false,
      reason: `Status reversal from "cancelled" to "${incoming.normalisedStatus}" requires an approvalRef.`,
      eventType: 'status.unapproved_regression_ignored',
    };
  }

  return {
    applyCanonicalUpdate: true,
    outOfOrderIgnored: false,
    isReopening: false,
    isStatusReversal: Boolean(hasApproval && incoming.explicitReversal),
    reason: statusChanged
      ? `Status progressed from "${existing.normalisedStatus}" to "${incoming.normalisedStatus}".`
      : 'Canonical record attributes refreshed.',
    eventType: statusChanged ? 'status.changed' : 'record.updated',
  };
}
