import { createHash } from 'node:crypto';

import { z } from 'zod';

export const MAX_WORKFLOW_STATES = 30;
export const MAX_WORKFLOW_TRANSITIONS = 100;

export const WORKFLOW_ENTITY_TYPES = [
  'exception',
  'corrective_action',
  'reconciliation_review',
  'configuration_change',
] as const;
export type WorkflowEntityTypeCode = (typeof WORKFLOW_ENTITY_TYPES)[number];

const stateCodeRegex = /^[a-z][a-z0-9_]{1,59}$/;
const actionCodeRegex = /^[a-z][a-z0-9_]{1,59}$/;

export const workflowStateConfigSchema = z.object({
  stateCode: z.string().regex(stateCodeRegex, {
    error: 'stateCode must be lowercase snake_case (2..60 chars)',
  }),
  displayName: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  isInitial: z.boolean().default(false),
  isTerminal: z.boolean().default(false),
  slaPause: z.boolean().default(false),
  timeoutHours: z.number().int().min(1).max(8760).nullable().optional(),
  sortOrder: z.number().int().min(0).max(999).default(0),
});
export type WorkflowStateConfig = z.infer<typeof workflowStateConfigSchema>;

export const workflowTransitionConfigSchema = z.object({
  actionCode: z.string().regex(actionCodeRegex, {
    error: 'actionCode must be lowercase snake_case (2..60 chars)',
  }),
  displayName: z.string().min(1).max(120),
  fromStateCode: z.string().regex(stateCodeRegex),
  toStateCode: z.string().regex(stateCodeRegex),
  requiredRoles: z.array(z.string().min(1).max(60)).min(1).max(20),
  requiresApproval: z.boolean().default(false),
  requiresEvidence: z.boolean().default(false),
  enforceSegregationOfDuties: z.boolean().default(false),
  requiredFields: z.array(z.string().min(1).max(60)).max(20).default([]),
  autoAssignGroup: z.string().min(1).max(120).nullable().optional(),
  description: z.string().max(500).optional(),
});
export type WorkflowTransitionConfig = z.infer<typeof workflowTransitionConfigSchema>;

export const workflowDefinitionConfigSchema = z
  .object({
    entityType: z.enum(WORKFLOW_ENTITY_TYPES).default('exception'),
    states: z.array(workflowStateConfigSchema).min(2).max(MAX_WORKFLOW_STATES),
    transitions: z.array(workflowTransitionConfigSchema).min(1).max(MAX_WORKFLOW_TRANSITIONS),
  })
  .superRefine((val, ctx) => {
    const stateSet = new Set<string>();
    let initialCount = 0;
    let terminalCount = 0;

    for (let i = 0; i < val.states.length; i += 1) {
      const st = val.states[i];
      if (!st) continue;
      if (stateSet.has(st.stateCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['states', i, 'stateCode'],
          message: `Duplicate workflow stateCode '${st.stateCode}'`,
        });
      }
      stateSet.add(st.stateCode);
      if (st.isInitial) initialCount += 1;
      if (st.isTerminal) terminalCount += 1;
    }

    if (initialCount !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['states'],
        message: `Workflow must declare exactly 1 initial state (found ${initialCount})`,
      });
    }
    if (terminalCount < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['states'],
        message: 'Workflow must declare at least 1 terminal state',
      });
    }

    const edgeKeys = new Set<string>();
    for (let i = 0; i < val.transitions.length; i += 1) {
      const tr = val.transitions[i];
      if (!tr) continue;
      if (!stateSet.has(tr.fromStateCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['transitions', i, 'fromStateCode'],
          message: `Transition '${tr.actionCode}' references unknown fromStateCode '${tr.fromStateCode}'`,
        });
      }
      if (!stateSet.has(tr.toStateCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['transitions', i, 'toStateCode'],
          message: `Transition '${tr.actionCode}' references unknown toStateCode '${tr.toStateCode}'`,
        });
      }
      const key = `${tr.fromStateCode}:${tr.actionCode}`;
      if (edgeKeys.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['transitions', i, 'actionCode'],
          message: `Duplicate transition action '${tr.actionCode}' from state '${tr.fromStateCode}'`,
        });
      }
      edgeKeys.add(key);
    }
  });

