import { createHash } from 'node:crypto';

import Decimal from 'decimal.js';
import { z } from 'zod';

/** Strategic plan categories supported across municipal planning hierarchies (AGENTS.md C1). */
export const STRATEGIC_PLAN_TYPES = [
  'idp',
  'municipal_strategy',
  'departmental_strategy',
  'sector_plan',
] as const;
export type StrategicPlanTypeCode = (typeof STRATEGIC_PLAN_TYPES)[number];

/** Lifecycle states for an effective-dated strategic plan version. */
export const STRATEGIC_PLAN_VERSION_STATUSES = [
  'draft',
  'in_review',
  'approved',
  'amended',
  'superseded',
  'retired',
] as const;
export type StrategicPlanVersionStatusCode = (typeof STRATEGIC_PLAN_VERSION_STATUSES)[number];

/** Delivery statuses for strategic programmes. */
export const PROGRAMME_STATUSES = ['planned', 'active', 'on_hold', 'completed', 'cancelled'] as const;
export type ProgrammeStatusCode = (typeof PROGRAMME_STATUSES)[number];

/** Delivery statuses for strategic initiatives. */
export const INITIATIVE_STATUSES = ['planned', 'in_progress', 'delayed', 'completed', 'cancelled'] as const;
export type InitiativeStatusCode = (typeof INITIATIVE_STATUSES)[number];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_NON_NEG_RE = /^\d+(\.\d{1,2})?$/;

const isoDateStringSchema = z
  .string()
  .regex(ISO_DATE_RE, { error: 'Must be an ISO calendar date (YYYY-MM-DD).' })
  .refine(
    (value) => {
      const [yStr, mStr, dStr] = value.split('-');
      const y = Number(yStr);
      const m = Number(mStr);
      const d = Number(dStr);
      const parsed = new Date(Date.UTC(y, m - 1, d));
      return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
    },
    { error: 'Must be a valid Gregorian calendar date.' },
  );

const nonNegativeZarSchema = z.string().trim().regex(DECIMAL_NON_NEG_RE, {
  error: 'Monetary amount must be a non-negative decimal with up to 2 decimal places.',
});

const percentageWeightSchema = z
  .string()
  .trim()
  .regex(DECIMAL_NON_NEG_RE, { error: 'Percentage weight must be a non-negative decimal (0.00 to 100.00).' })
  .refine(
    (val) => {
      const dec = new Decimal(val);
      return dec.gte(0) && dec.lte(100);
    },
    { error: 'Percentage weight must be between 0.00 and 100.00.' },
  );

/**
 * Computes exact South African municipal financial year bounds (1 July to 30 June).
 * By convention, `financialYearEnd = 2027` represents `FY2026/27` (`2026-07-01` to `2027-06-30`).
 */
export interface SaMunicipalFinancialYearBounds {
  financialYearEnd: number;
  label: string;
  startDate: string;
  endDate: string;
}

export function getSaMunicipalFinancialYearBounds(financialYearEnd: number): SaMunicipalFinancialYearBounds {
  if (!Number.isInteger(financialYearEnd) || financialYearEnd < 2001 || financialYearEnd > 2100) {
    throw new RangeError(
      'South African municipal financial year end must be an integer between 2001 and 2100.',
    );
  }
  const startYear = financialYearEnd - 1;
  const shortEnd = String(financialYearEnd).slice(-2);
  return {
    financialYearEnd,
    label: `FY${startYear}/${shortEnd}`,
    startDate: `${startYear}-07-01`,
    endDate: `${financialYearEnd}-06-30`,
  };
}

/** Formats a multi-year South African municipal IDP cycle label, e.g. `FY2022/23–FY2026/27`. */
export function formatIdpCycleLabel(cycleStartYear: number, cycleEndYear: number): string {
  if (cycleEndYear < cycleStartYear) {
    throw new RangeError('cycleEndYear must be greater than or equal to cycleStartYear.');
  }
  const start = getSaMunicipalFinancialYearBounds(cycleStartYear);
  const end = getSaMunicipalFinancialYearBounds(cycleEndYear);
  return cycleStartYear === cycleEndYear ? start.label : `${start.label}–${end.label}`;
}

/** Parses an ISO `YYYY-MM-DD` string to a UTC midnight `Date`. */
export function parseIsoDateUtc(value: string): Date {
  const checked = isoDateStringSchema.parse(value);
  return new Date(`${checked}T00:00:00.000Z`);
}

/** Allowed status transitions for a `StrategicPlanVersion`. */
const ALLOWED_VERSION_TRANSITIONS: Record<
  StrategicPlanVersionStatusCode,
  readonly StrategicPlanVersionStatusCode[]
> = {
  draft: ['in_review', 'retired'],
  in_review: ['draft', 'approved', 'amended'],
  approved: ['superseded', 'retired'],
  amended: ['superseded', 'retired'],
  superseded: [],
  retired: [],
};

