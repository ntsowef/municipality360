import { z } from 'zod';

export const SERVICE_DOMAINS = [
  'water',
  'electricity',
  'sanitation',
  'roads',
  'waste',
  'streetlights',
  'stormwater',
  'parks_recreation',
  'environmental',
  'other',
] as const;
export type ServiceDomainCode = (typeof SERVICE_DOMAINS)[number];

export const SERVICE_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type ServicePriorityCode = (typeof SERVICE_PRIORITIES)[number];

export const SERVICE_REQUEST_STATUSES = [
  'open',
  'acknowledged',
  'assigned',
  'in_progress',
  'on_hold',
  'resolved',
  'closed',
  'reopened',
  'cancelled',
] as const;
export type ServiceRequestStatusCode = (typeof SERVICE_REQUEST_STATUSES)[number];

export const SLA_CLOCK_MODES = ['calendar_hours', 'business_hours'] as const;
export type ServiceSlaClockMode = (typeof SLA_CLOCK_MODES)[number];

export const SERVICE_INDICATOR_TYPES = [
  'incorrect_routing',
  'potential_duplicate_cluster',
  'legitimate_repeat_complaint',
  'stale_request',
  'overdue_incident',
  'reopened_incident',
] as const;
export type ServiceIndicatorType = (typeof SERVICE_INDICATOR_TYPES)[number];

export const SERVICE_INDICATOR_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type ServiceIndicatorSeverity = (typeof SERVICE_INDICATOR_SEVERITIES)[number];

export const BACKLOG_AGEING_BUCKETS = ['lt_24h', 'h24_to_72h', 'd3_to_7d', 'd7_to_30d', 'gt_30d'] as const;
export type BacklogAgeingBucket = (typeof BACKLOG_AGEING_BUCKETS)[number];

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const CODE_RE = /^[A-Z0-9][A-Z0-9._-]{1,79}$/;

export const ServiceCategoryInputSchema = z.object({
  code: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(
      z
        .string()
        .regex(CODE_RE, 'Code must be 2–80 uppercase letters, digits, dots, hyphens, or underscores.'),
    ),
  name: z.string().trim().min(2).max(200),
  domain: z.enum(SERVICE_DOMAINS),
  parentCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(CODE_RE))
    .nullable()
    .optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  defaultPriority: z.enum(SERVICE_PRIORITIES).default('medium'),
  defaultOrgUnitCode: z.string().trim().max(80).nullable().optional(),
  expectedRoutingDepartment: z.string().trim().max(160).nullable().optional(),
  requiresCompletionEvidence: z.boolean().default(true),
  allowsMultipleWorkOrders: z.boolean().default(true),
  duplicateRadiusMeters: z.number().int().min(5).max(5000).default(50),
  duplicateWindowHours: z.number().int().min(1).max(720).default(24),
  isActive: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type ServiceCategoryInput = z.infer<typeof ServiceCategoryInputSchema>;

export const ServiceStandardInputSchema = z
  .object({
    standardCode: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(z.string().regex(CODE_RE, 'Standard code must be 2–80 uppercase characters.')),
    name: z.string().trim().min(2).max(200),
    serviceCategoryCode: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(z.string().regex(CODE_RE)),
    priority: z.enum(SERVICE_PRIORITIES),
    acknowledgementTargetMinutes: z.number().int().min(1).max(43200),
    responseTargetMinutes: z.number().int().min(1).max(86400),
    resolutionTargetMinutes: z.number().int().min(1).max(525600),
    staleThresholdHours: z.number().int().min(1).max(2160),
    clockMode: z.enum(SLA_CLOCK_MODES).default('calendar_hours'),
    effectiveFrom: z.string().regex(ISO_DATE_RE, 'effectiveFrom must be YYYY-MM-DD'),
    effectiveTo: z.string().regex(ISO_DATE_RE, 'effectiveTo must be YYYY-MM-DD').nullable().optional(),
    councilResolutionRef: z.string().trim().max(160).nullable().optional(),
    isDemonstrationTarget: z.boolean().default(true),
    isActive: z.boolean().default(true),
    isSynthetic: z.boolean().default(false),
  })
  .refine((v) => v.responseTargetMinutes >= v.acknowledgementTargetMinutes, {
    error: 'responseTargetMinutes must be greater than or equal to acknowledgementTargetMinutes.',
    path: ['responseTargetMinutes'],
  })
  .refine((v) => v.resolutionTargetMinutes >= v.responseTargetMinutes, {
    error: 'resolutionTargetMinutes must be greater than or equal to responseTargetMinutes.',
    path: ['resolutionTargetMinutes'],
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo > v.effectiveFrom, {
    error: 'effectiveTo must be strictly after effectiveFrom (half-open [effectiveFrom, effectiveTo)).',
    path: ['effectiveTo'],
  });
export type ServiceStandardInput = z.infer<typeof ServiceStandardInputSchema>;

export const ServiceRoutingConfigInputSchema = z.object({
  routingCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(CODE_RE, 'Routing code must be 2–80 uppercase characters.')),
  serviceCategoryCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(CODE_RE)),
  geoAreaCode: z.string().trim().max(64).nullable().optional(),
  priority: z.enum(SERVICE_PRIORITIES).nullable().optional(),
  orgUnitCode: z.string().trim().min(1).max(80),
  responsibleDepartment: z.string().trim().min(2).max(160),
  escalationOrgUnitCode: z.string().trim().max(80).nullable().optional(),
  autoRouteGroup: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().default(true),
  isSynthetic: z.boolean().default(false),
});
export type ServiceRoutingConfigInput = z.infer<typeof ServiceRoutingConfigInputSchema>;

