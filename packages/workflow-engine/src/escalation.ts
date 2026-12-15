import { createHash } from 'node:crypto';

import { z } from 'zod';

import { SLA_CATEGORIES, type SlaCategoryCode } from './sla.js';

export const ESCALATION_CHANNELS = ['in_app', 'email'] as const;
export type EscalationChannelCode = (typeof ESCALATION_CHANNELS)[number];

export const escalationLevelSchema = z.object({
  level: z.number().int().min(1).max(5),
  name: z.string().min(1).max(120),
  /** Trigger when elapsed % reaches this threshold (for approaching alerts) OR minutes after breach >= 0. */
  triggerOn: z.enum(['approaching', 'breached', 'critical_exception', 'integration_outage']),
  minutesAfterTrigger: z.number().int().min(0).max(43_200).default(0),
  targetRole: z.string().min(1).max(60),
  targetGroup: z.string().min(1).max(120),
  channels: z.array(z.enum(ESCALATION_CHANNELS)).min(1).max(2).default(['in_app']),
});
export type EscalationLevelConfig = z.infer<typeof escalationLevelSchema>;

export const escalationPolicyConfigSchema = z.object({
  slaCategory: z.enum(SLA_CATEGORIES).optional(),
  levels: z.array(escalationLevelSchema).min(1).max(5),
  cooldownMinutes: z.number().int().min(0).max(10_080).default(60),
  /** Number of events sharing an outageGroupKey within the window before flood suppression activates. */
  outageClusterThreshold: z.number().int().min(2).max(500).default(5),
  outageSuppressionWindowMinutes: z.number().int().min(1).max(1440).default(15),
});
export type EscalationPolicyConfig = z.infer<typeof escalationPolicyConfigSchema>;

/**
 * Computes deterministic SHA-256 deduplication key for an escalation event so repeated
 * SLA polling or BullMQ replay produces ZERO duplicate escalations.
 */