/** Returns true when a strategic plan version status transition is valid. */
export function canTransitionPlanVersionStatus(
  from: StrategicPlanVersionStatusCode,
  to: StrategicPlanVersionStatusCode,
): boolean {
  return ALLOWED_VERSION_TRANSITIONS[from].includes(to);
}

/** Returns true when child entities (KPAs, objectives, programmes, initiatives, links) may still be edited. */
export function isPlanVersionEditable(status: StrategicPlanVersionStatusCode): boolean {
  return status === 'draft';
}

/** Returns true when a version represents an active council/executive-approved planning baseline. */
export function isPlanVersionActive(status: StrategicPlanVersionStatusCode): boolean {
  return status === 'approved' || status === 'amended';
}

export const strategicPriorityItemSchema = z.object({
  code: z.string().trim().min(1).max(40),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional(),
});
export type StrategicPriorityItem = z.infer<typeof strategicPriorityItemSchema>;

export const createStrategicPlanInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[A-Za-z0-9._-]+$/, {
        error: 'Plan code may contain only letters, numbers, dots, underscores, or hyphens.',
      }),
    name: z.string().trim().min(3).max(200),
    planType: z.enum(STRATEGIC_PLAN_TYPES),
    municipalEntity: z.string().trim().max(160).nullable().optional(),
    ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    cycleStartYear: z.number().int().min(2001).max(2100),
    cycleEndYear: z.number().int().min(2001).max(2100),
    description: z.string().trim().max(4000).nullable().optional(),
    initialVersionTitle: z.string().trim().min(3).max(200),
    vision: z.string().trim().max(4000).nullable().optional(),
    mission: z.string().trim().max(4000).nullable().optional(),
    strategicPriorities: z.array(strategicPriorityItemSchema).max(25).default([]),
    effectiveFrom: isoDateStringSchema,
    effectiveTo: isoDateStringSchema.nullable().optional(),
    councilResolutionRef: z.string().trim().max(160).nullable().optional(),
    documentId: z.uuid().nullable().optional(),
    isDemonstrationPlan: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.cycleEndYear < data.cycleStartYear) {
      ctx.addIssue({
        code: 'custom',
        path: ['cycleEndYear'],
        message: 'cycleEndYear must be greater than or equal to cycleStartYear.',
      });
    }
    if (data.cycleEndYear - data.cycleStartYear > 20) {
      ctx.addIssue({
        code: 'custom',
        path: ['cycleEndYear'],
        message: 'Strategic planning cycle cannot exceed 20 financial years.',
      });
    }
    if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
  });
export type CreateStrategicPlanInput = z.infer<typeof createStrategicPlanInputSchema>;

export const createStrategicPlanVersionInputSchema = z
  .object({
    strategicPlanId: z.uuid(),
    title: z.string().trim().min(3).max(200),
    vision: z.string().trim().max(4000).nullable().optional(),
    mission: z.string().trim().max(4000).nullable().optional(),
    strategicPriorities: z.array(strategicPriorityItemSchema).max(25).default([]),
    effectiveFrom: isoDateStringSchema,
    effectiveTo: isoDateStringSchema.nullable().optional(),
    councilResolutionRef: z.string().trim().max(160).nullable().optional(),
    amendmentReason: z.string().trim().max(2000).nullable().optional(),
    documentId: z.uuid().nullable().optional(),
    cloneFromVersionId: z.uuid().nullable().optional(),
    isDemonstrationPlan: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.effectiveTo && data.effectiveTo <= data.effectiveFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveTo'],
        message: 'effectiveTo must be strictly after effectiveFrom.',
      });
    }
  });
export type CreateStrategicPlanVersionInput = z.infer<typeof createStrategicPlanVersionInputSchema>;

export const approveStrategicPlanVersionInputSchema = z.object({
  planVersionId: z.uuid(),
  councilResolutionRef: z.string().trim().min(2).max(160),
  approvalNotes: z.string().trim().max(2000).nullable().optional(),
  supersedePriorApproved: z.boolean().default(true),
  markAsAmended: z.boolean().default(false),
});
export type ApproveStrategicPlanVersionInput = z.infer<typeof approveStrategicPlanVersionInputSchema>;

