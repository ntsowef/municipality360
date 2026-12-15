import { z } from 'zod';

/**
 * Canonical municipal entity types (Sprint 2 core + Phase 4-7 extension slots).
 */
export const CANONICAL_ENTITY_TYPES = [
  'service_request',
  'work_order',
  'asset_reference',
  'service_event',
  // Phase 4A Revenue canonical entities & extension slots
  'billing_account',
  'property_reference',
  'meter',
  'tariff',
  'meter_reading',
  'billing_record',
  'payment_transaction',
  'vending_transaction',
  // Phase 4C Indigent canonical extension slots
  'household',
  'indigent_application',
  'indigent_beneficiary',
  'subsidy_transaction',
  // Future Phase 5-6 extension slots
  'fleet_vehicle',
  'utility_node',
] as const;
export type CanonicalEntityType = (typeof CANONICAL_ENTITY_TYPES)[number];

export const PHASE3_CANONICAL_ENTITIES = [
  'service_request',
  'work_order',
  'asset_reference',
  'service_event',
] as const;
export type Phase3CanonicalEntity = (typeof PHASE3_CANONICAL_ENTITIES)[number];

export const CANONICAL_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type CanonicalPriority = (typeof CANONICAL_PRIORITIES)[number];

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
export type ServiceRequestStatus = (typeof SERVICE_REQUEST_STATUSES)[number];

export const WORK_ORDER_STATUSES = [
  'created',
  'scheduled',
  'dispatched',
  'in_progress',
  'on_hold',
  'completed',
  'verified',
  'closed',
  'reopened',
  'cancelled',
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const ASSET_OPERATIONAL_STATUSES = [
  'active',
  'degraded',
  'under_maintenance',
  'decommissioned',
  'unknown',
] as const;
export type AssetOperationalStatus = (typeof ASSET_OPERATIONAL_STATUSES)[number];

export const canonicalServiceRequestSchema = z.object({
  externalReference: z.string().trim().min(1).max(160),
  orgUnitId: z.uuid().nullable().optional(),
  municipalEntity: z.string().trim().max(160).nullable().optional(),
  department: z.string().trim().max(160).nullable().optional(),
  serviceCategory: z.string().trim().min(1).max(120),
  serviceSubcategory: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  priority: z.enum(CANONICAL_PRIORITIES).default('medium'),
  normalisedStatus: z.enum(SERVICE_REQUEST_STATUSES).default('open'),
  originalSourceStatus: z.string().trim().max(120).nullable().optional(),
  reportedAt: z.iso.datetime({ offset: true }),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  resolvedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  ward: z.string().trim().max(80).nullable().optional(),
  region: z.string().trim().max(120).nullable().optional(),
  geoAreaId: z.uuid().nullable().optional(),
  assetReferenceCode: z.string().trim().max(160).nullable().optional(),
  approvalRef: z.string().trim().max(120).nullable().optional(),
  extAttributes: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type CanonicalServiceRequestRecord = z.infer<typeof canonicalServiceRequestSchema>;

export const canonicalWorkOrderSchema = z.object({
  externalWorkOrderRef: z.string().trim().min(1).max(160),
  relatedServiceRequestRefs: z.array(z.string().trim().min(1).max(160)).max(50).default([]),
  orgUnitId: z.uuid().nullable().optional(),
  responsibleDepartment: z.string().trim().max(160).nullable().optional(),
  assignedTeamRef: z.string().trim().max(160).nullable().optional(),
  workCategory: z.string().trim().min(1).max(120),
  priority: z.enum(CANONICAL_PRIORITIES).default('medium'),
  normalisedStatus: z.enum(WORK_ORDER_STATUSES).default('created'),
  originalSourceStatus: z.string().trim().max(120).nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  startedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  completedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  resolutionSummary: z.string().trim().max(4000).nullable().optional(),
  completionEvidenceRefs: z.array(z.string().trim().min(1).max(255)).max(50).default([]),
  assetReferenceCode: z.string().trim().max(160).nullable().optional(),
  approvalRef: z.string().trim().max(120).nullable().optional(),
  extAttributes: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type CanonicalWorkOrderRecord = z.infer<typeof canonicalWorkOrderSchema>;

export const canonicalAssetReferenceSchema = z.object({
  externalAssetRef: z.string().trim().min(1).max(160),
  assetCategory: z.string().trim().min(1).max(120),
  assetName: z.string().trim().min(1).max(200),
  locationDescription: z.string().trim().max(500).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  ward: z.string().trim().max(80).nullable().optional(),
  region: z.string().trim().max(120).nullable().optional(),
  geoAreaId: z.uuid().nullable().optional(),
  orgUnitId: z.uuid().nullable().optional(),
  responsibleDepartment: z.string().trim().max(160).nullable().optional(),
  operationalStatus: z.enum(ASSET_OPERATIONAL_STATUSES).default('active'),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  extAttributes: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type CanonicalAssetReferenceRecord = z.infer<typeof canonicalAssetReferenceSchema>;

export const CANONICAL_REQUIRED_FIELDS: Record<Phase3CanonicalEntity, readonly string[]> = {
  service_request: ['externalReference', 'serviceCategory', 'reportedAt'],
  work_order: ['externalWorkOrderRef', 'workCategory'],
  asset_reference: ['externalAssetRef', 'assetCategory', 'assetName'],
  service_event: ['sourceReference', 'eventType', 'newStatus', 'sourceEventAt'],
};

export const CANONICAL_KNOWN_FIELDS: Record<Phase3CanonicalEntity, readonly string[]> = {
  service_request: [
    'externalReference',
    'orgUnitId',
    'municipalEntity',
    'department',
    'serviceCategory',
    'serviceSubcategory',
    'description',
    'priority',
    'normalisedStatus',
    'originalSourceStatus',
    'reportedAt',
    'sourceUpdatedAt',
    'resolvedAt',
    'latitude',
    'longitude',
    'ward',
    'region',
    'geoAreaId',
    'assetReferenceCode',
    'approvalRef',
    'extAttributes',
  ],
  work_order: [
    'externalWorkOrderRef',
    'relatedServiceRequestRefs',
    'orgUnitId',
    'responsibleDepartment',
    'assignedTeamRef',
    'workCategory',
    'priority',
    'normalisedStatus',
    'originalSourceStatus',
    'scheduledAt',
    'startedAt',
    'completedAt',
    'sourceUpdatedAt',
    'resolutionSummary',
    'completionEvidenceRefs',
    'assetReferenceCode',
    'approvalRef',
    'extAttributes',
  ],
  asset_reference: [
    'externalAssetRef',
    'assetCategory',
    'assetName',
    'locationDescription',
    'latitude',
    'longitude',
    'ward',
    'region',
    'geoAreaId',
    'orgUnitId',
    'responsibleDepartment',
    'operationalStatus',
    'sourceUpdatedAt',
    'extAttributes',
  ],
  service_event: [
    'sourceReference',
    'canonicalEntityType',
    'eventType',
    'previousStatus',
    'newStatus',
    'sourceEventAt',
    'sourceRecordedAt',
    'approvalRef',
  ],
};
