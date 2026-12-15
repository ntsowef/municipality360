export const SA_METRO_CODES = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;
export type SaMetroCode = (typeof SA_METRO_CODES)[number];

export interface MetroProfile {
  code: SaMetroCode;
  name: string;
  province: string;
  centerLat: number;
  centerLon: number;
  entities: readonly string[];
  departments: readonly string[];
}

export const SA_METRO_PROFILES: Record<SaMetroCode, MetroProfile> = {
  BUF: {
    code: 'BUF',
    name: 'Buffalo City Metropolitan Municipality',
    province: 'EC',
    centerLat: -33.0153,
    centerLon: 27.9116,
    entities: ['BCM-CORE', 'BCM-WATER'],
    departments: ['Water & Sanitation', 'Electricity & Energy', 'Roads & Stormwater'],
  },
  CPT: {
    code: 'CPT',
    name: 'City of Cape Town',
    province: 'WC',
    centerLat: -33.9249,
    centerLon: 18.4241,
    entities: ['CPT-CORE', 'CPT-WATER'],
    departments: ['Water & Sanitation', 'Energy Directorate', 'Urban Waste Management'],
  },
  EKU: {
    code: 'EKU',
    name: 'City of Ekurhuleni',
    province: 'GT',
    centerLat: -26.1774,
    centerLon: 28.3239,
    entities: ['EKU-CORE', 'ERWAT-SYNTH'],
    departments: ['Water & Sanitation', 'Energy', 'Customer Relations'],
  },
  ETH: {
    code: 'ETH',
    name: 'eThekwini Metropolitan Municipality',
    province: 'KZ',
    centerLat: -29.8587,
    centerLon: 31.0218,
    entities: ['ETH-CORE', 'EWS-SYNTH'],
    departments: ['Water & Sanitation', 'Electricity Unit', 'Cleansing & Solid Waste'],
  },
  JHB: {
    code: 'JHB',
    name: 'City of Johannesburg',
    province: 'GT',
    centerLat: -26.2041,
    centerLon: 28.0473,
    entities: ['JW-SYNTH', 'CP-SYNTH', 'JRA-SYNTH'],
    departments: ['Water Services', 'Electricity Services', 'Roads Agency'],
  },
  MAN: {
    code: 'MAN',
    name: 'Mangaung Metropolitan Municipality',
    province: 'FS',
    centerLat: -29.0852,
    centerLon: 26.1596,
    entities: ['MAN-CORE', 'CENTLEC-SYNTH'],
    departments: ['Engineering Services', 'Electricity', 'Solid Waste'],
  },
  NMA: {
    code: 'NMA',
    name: 'Nelson Mandela Bay Metropolitan Municipality',
    province: 'EC',
    centerLat: -33.9608,
    centerLon: 25.6022,
    entities: ['NMA-CORE', 'NMA-INFRA'],
    departments: ['Infrastructure & Engineering', 'Electricity & Energy', 'Public Health'],
  },
  TSH: {
    code: 'TSH',
    name: 'City of Tshwane',
    province: 'GT',
    centerLat: -25.7479,
    centerLon: 28.2293,
    entities: ['TSH-CORE', 'TSH-UTILITY'],
    departments: ['Utility Services', 'Roads & Transport', 'Customer Operations'],
  },
};

export type InjectedAnomalyType =
  | 'missing_work_order'
  | 'duplicate_transaction'
  | 'stale_work_order'
  | 'out_of_order_event'
  | 'status_mismatch'
  | 'invalid_asset_reference'
  | 'missing_mandatory_field'
  | 'delayed_synchronisation'
  | 'missing_acknowledgement'
  | 'missing_completion_evidence'
  | 'legitimate_repeat_complaint'
  | 'legitimate_one_to_many_work_orders';

export interface GroundTruthAnomalyLabel {
  recordRef: string;
  sourceSystem: 'SIMULATED_CRM' | 'SIMULATED_FSM';
  anomalyType: InjectedAnomalyType;
  isTrueAnomaly: boolean;
  notes: string;
}

export interface SyntheticCrmRecord {
  ticket_no: string | null;
  municipality_code: SaMetroCode;
  municipal_entity: string;
  department: string;
  service_category: string;
  service_subcategory: string;
  description: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  source_status: string;
  created_on: string;
  updated_on: string;
  resolved_on: string | null;
  latitude: number | null;
  longitude: number | null;
  ward_code: string;
  region_code: string;
  asset_ref: string | null;
  fsm_ack_received: boolean;
  is_synthetic: true;
  data_origin: 'synthetic';
  /** Present only when simulateSchemaDrift = true to exercise schema drift detection. */
  schema_v2_channel_code?: string;
}