export const upsertKeyPerformanceAreaInputSchema = z.object({
  planVersionId: z.uuid(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, {
      error: 'KPA code may contain only letters, numbers, dots, underscores, or hyphens.',
    }),
  name: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  displayOrder: z.number().int().min(0).max(500).default(0),
  weightPct: percentageWeightSchema.nullable().optional(),
  isDemonstrationKpa: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type UpsertKeyPerformanceAreaInput = z.infer<typeof upsertKeyPerformanceAreaInputSchema>;

export const upsertStrategicObjectiveInputSchema = z.object({
  planVersionId: z.uuid(),
  keyPerformanceAreaId: z.uuid(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, {
      error: 'Objective code may contain only letters, numbers, dots, underscores, or hyphens.',
    }),
  name: z.string().trim().min(3).max(240),
  description: z.string().trim().max(4000).nullable().optional(),
  expectedOutcome: z.string().trim().max(2000).nullable().optional(),
  ownerOrgUnitId: z.uuid().nullable().optional(),
  ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
  responsibleDepartment: z.string().trim().min(2).max(160),
  responsibleOfficialRef: z.string().trim().max(160).nullable().optional(),
  indicativeBudgetZar: nonNegativeZarSchema.nullable().optional(),
  priorityOrder: z.number().int().min(0).max(500).default(0),
  isSynthetic: z.boolean().default(false),
});
export type UpsertStrategicObjectiveInput = z.infer<typeof upsertStrategicObjectiveInputSchema>;

export const upsertStrategicProgrammeInputSchema = z
  .object({
    planVersionId: z.uuid(),
    code: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[A-Za-z0-9._-]+$/, {
        error: 'Programme code may contain only letters, numbers, dots, underscores, or hyphens.',
      }),
    name: z.string().trim().min(3).max(240),
    description: z.string().trim().max(4000).nullable().optional(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
    responsibleDepartment: z.string().trim().min(2).max(160),
    responsibleOfficialRef: z.string().trim().max(160).nullable().optional(),
    budgetReference: z.string().trim().max(120).nullable().optional(),
    indicativeAllocationZar: nonNegativeZarSchema.nullable().optional(),
    startDate: isoDateStringSchema.nullable().optional(),
    endDate: isoDateStringSchema.nullable().optional(),
    status: z.enum(PROGRAMME_STATUSES).default('planned'),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.startDate && data.endDate && data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'endDate must be on or after startDate.',
      });
    }
  });
export type UpsertStrategicProgrammeInput = z.infer<typeof upsertStrategicProgrammeInputSchema>;

export const upsertStrategicInitiativeInputSchema = z
  .object({
    strategicProgrammeId: z.uuid(),
    code: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[A-Za-z0-9._-]+$/, {
        error: 'Initiative code may contain only letters, numbers, dots, underscores, or hyphens.',
      }),
    name: z.string().trim().min(3).max(240),
    description: z.string().trim().max(4000).nullable().optional(),
    ownerOrgUnitId: z.uuid().nullable().optional(),
    ownerOrgUnitCode: z.string().trim().max(50).nullable().optional(),
    geoAreaId: z.uuid().nullable().optional(),
    wardCode: z.string().trim().max(64).nullable().optional(),
    indicativeBudgetZar: nonNegativeZarSchema.nullable().optional(),
    plannedStartDate: isoDateStringSchema.nullable().optional(),
    plannedEndDate: isoDateStringSchema.nullable().optional(),
    status: z.enum(INITIATIVE_STATUSES).default('planned'),
    isSynthetic: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.plannedStartDate && data.plannedEndDate && data.plannedEndDate < data.plannedStartDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['plannedEndDate'],
        message: 'plannedEndDate must be on or after plannedStartDate.',
      });
    }
  });
export type UpsertStrategicInitiativeInput = z.infer<typeof upsertStrategicInitiativeInputSchema>;

export const linkObjectiveToProgrammeInputSchema = z.object({
  strategicObjectiveId: z.uuid(),
  strategicProgrammeId: z.uuid(),
  contributionNotes: z.string().trim().max(1000).nullable().optional(),
  allocationWeightPct: percentageWeightSchema.nullable().optional(),
  isSynthetic: z.boolean().default(false),
});
export type LinkObjectiveToProgrammeInput = z.infer<typeof linkObjectiveToProgrammeInputSchema>;

/** Deterministic sorted-key canonical JSON serialisation for SHA-256 snapshot hashing. */
function canonicaliseValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicaliseValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicaliseValue(record[key]);
    }
    return sorted;
  }
  return value;
}

export interface StrategicPlanVersionSnapshotPayload {
  planCode: string;
  planType: StrategicPlanTypeCode;
  versionNumber: number;
  title: string;
  vision: string | null;
  mission: string | null;
  strategicPriorities: readonly StrategicPriorityItem[];
  effectiveFrom: string;
  effectiveTo: string | null;
  councilResolutionRef: string | null;
  isDemonstrationPlan: boolean;
}

/** Computes a deterministic lowercase 64-char SHA-256 fingerprint for a strategic plan version snapshot. */
export function computeStrategicPlanVersionSha256(payload: StrategicPlanVersionSnapshotPayload): string {
  const canonical = JSON.stringify(canonicaliseValue(payload));
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Exact ZAR summation using `decimal.js` (never floating point, AGENTS.md §4). */
export function sumIndicativeZar(amounts: readonly (string | null | undefined)[]): string {
  let total = new Decimal(0);
  for (const raw of amounts) {
    if (raw !== null && raw !== undefined && raw.trim() !== '') {
      total = total.plus(new Decimal(raw));
    }
  }
  return total.toFixed(2);
}