export type WorkflowDefinitionConfig = z.infer<typeof workflowDefinitionConfigSchema>;

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalStringify(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function computeWorkflowConfigHash(config: WorkflowDefinitionConfig): string {
  return createHash('sha256').update(canonicalStringify(config)).digest('hex');
}

export interface WorkflowTransitionViolation {
  code:
    | 'INVALID_STATE_TRANSITION'
    | 'ROLE_NOT_AUTHORISED'
    | 'SEGREGATION_OF_DUTIES'
    | 'EVIDENCE_REQUIRED'
    | 'APPROVAL_REQUIRED'
    | 'REQUIRED_FIELD_MISSING';
  message: string;
}

export interface EvaluateWorkflowTransitionInput {
  config: WorkflowDefinitionConfig;
  currentStateCode: string;
  actionCode: string;
  actorSubject: string;
  actorRoles: readonly string[];
  assignedTo?: string | null;
  priorActors?: readonly string[];
  evidenceRefs?: readonly string[];
  approvalConfirmed?: boolean;
  approvedBy?: string | null;
  payloadFields?: Readonly<Record<string, unknown>>;
}

export interface EvaluateWorkflowTransitionResult {
  allowed: boolean;
  nextStateCode: string | null;
  nextStateIsTerminal: boolean;
  slaShouldPause: boolean;
  previousStateWasPaused: boolean;
  autoAssignGroup: string | null;
  timeoutHours: number | null;
  violations: WorkflowTransitionViolation[];
  allowedActionsFromCurrentState: string[];
}

function actorMatchesRoles(
  requiredRoles: readonly string[],
  actorRoles: readonly string[],
  actorSubject: string,
  assignedTo?: string | null,
): boolean {
  const actorRoleSet = new Set(actorRoles.map((r) => r.toLowerCase()));
  for (const req of requiredRoles) {
    const norm = req.toLowerCase();
    if (norm === '*') return true;
    if (norm === 'assignee' && assignedTo && assignedTo === actorSubject) return true;
    if (actorRoleSet.has(norm)) return true;
  }
  return false;
}

/**
 * Pure backend state-machine transition evaluator (ADR-0020, Phase 3 §18).
 * Enforces state validity, role authorisation, separation of duties, mandatory evidence,
 * explicit approval gates, and required payload fields.
 */
export function evaluateWorkflowTransition(
  input: EvaluateWorkflowTransitionInput,
): EvaluateWorkflowTransitionResult {
  const allowedActionsFromCurrentState = input.config.transitions
    .filter((t) => t.fromStateCode === input.currentStateCode)
    .map((t) => t.actionCode);

  const transition = input.config.transitions.find(
    (t) => t.fromStateCode === input.currentStateCode && t.actionCode === input.actionCode,
  );

  const currentState = input.config.states.find((s) => s.stateCode === input.currentStateCode);
  const previousStateWasPaused = currentState?.slaPause ?? false;

  if (!transition) {
    return {
      allowed: false,
      nextStateCode: null,
      nextStateIsTerminal: false,
      slaShouldPause: previousStateWasPaused,
      previousStateWasPaused,
      autoAssignGroup: null,
      timeoutHours: null,
      violations: [
        {
          code: 'INVALID_STATE_TRANSITION',
          message: `Action '${input.actionCode}' is not permitted from state '${input.currentStateCode}'. Allowed actions: ${allowedActionsFromCurrentState.join(', ') || 'none'}.`,
        },
      ],
      allowedActionsFromCurrentState,
    };
  }

  const violations: WorkflowTransitionViolation[] = [];

  if (!actorMatchesRoles(transition.requiredRoles, input.actorRoles, input.actorSubject, input.assignedTo)) {
    violations.push({
      code: 'ROLE_NOT_AUTHORISED',
      message: `Transition '${transition.actionCode}' requires one of roles [${transition.requiredRoles.join(', ')}].`,
    });
  }

  if (transition.enforceSegregationOfDuties) {
    const priorSet = new Set(input.priorActors ?? []);
    if (priorSet.has(input.actorSubject)) {
      violations.push({
        code: 'SEGREGATION_OF_DUTIES',
        message: `Segregation of duties violated: actor '${input.actorSubject}' previously acted on this workflow instance and cannot execute '${transition.actionCode}'.`,
      });
    }
    if (input.approvedBy && priorSet.has(input.approvedBy)) {
      violations.push({
        code: 'SEGREGATION_OF_DUTIES',
        message: `Segregation of duties violated: approver '${input.approvedBy}' previously acted on this workflow instance.`,
      });
    }
  }

  if (transition.requiresEvidence) {
    const cleanEvidence = (input.evidenceRefs ?? []).filter((e) => e.trim().length > 0);
    if (cleanEvidence.length === 0) {
      violations.push({
        code: 'EVIDENCE_REQUIRED',
        message: `Transition '${transition.actionCode}' requires at least one supporting evidence reference.`,
      });
    }
  }

  if (transition.requiresApproval) {
    const approver = input.approvedBy?.trim() ?? '';
    if (!input.approvalConfirmed || approver.length === 0) {
      violations.push({
        code: 'APPROVAL_REQUIRED',
        message: `Transition '${transition.actionCode}' requires explicit approval confirmation and approver identity.`,
      });
    }
  }

  const fields = input.payloadFields ?? {};
  for (const fieldName of transition.requiredFields) {
    const val = fields[fieldName];
    const isEmpty =
      val === undefined ||
      val === null ||
      (typeof val === 'string' && val.trim().length === 0) ||
      (Array.isArray(val) && val.length === 0);
    if (isEmpty) {
      violations.push({
        code: 'REQUIRED_FIELD_MISSING',
        message: `Transition '${transition.actionCode}' requires field '${fieldName}'.`,
      });
    }
  }

  const nextState = input.config.states.find((s) => s.stateCode === transition.toStateCode);
  return {
    allowed: violations.length === 0,
    nextStateCode: violations.length === 0 ? transition.toStateCode : null,
    nextStateIsTerminal: nextState?.isTerminal ?? false,
    slaShouldPause: nextState?.slaPause ?? false,
    previousStateWasPaused,
    autoAssignGroup: transition.autoAssignGroup ?? null,
    timeoutHours: nextState?.timeoutHours ?? null,
    violations,
    allowedActionsFromCurrentState,
  };
}

/**
 * Returns the subset of transitions from `currentStateCode` that the given actor can currently execute
 * based on role and segregation-of-duties rules (used to guide UI action buttons).
 */
export function getAvailableWorkflowTransitions(params: {
  config: WorkflowDefinitionConfig;
  currentStateCode: string;
  actorSubject: string;
  actorRoles: readonly string[];
  assignedTo?: string | null;
  priorActors?: readonly string[];
}): WorkflowTransitionConfig[] {
  const priorSet = new Set(params.priorActors ?? []);
  return params.config.transitions.filter((tr) => {
    if (tr.fromStateCode !== params.currentStateCode) return false;
    if (!actorMatchesRoles(tr.requiredRoles, params.actorRoles, params.actorSubject, params.assignedTo)) {
      return false;
    }
    if (tr.enforceSegregationOfDuties && priorSet.has(params.actorSubject)) {
      return false;
    }
    return true;
  });
}

export interface DefaultWorkflowTemplate {
  code: string;
  name: string;
  description: string;
  entityType: WorkflowEntityTypeCode;
  config: WorkflowDefinitionConfig;
}

/**
 * Baseline municipal workflow templates seeded as configurable defaults (never hardcoded per municipality).
 */
export const DEFAULT_WORKFLOW_TEMPLATES: readonly DefaultWorkflowTemplate[] = [
  {
    code: 'exception-default',
    name: 'Operational Exception Investigation Workflow',
    description:
      'Standard exception lifecycle with mandatory evidence on resolution, SLA pause in action_required, and SoD-enforced independent verification.',
    entityType: 'exception',
    config: {
      entityType: 'exception',
      states: [
        {
          stateCode: 'detected',
          displayName: 'Detected',
          isInitial: true,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 24,
          sortOrder: 1,
        },
        {
          stateCode: 'assigned',
          displayName: 'Assigned',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 48,
          sortOrder: 2,
        },
        {
          stateCode: 'under_investigation',
          displayName: 'Under Investigation',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 120,
          sortOrder: 3,
        },
        {
          stateCode: 'action_required',
          displayName: 'Action Required (Awaiting Dept)',
          isInitial: false,
          isTerminal: false,
          slaPause: true,
          timeoutHours: 168,
          sortOrder: 4,
        },
        {
          stateCode: 'resolved',
          displayName: 'Resolved (Awaiting Verification)',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 48,
          sortOrder: 5,
        },
        {
          stateCode: 'verified',
          displayName: 'Verified',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 24,
          sortOrder: 6,
        },
        {
          stateCode: 'closed',
          displayName: 'Closed',
          isInitial: false,
          isTerminal: true,
          slaPause: false,
          timeoutHours: null,
          sortOrder: 7,
        },
        {
          stateCode: 'reopened',
          displayName: 'Reopened',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 48,
          sortOrder: 8,
        },
        {
          stateCode: 'false_positive',
          displayName: 'False Positive',
          isInitial: false,
          isTerminal: true,
          slaPause: false,
          timeoutHours: null,
          sortOrder: 9,
        },
        {
          stateCode: 'dismissed',
          displayName: 'Dismissed (Approved)',
          isInitial: false,
          isTerminal: true,
          slaPause: false,
          timeoutHours: null,
          sortOrder: 10,
        },
      ],
      transitions: [
        {
          actionCode: 'assign',
          displayName: 'Assign Investigator',
          fromStateCode: 'detected',
          toStateCode: 'assigned',
          requiredRoles: ['tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['assigneeSubject'],
          autoAssignGroup: 'SERVICE_ASSURANCE',
        },
        {
          actionCode: 'start_investigation',
          displayName: 'Start Investigation',
          fromStateCode: 'assigned',
          toStateCode: 'under_investigation',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'request_action',
          displayName: 'Request Departmental Action (Pause SLA)',
          fromStateCode: 'under_investigation',
          toStateCode: 'action_required',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'resume_investigation',
          displayName: 'Resume Investigation (Resume SLA)',
          fromStateCode: 'action_required',
          toStateCode: 'under_investigation',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'resolve',
          displayName: 'Submit Resolution & Evidence',
          fromStateCode: 'under_investigation',
          toStateCode: 'resolved',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: true,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'resolve_from_action',
          displayName: 'Submit Resolution from Action Required',
          fromStateCode: 'action_required',
          toStateCode: 'resolved',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: true,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'verify_resolution',
          displayName: 'Independently Verify Resolution',
          fromStateCode: 'resolved',
          toStateCode: 'verified',
          requiredRoles: ['tenant_admin', 'auditor', 'analyst', 'integration_operator'],
          requiresApproval: true,
          requiresEvidence: false,
          enforceSegregationOfDuties: true,
          requiredFields: ['note'],
        },
        {
          actionCode: 'reject_resolution',
          displayName: 'Reject Resolution & Reopen Investigation',
          fromStateCode: 'resolved',
          toStateCode: 'under_investigation',
          requiredRoles: ['tenant_admin', 'auditor', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: true,
          requiredFields: ['note'],
        },
        {
          actionCode: 'close',
          displayName: 'Close Verified Exception',
          fromStateCode: 'verified',
          toStateCode: 'closed',
          requiredRoles: ['tenant_admin', 'auditor', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: [],
        },
        {
          actionCode: 'reopen',
          displayName: 'Reopen Closed Exception',
          fromStateCode: 'closed',
          toStateCode: 'reopened',
          requiredRoles: ['tenant_admin', 'auditor'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'restart_investigation',
          displayName: 'Restart Investigation',
          fromStateCode: 'reopened',
          toStateCode: 'under_investigation',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'mark_false_positive',
          displayName: 'Classify as False Positive',
          fromStateCode: 'under_investigation',
          toStateCode: 'false_positive',
          requiredRoles: ['tenant_admin', 'analyst', 'auditor'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'dismiss_with_approval',
          displayName: 'Dismiss with Approval',
          fromStateCode: 'detected',
          toStateCode: 'dismissed',
          requiredRoles: ['tenant_admin', 'auditor'],
          requiresApproval: true,
          requiresEvidence: false,
          enforceSegregationOfDuties: true,
          requiredFields: ['note'],
        },
      ],
    },
  },
  {
    code: 'corrective-action-default',
    name: 'Corrective Action Governance Workflow',
    description:
      'Approval-gated corrective action tracking with evidence verification and separation of duties.',
    entityType: 'corrective_action',
    config: {
      entityType: 'corrective_action',
      states: [
        {
          stateCode: 'draft',
          displayName: 'Draft Plan',
          isInitial: true,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 48,
          sortOrder: 1,
        },
        {
          stateCode: 'submitted',
          displayName: 'Submitted for Approval',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 48,
          sortOrder: 2,
        },
        {
          stateCode: 'in_progress',
          displayName: 'In Progress',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 240,
          sortOrder: 3,
        },
        {
          stateCode: 'evidence_submitted',
          displayName: 'Evidence Submitted',
          isInitial: false,
          isTerminal: false,
          slaPause: false,
          timeoutHours: 72,
          sortOrder: 4,
        },
        {
          stateCode: 'completed',
          displayName: 'Verified & Completed',
          isInitial: false,
          isTerminal: true,
          slaPause: false,
          timeoutHours: null,
          sortOrder: 5,
        },
        {
          stateCode: 'cancelled',
          displayName: 'Cancelled',
          isInitial: false,
          isTerminal: true,
          slaPause: false,
          timeoutHours: null,
          sortOrder: 6,
        },
      ],
      transitions: [
        {
          actionCode: 'submit_plan',
          displayName: 'Submit Corrective Action Plan',
          fromStateCode: 'draft',
          toStateCode: 'submitted',
          requiredRoles: ['tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'approve_plan',
          displayName: 'Approve Plan',
          fromStateCode: 'submitted',
          toStateCode: 'in_progress',
          requiredRoles: ['tenant_admin', 'auditor'],
          requiresApproval: true,
          requiresEvidence: false,
          enforceSegregationOfDuties: true,
          requiredFields: ['note'],
        },
        {
          actionCode: 'submit_evidence',
          displayName: 'Submit Completion Evidence',
          fromStateCode: 'in_progress',
          toStateCode: 'evidence_submitted',
          requiredRoles: ['assignee', 'tenant_admin', 'analyst', 'integration_operator'],
          requiresApproval: false,
          requiresEvidence: true,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
        {
          actionCode: 'verify_completion',
          displayName: 'Verify & Complete',
          fromStateCode: 'evidence_submitted',
          toStateCode: 'completed',
          requiredRoles: ['tenant_admin', 'auditor'],
          requiresApproval: true,
          requiresEvidence: false,
          enforceSegregationOfDuties: true,
          requiredFields: ['note'],
        },
        {
          actionCode: 'cancel_plan',
          displayName: 'Cancel Plan',
          fromStateCode: 'draft',
          toStateCode: 'cancelled',
          requiredRoles: ['tenant_admin'],
          requiresApproval: false,
          requiresEvidence: false,
          enforceSegregationOfDuties: false,
          requiredFields: ['note'],
        },
      ],
    },
  },
];