export interface ServiceCategoryRecord {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  domain: ServiceDomainCode;
  defaultPriority: ServicePriorityCode;
  defaultOrgUnitId: string | null;
  expectedRoutingDepartment: string | null;
  requiresCompletionEvidence: boolean;
  allowsMultipleWorkOrders: boolean;
  duplicateRadiusMeters: number;
  duplicateWindowHours: number;
  isActive: boolean;
}

export interface ServiceStandardRecord {
  id: string;
  standardCode: string;
  name: string;
  serviceCategoryId: string;
  priority: ServicePriorityCode;
  acknowledgementTargetMinutes: number;
  responseTargetMinutes: number;
  resolutionTargetMinutes: number;
  staleThresholdHours: number;
  clockMode: ServiceSlaClockMode;
  effectiveFrom: string;
  effectiveTo: string | null;
  councilResolutionRef: string | null;
  isDemonstrationTarget: boolean;
  isActive: boolean;
}

export interface ServiceRoutingConfigRecord {
  id: string;
  routingCode: string;
  serviceCategoryId: string;
  geoAreaId: string | null;
  priority: ServicePriorityCode | null;
  orgUnitId: string;
  responsibleDepartment: string;
  escalationOrgUnitId: string | null;
  autoRouteGroup: string | null;
  isActive: boolean;
}

export interface ServiceRequestIntelligenceInput {
  id: string;
  externalReference: string;
  serviceCategory: string;
  serviceSubcategory: string | null;
  priority: ServicePriorityCode;
  normalisedStatus: ServiceRequestStatusCode;
  orgUnitId: string | null;
  department: string | null;
  geoAreaId: string | null;
  ward: string | null;
  region: string | null;
  assetReferenceId: string | null;
  latitude: number | null;
  longitude: number | null;
  reportedAt: string;
  sourceUpdatedAt: string | null;
  resolvedAt: string | null;
  lastSourceEventAt: string;
  isSynthetic: boolean;
}

export interface ServiceRequestIndicator {
  indicatorType: ServiceIndicatorType;
  severity: ServiceIndicatorSeverity;
  summary: string;
  /** Non-negotiable AGENTS.md C4 guardrail: always true; never automated ticket mutation. */
  indicatorOnly: true;
  isDemonstrationStandard: boolean;
  clusterId: string | null;
  relatedExternalRefs: string[];
  evidence: Record<string, string | number | boolean | null>;
}

export interface ServiceRequestIntelligenceItem {
  requestId: string;
  externalReference: string;
  serviceCategory: string;
  serviceSubcategory: string | null;
  resolvedCategoryCode: string | null;
  resolvedDomain: ServiceDomainCode | null;
  priority: ServicePriorityCode;
  normalisedStatus: ServiceRequestStatusCode;
  department: string | null;
  expectedDepartment: string | null;
  expectedOrgUnitId: string | null;
  routingConfigCode: string | null;
  ward: string | null;
  region: string | null;
  appliedStandardCode: string | null;
  appliedStandardIsDemonstration: boolean;
  resolutionTargetMinutes: number | null;
  elapsedMinutes: number;
  hoursSinceLastEvent: number;
  ageingBucket: BacklogAgeingBucket | null;
  isOpenBacklog: boolean;
  isSynthetic: boolean;
  indicators: ServiceRequestIndicator[];
}

export interface BacklogAgeingBucketCount {
  bucket: BacklogAgeingBucket;
  label: string;
  count: number;
}

export interface DepartmentRoutingSummary {
  department: string;
  totalRequests: number;
  openBacklogCount: number;
  incorrectRoutingCount: number;
  overdueCount: number;
  staleCount: number;
}

export interface WardRequestSummary {
  ward: string;
  region: string | null;
  totalRequests: number;
  openBacklogCount: number;
  overdueCount: number;
  potentialDuplicateCount: number;
  legitimateRepeatCount: number;
}

export interface ServiceRequestIntelligenceReport {
  asOf: string;
  totalRequestsEvaluated: number;
  openBacklogCount: number;
  resolvedCount: number;
  requestsWithIndicatorsCount: number;
  incorrectRoutingCount: number;
  potentialDuplicateCount: number;
  potentialDuplicateClusterCount: number;
  legitimateRepeatCount: number;
  staleRequestCount: number;
  overdueIncidentCount: number;
  reopenedIncidentCount: number;
  usesDemonstrationStandards: boolean;
  containsSyntheticData: boolean;
  ageingBuckets: BacklogAgeingBucketCount[];
  departmentSummaries: DepartmentRoutingSummary[];
  wardSummaries: WardRequestSummary[];
  items: ServiceRequestIntelligenceItem[];
}
