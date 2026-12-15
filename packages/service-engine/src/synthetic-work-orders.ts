import type { ServiceMetroCode } from './synthetic-service.js';
import type { ServicePriorityCode } from './types.js';
import type { WorkOrderGroundTruthItem, WorkOrderStatusCode } from './work-order-reconciliation.js';

export interface SyntheticServiceWorkOrderFixture {
  externalWorkOrderRef: string;
  /** External reference of matching Sprint 4 CanonicalServiceRequest (or non-existent for orphan test). */
  serviceRequestExternalRef: string | null;
  relatedServiceRequestRefs: string[];
  orgUnitCode: string;
  responsibleDepartment: string;
  assignedTeamRef: string;
  workCategory: string;
  priority: ServicePriorityCode;
  normalisedStatus: WorkOrderStatusCode;
  originalSourceStatus: string;
  scheduledAt: string;
  startedAt: string | null;
  completedAt: string | null;
  sourceUpdatedAt: string;
  lastSourceEventAt: string;
  resolutionSummary: string | null;
  completionEvidenceRefs: string[];
  expectedScenarioTag:
    | 'clean_matched'
    | 'legitimate_multi_wo_isolation'
    | 'legitimate_multi_wo_excavation'
    | 'duplicate_wo_a'
    | 'duplicate_wo_b'
    | 'stale_work_order'
    | 'status_inconsistency_wo_completed'
    | 'missing_completion_evidence'
    | 'orphan_work_order';
  isSynthetic: true;
}

export interface SyntheticServiceWorkOrdersDataset {
  metroCode: ServiceMetroCode;
  asOfIso: string;
  isSynthetic: true;
  workOrders: SyntheticServiceWorkOrderFixture[];
  expectedGroundTruth: WorkOrderGroundTruthItem[];
}

function shiftIso(baseIso: string, deltaHours: number): string {
  return new Date(Date.parse(baseIso) + deltaHours * 3_600_000).toISOString();
}

/**
 * Generates deterministic, zero-PII synthetic `CanonicalWorkOrder` fixtures paired with Sprint 4's
 * 12 synthetic `CanonicalServiceRequest` records across all 8 South African metros (AGENTS.md C7, C8).
 *
 * Scenarios covered (with exact labelled ground truth):
 * - Clean matched work orders (SR 4001, 4002, 4003, 4004, 4005, 4012)
 * - Legitimate multi-work-order dispatch on SR 4006 (WATER-BURST, allowsMultipleWorkOrders=true:
 *   isolation crew + excavation repair crew -> NOT flagged as duplicate!)
 * - Missing work order on SR 4007 (open WATER-BURST past grace window with 0 WOs)
 * - Duplicate work order on SR 4008 (ROADS-POTHOLE, allowsMultipleWorkOrders=false: 2 open WOs)
 * - Stale open work order on SR 4009 (ELEC-OUTAGE WO untouched 24h > 6h stale threshold)
 * - Status inconsistency on SR 4010 (reopened SAN-SEWER while linked WO remains completed > 60m)
 * - Missing completion evidence on SR 4011 (completed SAN-SEWER WO with zero evidence refs)
 * - Orphan work order WO-9999 referencing unknown SR-9999
 */