export interface SyntheticFsmRecord {
  work_order_no: string;
  crm_ticket_no: string;
  municipality_code: SaMetroCode;
  department: string;
  assigned_team_ref: string;
  work_category: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  source_status: string;
  scheduled_date: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
  asset_ref: string | null;
  completion_evidence_refs: string[];
  resolution_summary: string | null;
  event_sequence: number;
  is_synthetic: true;
  data_origin: 'synthetic';
  schema_v2_dispatch_zone?: string;
}

export interface SyntheticMunicipalDataset {
  metroCode: SaMetroCode;
  seed: number;
  generatedAt: string;
  crmRecords: SyntheticCrmRecord[];
  fsmRecords: SyntheticFsmRecord[];
  groundTruth: GroundTruthAnomalyLabel[];
}

/** Deterministic 32-bit PRNG (Mulberry32) so synthetic datasets are 100% reproducible. */
function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const SERVICE_CATEGORIES = [
  { category: 'water', sub: 'burst_main', workCat: 'PIPE_REPAIR' },
  { category: 'water', sub: 'no_supply', workCat: 'PRESSURE_CHECK' },
  { category: 'electricity', sub: 'area_outage', workCat: 'SUBSTATION_FAULT' },
  { category: 'electricity', sub: 'streetlight', workCat: 'LIGHTING_MAINT' },
  { category: 'roads', sub: 'pothole', workCat: 'ROAD_PATCH' },
  { category: 'refuse', sub: 'missed_collection', workCat: 'ROUTE_SWEEP' },
] as const;

const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;

export interface GenerateSyntheticDatasetOptions {
  metroCode: SaMetroCode;
  seed?: number;
  recordCount?: number;
  baseTimestampIso?: string;
  includeSchemaDrift?: boolean;
}

/**
 * Generates deterministic, zero-PII synthetic CRM Service Requests and FSM Work Orders
 * covering valid flows AND every Phase 3 anomaly category with labelled ground truth.
 */