export function computeEscalationDedupeKey(params: {
  municipalityId: string;
  escalationPolicyId: string;
  entityType: string;
  entityId: string;
  level: number;
  triggerType: string;
}): string {
  const payload = [
    params.municipalityId,
    params.escalationPolicyId,
    params.entityType,
    params.entityId,
    String(params.level),
    params.triggerType,
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}

export interface EscalationCandidate {
  entityType: string;
  entityId: string;
  entityRef: string;
  outageGroupKey: string;
  triggerType: 'approaching' | 'breached' | 'critical_exception' | 'integration_outage';
  minutesPastTrigger: number;
  severity: string;
  summary: string;
}

export interface PlannedEscalationAction {
  candidate: EscalationCandidate;
  levelConfig: EscalationLevelConfig;
  dedupeKey: string;
  suppressedByOutageFlood: boolean;
  outageAggregateCount: number;
}

/**
 * Evaluates which escalation levels are due for a batch of candidates, deduplicates against
 * already-triggered keys, and applies outage-flood suppression when a single outage group
 * spikes at or above `config.outageClusterThreshold` (Phase 3 §20).
 */
export function planEscalationsWithFloodSuppression(params: {
  municipalityId: string;
  escalationPolicyId: string;
  config: EscalationPolicyConfig;
  candidates: readonly EscalationCandidate[];
  existingDedupeKeys: ReadonlySet<string>;
  recentOutageCountsByGroup?: Readonly<Record<string, number>>;
}): {
  actions: PlannedEscalationAction[];
  suppressedGroups: Array<{ outageGroupKey: string; totalEvents: number }>;
} {
  const actions: PlannedEscalationAction[] = [];
  const batchGroupCounts = new Map<string, number>();

  for (const c of params.candidates) {
    batchGroupCounts.set(c.outageGroupKey, (batchGroupCounts.get(c.outageGroupKey) ?? 0) + 1);
  }

  const suppressedGroupSet = new Map<string, number>();
  const aggregatedEmittedForGroup = new Set<string>();

  for (const candidate of params.candidates) {
    const priorRecent = params.recentOutageCountsByGroup?.[candidate.outageGroupKey] ?? 0;
    const totalGroupEvents = priorRecent + (batchGroupCounts.get(candidate.outageGroupKey) ?? 0);
    const isFlood = totalGroupEvents >= params.config.outageClusterThreshold;
    if (isFlood) {
      suppressedGroupSet.set(candidate.outageGroupKey, totalGroupEvents);
    }

    for (const levelConfig of params.config.levels) {
      if (levelConfig.triggerOn !== candidate.triggerType) continue;
      if (candidate.minutesPastTrigger < levelConfig.minutesAfterTrigger) continue;

      const dedupeKey = computeEscalationDedupeKey({
        municipalityId: params.municipalityId,
        escalationPolicyId: params.escalationPolicyId,
        entityType: candidate.entityType,
        entityId: candidate.entityId,
        level: levelConfig.level,
        triggerType: candidate.triggerType,
      });

      if (params.existingDedupeKeys.has(dedupeKey)) continue;

      // Under flood conditions, emit only ONE consolidated escalation notification for the outage group
      // and mark all remaining burst items as `suppressedByOutageFlood: true` for auditability.
      const groupLevelKey = `${candidate.outageGroupKey}:L${levelConfig.level}`;
      let suppressedByOutageFlood = false;
      if (isFlood) {
        if (aggregatedEmittedForGroup.has(groupLevelKey)) {
          suppressedByOutageFlood = true;
        } else {
          aggregatedEmittedForGroup.add(groupLevelKey);
        }
      }

      actions.push({
        candidate,
        levelConfig,
        dedupeKey,
        suppressedByOutageFlood,
        outageAggregateCount: isFlood ? totalGroupEvents : 1,
      });
    }
  }

  const suppressedGroups = [...suppressedGroupSet.entries()].map(([outageGroupKey, totalEvents]) => ({
    outageGroupKey,
    totalEvents,
  }));

  return { actions, suppressedGroups };
}

export interface DefaultEscalationPolicyTemplate {
  code: string;
  name: string;
  description: string;
  slaCategory: SlaCategoryCode;
  config: EscalationPolicyConfig;
}

export const DEFAULT_ESCALATION_POLICY_TEMPLATES: readonly DefaultEscalationPolicyTemplate[] = [
  {
    code: 'ESC-EXC-SLA-001',
    name: 'Exception SLA & Critical Escalation Ladder',
    description:
      'Multi-level escalation for approaching/breached exception investigation SLAs and critical exceptions (in-app + email, zero SMS/WhatsApp).',
    slaCategory: 'exception_resolution',
    config: {
      slaCategory: 'exception_resolution',
      cooldownMinutes: 60,
      outageClusterThreshold: 5,
      outageSuppressionWindowMinutes: 15,
      levels: [
        {
          level: 1,
          name: 'Level 1 — Team Lead Warning',
          triggerOn: 'approaching',
          minutesAfterTrigger: 0,
          targetRole: 'analyst',
          targetGroup: 'SERVICE_ASSURANCE',
          channels: ['in_app'],
        },
        {
          level: 2,
          name: 'Level 2 — SLA Breach Escalation',
          triggerOn: 'breached',
          minutesAfterTrigger: 0,
          targetRole: 'tenant_admin',
          targetGroup: 'OPERATIONS_MANAGEMENT',
          channels: ['in_app', 'email'],
        },
        {
          level: 3,
          name: 'Level 3 — Extended Breach Executive Notice',
          triggerOn: 'breached',
          minutesAfterTrigger: 240,
          targetRole: 'auditor',
          targetGroup: 'EXECUTIVE_ASSURANCE',
          channels: ['in_app', 'email'],
        },
      ],
    },
  },
  {
    code: 'ESC-INT-OUTAGE-001',
    name: 'Integration Outage & Flood-Suppressed Escalation',
    description:
      'Escalates failed connectors and delayed syncs while suppressing notification storms when >=5 alerts cluster in 15 minutes.',
    slaCategory: 'integration_processing',
    config: {
      slaCategory: 'integration_processing',
      cooldownMinutes: 30,
      outageClusterThreshold: 5,
      outageSuppressionWindowMinutes: 15,
      levels: [
        {
          level: 1,
          name: 'Level 1 — Integration Operator Alert',
          triggerOn: 'integration_outage',
          minutesAfterTrigger: 0,
          targetRole: 'integration_operator',
          targetGroup: 'INTEGRATION_OPS',
          channels: ['in_app', 'email'],
        },
        {
          level: 2,
          name: 'Level 2 — Integration SLA Breach Escalation',
          triggerOn: 'breached',
          minutesAfterTrigger: 0,
          targetRole: 'tenant_admin',
          targetGroup: 'ICT_MANAGEMENT',
          channels: ['in_app', 'email'],
        },
      ],
    },
  },
  {
    code: 'ESC-SVC-SLA-001',
    name: 'Service Delivery SLA & Outage-Suppressed Escalation Ladder',
    description:
      'Multi-level escalation for approaching and breached municipal service-delivery SLAs with outage-group flood suppression (in-app + email, zero automated adverse action).',
    slaCategory: 'service_delivery',
    config: {
      slaCategory: 'service_delivery',
      cooldownMinutes: 60,
      outageClusterThreshold: 5,
      outageSuppressionWindowMinutes: 15,
      levels: [
        {
          level: 1,
          name: 'Level 1 — Depot Supervisor Approaching Warning',
          triggerOn: 'approaching',
          minutesAfterTrigger: 0,
          targetRole: 'analyst',
          targetGroup: 'SERVICE_DELIVERY_SUPERVISORS',
          channels: ['in_app'],
        },
        {
          level: 2,
          name: 'Level 2 — Departmental Operations Breach Escalation',
          triggerOn: 'breached',
          minutesAfterTrigger: 0,
          targetRole: 'tenant_admin',
          targetGroup: 'SERVICE_DELIVERY_OPERATIONS',
          channels: ['in_app', 'email'],
        },
        {
          level: 3,
          name: 'Level 3 — Extended Service Breach Executive Notice',
          triggerOn: 'breached',
          minutesAfterTrigger: 240,
          targetRole: 'auditor',
          targetGroup: 'MUNICIPAL_SERVICE_ASSURANCE',
          channels: ['in_app', 'email'],
        },
      ],
    },
  },
];