export function generateSyntheticServiceWorkOrders(
  metroCode: ServiceMetroCode,
  asOfIso = '2026-11-15T10:00:00.000Z',
): SyntheticServiceWorkOrdersDataset {
  const srRef = (num: number): string => `SR-${metroCode}-2026-${num}`;
  const woRef = (num: number): string => `WO-${metroCode}-2026-${num}`;

  const workOrders: SyntheticServiceWorkOrderFixture[] = [
    // Clean matched WO for SR 4001 (Water Leak, in_progress)
    {
      externalWorkOrderRef: woRef(5001),
      serviceRequestExternalRef: srRef(4001),
      relatedServiceRequestRefs: [srRef(4001)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'WATER-VALVE-TEAM-A',
      workCategory: 'WATER-LEAK-REPAIR',
      priority: 'medium',
      normalisedStatus: 'in_progress',
      originalSourceStatus: 'IN_PROGRESS',
      scheduledAt: shiftIso(asOfIso, -5),
      startedAt: shiftIso(asOfIso, -4),
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -2),
      lastSourceEventAt: shiftIso(asOfIso, -2),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'clean_matched',
      isSynthetic: true,
    },
    // Clean completed WO with evidence for SR 4002 (Waste Missed, resolved)
    {
      externalWorkOrderRef: woRef(5002),
      serviceRequestExternalRef: srRef(4002),
      relatedServiceRequestRefs: [srRef(4002)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Solid Waste Management',
      assignedTeamRef: 'WASTE-SWEEP-CREW-1',
      workCategory: 'WASTE-SWEEP',
      priority: 'medium',
      normalisedStatus: 'completed',
      originalSourceStatus: 'COMPLETED',
      scheduledAt: shiftIso(asOfIso, -26),
      startedAt: shiftIso(asOfIso, -20),
      completedAt: shiftIso(asOfIso, -12),
      sourceUpdatedAt: shiftIso(asOfIso, -12),
      lastSourceEventAt: shiftIso(asOfIso, -12),
      resolutionSummary: 'Synthetic missed route serviced and logged.',
      completionEvidenceRefs: [`s3://synth-evidence/${metroCode}/wo-5002-signoff.pdf`],
      expectedScenarioTag: 'clean_matched',
      isSynthetic: true,
    },
    // Clean dispatched WO for SR 4003 (Stormwater Blocked)
    {
      externalWorkOrderRef: woRef(5003),
      serviceRequestExternalRef: srRef(4003),
      relatedServiceRequestRefs: [srRef(4003)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Roads & Stormwater Directorate',
      assignedTeamRef: 'STORM-JETVAC-1',
      workCategory: 'STORMWATER-CLEARING',
      priority: 'medium',
      normalisedStatus: 'dispatched',
      originalSourceStatus: 'DISPATCHED',
      scheduledAt: shiftIso(asOfIso, -10),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -3),
      lastSourceEventAt: shiftIso(asOfIso, -3),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'clean_matched',
      isSynthetic: true,
    },
    // Clean scheduled WO for SR 4004 (Streetlight)
    {
      externalWorkOrderRef: woRef(5004),
      serviceRequestExternalRef: srRef(4004),
      relatedServiceRequestRefs: [srRef(4004)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Electricity & Energy Directorate',
      assignedTeamRef: 'ELEC-STREETLIGHT-2',
      workCategory: 'STREETLIGHT-LUMINAIRE',
      priority: 'medium',
      normalisedStatus: 'scheduled',
      originalSourceStatus: 'SCHEDULED',
      scheduledAt: shiftIso(asOfIso, -12),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -4),
      lastSourceEventAt: shiftIso(asOfIso, -4),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'clean_matched',
      isSynthetic: true,
    },
    // Clean dispatched WO for SR 4005 (Water Burst — misrouted SR, but WO dispatched on time)
    {
      externalWorkOrderRef: woRef(5005),
      serviceRequestExternalRef: srRef(4005),
      relatedServiceRequestRefs: [srRef(4005)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'WATER-BURST-RESPONSE',
      workCategory: 'BURST-MAIN-REPAIR',
      priority: 'critical',
      normalisedStatus: 'dispatched',
      originalSourceStatus: 'DISPATCHED',
      scheduledAt: shiftIso(asOfIso, -3),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -2),
      lastSourceEventAt: shiftIso(asOfIso, -2),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'clean_matched',
      isSynthetic: true,
    },
    // LEGITIMATE MULTI-WORK-ORDER #1 on SR 4006 (Burst Main — Valve Isolation Crew)
    {
      externalWorkOrderRef: woRef(5006),
      serviceRequestExternalRef: srRef(4006),
      relatedServiceRequestRefs: [srRef(4006)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'WATER-ISOLATION-CREW',
      workCategory: 'VALVE-ISOLATION',
      priority: 'critical',
      normalisedStatus: 'in_progress',
      originalSourceStatus: 'IN_PROGRESS',
      scheduledAt: shiftIso(asOfIso, -4),
      startedAt: shiftIso(asOfIso, -3),
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -1),
      lastSourceEventAt: shiftIso(asOfIso, -1),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'legitimate_multi_wo_isolation',
      isSynthetic: true,
    },
    // LEGITIMATE MULTI-WORK-ORDER #2 on SR 4006 (Burst Main — Excavation & Pipe Repair Crew)
    {
      externalWorkOrderRef: woRef(5007),
      serviceRequestExternalRef: srRef(4006),
      relatedServiceRequestRefs: [srRef(4006)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'WATER-EXCAVATION-CREW',
      workCategory: 'PIPE-EXCAVATION-REPAIR',
      priority: 'critical',
      normalisedStatus: 'scheduled',
      originalSourceStatus: 'SCHEDULED',
      scheduledAt: shiftIso(asOfIso, -3),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -1),
      lastSourceEventAt: shiftIso(asOfIso, -1),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'legitimate_multi_wo_excavation',
      isSynthetic: true,
    },
    // NOTE: SR 4007 intentionally has ZERO work orders -> MISSING_WORK_ORDER!

    // DUPLICATE WORK ORDERS #1 & #2 on SR 4008 (Roads Pothole — single-WO category, same team!)
    {
      externalWorkOrderRef: woRef(5008),
      serviceRequestExternalRef: srRef(4008),
      relatedServiceRequestRefs: [srRef(4008)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Roads & Stormwater Directorate',
      assignedTeamRef: 'ROADS-PATCH-CREW-1',
      workCategory: 'POTHOLE-COLDMIX',
      priority: 'medium',
      normalisedStatus: 'scheduled',
      originalSourceStatus: 'SCHEDULED',
      scheduledAt: shiftIso(asOfIso, -20),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -10),
      lastSourceEventAt: shiftIso(asOfIso, -10),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'duplicate_wo_a',
      isSynthetic: true,
    },
    {
      externalWorkOrderRef: woRef(5009),
      serviceRequestExternalRef: srRef(4008),
      relatedServiceRequestRefs: [srRef(4008)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Roads & Stormwater Directorate',
      assignedTeamRef: 'ROADS-PATCH-CREW-1',
      workCategory: 'POTHOLE-COLDMIX',
      priority: 'medium',
      normalisedStatus: 'dispatched',
      originalSourceStatus: 'DISPATCHED',
      scheduledAt: shiftIso(asOfIso, -18),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -8),
      lastSourceEventAt: shiftIso(asOfIso, -8),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'duplicate_wo_b',
      isSynthetic: true,
    },
    // STALE WORK ORDER on SR 4009 (Feeder Power Outage — untouched 24h > 6h stale threshold!)
    {
      externalWorkOrderRef: woRef(5010),
      serviceRequestExternalRef: srRef(4009),
      relatedServiceRequestRefs: [srRef(4009)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Electricity & Energy Directorate',
      assignedTeamRef: 'HV-FEEDER-CREW-1',
      workCategory: 'FEEDER-FAULT-REPAIR',
      priority: 'critical',
      normalisedStatus: 'in_progress',
      originalSourceStatus: 'IN_PROGRESS',
      scheduledAt: shiftIso(asOfIso, -35),
      startedAt: shiftIso(asOfIso, -30),
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -24),
      lastSourceEventAt: shiftIso(asOfIso, -24),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'stale_work_order',
      isSynthetic: true,
    },
    // STATUS INCONSISTENCY on SR 4010 (SR reopened while only WO is marked completed 6h ago — has evidence)
    {
      externalWorkOrderRef: woRef(5011),
      serviceRequestExternalRef: srRef(4010),
      relatedServiceRequestRefs: [srRef(4010)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'SEWER-JET-CREW-2',
      workCategory: 'SEWER-UNBLOCK',
      priority: 'high',
      normalisedStatus: 'completed',
      originalSourceStatus: 'COMPLETED',
      scheduledAt: shiftIso(asOfIso, -18),
      startedAt: shiftIso(asOfIso, -14),
      completedAt: shiftIso(asOfIso, -6),
      sourceUpdatedAt: shiftIso(asOfIso, -6),
      lastSourceEventAt: shiftIso(asOfIso, -6),
      resolutionSummary: 'Synthetic blockage rodded; citizen subsequently reported recurrence.',
      completionEvidenceRefs: [`s3://synth-evidence/${metroCode}/wo-5011-photo.jpg`],
      expectedScenarioTag: 'status_inconsistency_wo_completed',
      isSynthetic: true,
    },
    // MISSING COMPLETION EVIDENCE on SR 4011 (Resolved sewer blockage, completed WO has 0 evidence refs!)
    {
      externalWorkOrderRef: woRef(5012),
      serviceRequestExternalRef: srRef(4011),
      relatedServiceRequestRefs: [srRef(4011)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'SEWER-JET-CREW-1',
      workCategory: 'SEWER-UNBLOCK',
      priority: 'high',
      normalisedStatus: 'completed',
      originalSourceStatus: 'COMPLETED',
      scheduledAt: shiftIso(asOfIso, -238),
      startedAt: shiftIso(asOfIso, -234),
      completedAt: shiftIso(asOfIso, -228),
      sourceUpdatedAt: shiftIso(asOfIso, -228),
      lastSourceEventAt: shiftIso(asOfIso, -228),
      resolutionSummary: 'Synthetic prior sewer clearance closed without photo/sign-off evidence.',
      completionEvidenceRefs: [],
      expectedScenarioTag: 'missing_completion_evidence',
      isSynthetic: true,
    },
    // Clean dispatched WO for SR 4012 (Legitimate repeat sewer overflow)
    {
      externalWorkOrderRef: woRef(5013),
      serviceRequestExternalRef: srRef(4012),
      relatedServiceRequestRefs: [srRef(4012)],
      orgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Utility',
      assignedTeamRef: 'SEWER-JET-CREW-1',
      workCategory: 'SEWER-UNBLOCK',
      priority: 'high',
      normalisedStatus: 'dispatched',
      originalSourceStatus: 'DISPATCHED',
      scheduledAt: shiftIso(asOfIso, -4),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -2),
      lastSourceEventAt: shiftIso(asOfIso, -2),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'clean_matched',
      isSynthetic: true,
    },
    // ORPHAN WORK ORDER referencing unknown SR 9999
    {
      externalWorkOrderRef: woRef(9999),
      serviceRequestExternalRef: null,
      relatedServiceRequestRefs: [srRef(9999)],
      orgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Roads & Stormwater Directorate',
      assignedTeamRef: 'ROADS-PATCH-CREW-2',
      workCategory: 'POTHOLE-COLDMIX',
      priority: 'low',
      normalisedStatus: 'created',
      originalSourceStatus: 'CREATED',
      scheduledAt: shiftIso(asOfIso, -4),
      startedAt: null,
      completedAt: null,
      sourceUpdatedAt: shiftIso(asOfIso, -3),
      lastSourceEventAt: shiftIso(asOfIso, -3),
      resolutionSummary: null,
      completionEvidenceRefs: [],
      expectedScenarioTag: 'orphan_work_order',
      isSynthetic: true,
    },
  ];

  const expectedGroundTruth: WorkOrderGroundTruthItem[] = [
    { findingType: 'missing_work_order', targetRef: srRef(4007) },
    { findingType: 'duplicate_work_order', targetRef: srRef(4008) },
    { findingType: 'stale_work_order', targetRef: srRef(4009) },
    { findingType: 'status_inconsistency', targetRef: srRef(4010) },
    { findingType: 'missing_completion_evidence', targetRef: srRef(4011) },
    { findingType: 'orphan_work_order', targetRef: woRef(9999) },
  ];

  return {
    metroCode,
    asOfIso,
    isSynthetic: true,
    workOrders,
    expectedGroundTruth,
  };
}