export function generateSyntheticMunicipalDataset(
  options: GenerateSyntheticDatasetOptions,
): SyntheticMunicipalDataset {
  const profile = SA_METRO_PROFILES[options.metroCode];
  const seed = options.seed ?? 20261214 + options.metroCode.charCodeAt(0) * 97;
  const count = Math.max(15, Math.min(options.recordCount ?? 40, 20_000));
  const baseMs = Date.parse(options.baseTimestampIso ?? '2026-12-01T08:00:00.000Z');
  const rng = createPrng(seed);

  const crmRecords: SyntheticCrmRecord[] = [];
  const fsmRecords: SyntheticFsmRecord[] = [];
  const groundTruth: GroundTruthAnomalyLabel[] = [];

  const pad = (n: number) => String(n).padStart(5, '0');

  for (let i = 1; i <= count; i += 1) {
    const ticketNo = `SYN-${profile.code}-SR-${pad(i)}`;
    const woNo = `SYN-${profile.code}-WO-${pad(i)}`;
    const svc = SERVICE_CATEGORIES[Math.floor(rng() * SERVICE_CATEGORIES.length)] ?? SERVICE_CATEGORIES[0];
    const entity = profile.entities[i % profile.entities.length] ?? `${profile.code}-CORE`;
    const dept = profile.departments[i % profile.departments.length] ?? 'Utility Services';
    const priority = PRIORITIES[Math.floor(rng() * PRIORITIES.length)] ?? 'MEDIUM';
    const wardNum = (i % 12) + 1;
    const regionNum = (i % 3) + 1;
    const createdMs = baseMs + i * 1_800_000;
    const createdIso = new Date(createdMs).toISOString();
    const updatedIso = new Date(createdMs + 3_600_000).toISOString();
    const completedIso = new Date(createdMs + 14_400_000).toISOString();
    const lat = Number((profile.centerLat + (rng() - 0.5) * 0.12).toFixed(6));
    const lon = Number((profile.centerLon + (rng() - 0.5) * 0.12).toFixed(6));
    const assetRef = `SYN-${profile.code}-AST-${pad((i % 200) + 1)}`;

    const baseCrm: SyntheticCrmRecord = {
      ticket_no: ticketNo,
      municipality_code: profile.code,
      municipal_entity: entity,
      department: dept,
      service_category: svc.category,
      service_subcategory: svc.sub,
      description: `Synthetic operational indicator record ${i} (${svc.category}/${svc.sub})`,
      priority,
      source_status: 'IN_PROGRESS',
      created_on: createdIso,
      updated_on: updatedIso,
      resolved_on: null,
      latitude: lat,
      longitude: lon,
      ward_code: `WARD-${String(wardNum).padStart(2, '0')}`,
      region_code: `REG-${String(regionNum).padStart(2, '0')}`,
      asset_ref: assetRef,
      fsm_ack_received: true,
      is_synthetic: true,
      data_origin: 'synthetic',
      ...(options.includeSchemaDrift ? { schema_v2_channel_code: 'PORTAL_V2' } : {}),
    };

    const makeFsm = (overrides: Partial<SyntheticFsmRecord> = {}): SyntheticFsmRecord => ({
      work_order_no: woNo,
      crm_ticket_no: ticketNo,
      municipality_code: profile.code,
      department: dept,
      assigned_team_ref: `TEAM-${profile.code}-${(i % 6) + 1}`,
      work_category: svc.workCat,
      priority,
      source_status: 'IN_PROGRESS',
      scheduled_date: createdIso.slice(0, 10),
      started_at: updatedIso,
      completed_at: null,
      updated_at: updatedIso,
      asset_ref: assetRef,
      completion_evidence_refs: [],
      resolution_summary: null,
      event_sequence: 1,
      is_synthetic: true,
      data_origin: 'synthetic',
      ...(options.includeSchemaDrift ? { schema_v2_dispatch_zone: `ZONE-${regionNum}` } : {}),
      ...overrides,
    });

    // Inject deterministic labelled scenarios on the first 12 indices (and every 25th thereafter)
    const pattern = i <= 12 ? i : i % 25;

    if (pattern === 2) {
      // Missing destination work order (M360-R002)
      crmRecords.push({ ...baseCrm, fsm_ack_received: false });
      groundTruth.push({
        recordRef: ticketNo,
        sourceSystem: 'SIMULATED_CRM',
        anomalyType: 'missing_work_order',
        isTrueAnomaly: true,
        notes: 'CRM service request has no matching FSM work order after grace window.',
      });
    } else if (pattern === 3) {
      // Duplicate FSM work order (M360-R001)
      crmRecords.push(baseCrm);
      fsmRecords.push(makeFsm());
      fsmRecords.push(makeFsm({ work_order_no: `${woNo}-DUP`, event_sequence: 2 }));
      groundTruth.push({
        recordRef: `${woNo}-DUP`,
        sourceSystem: 'SIMULATED_FSM',
        anomalyType: 'duplicate_transaction',
        isTrueAnomaly: true,
        notes: 'Duplicate FSM work order referencing identical CRM ticket.',
      });
    } else if (pattern === 4) {
      // Stale work order (M360-R003)
      const staleCreated = new Date(baseMs - 18 * 86_400_000).toISOString();
      crmRecords.push({ ...baseCrm, created_on: staleCreated, updated_on: staleCreated });
      fsmRecords.push(makeFsm({ started_at: staleCreated, updated_at: staleCreated, source_status: 'OPEN' }));
      groundTruth.push({
        recordRef: woNo,
        sourceSystem: 'SIMULATED_FSM',
        anomalyType: 'stale_work_order',
        isTrueAnomaly: true,
        notes: 'Open FSM work order with 18 days without status movement.',
      });
    } else if (pattern === 5) {
      // Status mismatch: FSM completed while CRM remains open (M360-R004)
      crmRecords.push({ ...baseCrm, source_status: 'OPEN' });
      fsmRecords.push(
        makeFsm({
          source_status: 'COMPLETED',
          completed_at: completedIso,
          updated_at: completedIso,
          completion_evidence_refs: [`EVD-${woNo}-PHOTO1`],
          resolution_summary: 'Synthetic repair verified in FSM.',
        }),
      );
      groundTruth.push({
        recordRef: ticketNo,
        sourceSystem: 'SIMULATED_CRM',
        anomalyType: 'status_mismatch',
        isTrueAnomaly: true,
        notes: 'FSM reports COMPLETED while CRM remains OPEN.',
      });
    } else if (pattern === 6) {
      // Missing mandatory field in CRM (M360-R005)
      crmRecords.push({ ...baseCrm, ticket_no: null });
      groundTruth.push({
        recordRef: `CRM-ROW-${i}`,
        sourceSystem: 'SIMULATED_CRM',
        anomalyType: 'missing_mandatory_field',
        isTrueAnomaly: true,
        notes: 'Mandatory ticket_no omitted in source CRM payload.',
      });
    } else if (pattern === 7) {
      // Invalid external asset reference (M360-R006)
      crmRecords.push({ ...baseCrm, asset_ref: 'INVALID-ASSET-999999' });
      fsmRecords.push(makeFsm({ asset_ref: 'INVALID-ASSET-999999' }));
      groundTruth.push({
        recordRef: woNo,
        sourceSystem: 'SIMULATED_FSM',
        anomalyType: 'invalid_asset_reference',
        isTrueAnomaly: true,
        notes: 'Asset reference does not exist in registered municipal asset inventory.',
      });
    } else if (pattern === 8) {
      // Missing completion evidence (M360-R010)
      crmRecords.push({ ...baseCrm, source_status: 'RESOLVED', resolved_on: completedIso });
      fsmRecords.push(
        makeFsm({
          source_status: 'COMPLETED',
          completed_at: completedIso,
          updated_at: completedIso,
          completion_evidence_refs: [],
        }),
      );
      groundTruth.push({
        recordRef: woNo,
        sourceSystem: 'SIMULATED_FSM',
        anomalyType: 'missing_completion_evidence',
        isTrueAnomaly: true,
        notes: 'Work order marked COMPLETED without mandatory completion evidence reference.',
      });
    } else if (pattern === 9) {
      // Out-of-order delayed event (newer event followed by older timestamp)
      crmRecords.push({ ...baseCrm, source_status: 'RESOLVED', resolved_on: completedIso });
      fsmRecords.push(
        makeFsm({
          source_status: 'COMPLETED',
          completed_at: completedIso,
          updated_at: completedIso,
          completion_evidence_refs: [`EVD-${woNo}-1`],
          event_sequence: 2,
        }),
      );
      fsmRecords.push(
        makeFsm({
          source_status: 'DISPATCHED',
          completed_at: null,
          updated_at: createdIso,
          event_sequence: 1,
        }),
      );
      groundTruth.push({
        recordRef: woNo,
        sourceSystem: 'SIMULATED_FSM',
        anomalyType: 'out_of_order_event',
        isTrueAnomaly: true,
        notes: 'Delayed DISPATCHED event arrives after COMPLETED event; must not overwrite newer state.',
      });
    } else if (pattern === 10) {
      // Legitimate 1-to-many work orders (not an anomaly — false-positive control!)
      crmRecords.push(baseCrm);
      fsmRecords.push(makeFsm({ work_order_no: `${woNo}-PHASE1`, work_category: 'ISOLATION_VALVE' }));
      fsmRecords.push(makeFsm({ work_order_no: `${woNo}-PHASE2`, work_category: 'MAIN_EXCAVATION' }));
      groundTruth.push({
        recordRef: ticketNo,
        sourceSystem: 'SIMULATED_FSM',
        anomalyType: 'legitimate_one_to_many_work_orders',
        isTrueAnomaly: false,
        notes: 'Legitimate multi-trade 1-to-many work orders for one burst main incident.',
      });
    } else if (pattern === 11) {
      // Legitimate repeat citizen complaints referencing same infrastructure location (not an anomaly)
      crmRecords.push(baseCrm);
      crmRecords.push({
        ...baseCrm,
        ticket_no: `${ticketNo}-RPT`,
        created_on: new Date(createdMs + 600_000).toISOString(),
        description: `Secondary resident report for same incident (${svc.category}/${svc.sub})`,
      });
      fsmRecords.push(makeFsm());
      groundTruth.push({
        recordRef: `${ticketNo}-RPT`,
        sourceSystem: 'SIMULATED_CRM',
        anomalyType: 'legitimate_repeat_complaint',
        isTrueAnomaly: false,
        notes: 'Legitimate second citizen complaint linked to the same incident.',
      });
    } else if (pattern === 12) {
      // Missing integration acknowledgement (M360-R012) + delayed sync
      crmRecords.push({ ...baseCrm, fsm_ack_received: false });
      fsmRecords.push(makeFsm({ updated_at: new Date(createdMs + 28_800_000).toISOString() }));
      groundTruth.push({
        recordRef: ticketNo,
        sourceSystem: 'SIMULATED_CRM',
        anomalyType: 'missing_acknowledgement',
        isTrueAnomaly: true,
        notes: 'CRM dispatch never received FSM acknowledgement within SLA window.',
      });
    } else {
      // Normal healthy 1-to-1 matched record
      crmRecords.push({
        ...baseCrm,
        source_status: 'RESOLVED',
        resolved_on: completedIso,
        updated_on: completedIso,
      });
      fsmRecords.push(
        makeFsm({
          source_status: 'COMPLETED',
          completed_at: completedIso,
          updated_at: completedIso,
          completion_evidence_refs: [`EVD-${woNo}-OK`],
          resolution_summary: 'Synthetic operational work completed within target.',
        }),
      );
    }
  }

  return {
    metroCode: profile.code,
    seed,
    generatedAt: new Date(baseMs).toISOString(),
    crmRecords,
    fsmRecords,
    groundTruth,
  };
}
