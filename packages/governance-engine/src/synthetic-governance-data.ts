import Decimal from 'decimal.js';

import {
  computeStrategicPlanVersionSha256,
  type InitiativeStatusCode,
  type ProgrammeStatusCode,
  type StrategicPlanTypeCode,
  type StrategicPlanVersionStatusCode,
  type StrategicPriorityItem,
} from './types.js';

/** The eight South African metropolitan municipalities supported in synthetic demonstrations. */
export const GOVERNANCE_METRO_CODES = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;
export type GovernanceMetroCode = (typeof GOVERNANCE_METRO_CODES)[number];

interface SyntheticMetroGovernanceProfile {
  metroCode: GovernanceMetroCode;
  municipalityName: string;
  entityName: string;
  budgetScaleFactor: number;
  primaryWardCode: string;
  secondaryWardCode: string;
}

const METRO_PROFILES: Record<GovernanceMetroCode, SyntheticMetroGovernanceProfile> = {
  BUF: {
    metroCode: 'BUF',
    municipalityName: 'Buffalo City Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Buffalo City Core Administration',
    budgetScaleFactor: 0.72,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-04',
  },
  CPT: {
    metroCode: 'CPT',
    municipalityName: 'City of Cape Town Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Cape Town Core Administration',
    budgetScaleFactor: 1.85,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-05',
  },
  EKU: {
    metroCode: 'EKU',
    municipalityName: 'City of Ekurhuleni Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Ekurhuleni Core Administration',
    budgetScaleFactor: 1.55,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-03',
  },
  ETH: {
    metroCode: 'ETH',
    municipalityName: 'eThekwini Metropolitan Municipality (Synthetic Demo)',
    entityName: 'eThekwini Core Administration',
    budgetScaleFactor: 1.68,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-06',
  },
  JHB: {
    metroCode: 'JHB',
    municipalityName: 'City of Johannesburg Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Johannesburg Core & Trading Entities',
    budgetScaleFactor: 2.15,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-02',
  },
  MAN: {
    metroCode: 'MAN',
    municipalityName: 'Mangaung Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Mangaung Core Administration',
    budgetScaleFactor: 0.65,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-02',
  },
  NMA: {
    metroCode: 'NMA',
    municipalityName: 'Nelson Mandela Bay Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Nelson Mandela Bay Core Administration',
    budgetScaleFactor: 1.0,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-02',
  },
  TSH: {
    metroCode: 'TSH',
    municipalityName: 'City of Tshwane Metropolitan Municipality (Synthetic Demo)',
    entityName: 'Tshwane Core Administration',
    budgetScaleFactor: 1.48,
    primaryWardCode: 'WARD-01',
    secondaryWardCode: 'WARD-03',
  },
};

export interface SyntheticKpaFixture {
  code: string;
  name: string;
  description: string;
  displayOrder: number;
  weightPct: string;
  isDemonstrationKpa: true;
  isSynthetic: true;
}

export interface SyntheticObjectiveFixture {
  code: string;
  kpaCode: string;
  name: string;
  description: string;
  expectedOutcome: string;
  ownerOrgUnitCode: string;
  responsibleDepartment: string;
  responsibleOfficialRef: string;
  indicativeBudgetZar: string;
  priorityOrder: number;
  isSynthetic: true;
}

export interface SyntheticInitiativeFixture {
  code: string;
  name: string;
  description: string;
  ownerOrgUnitCode: string;
  wardCode: string;
  indicativeBudgetZar: string;
  plannedStartDate: string;
  plannedEndDate: string;
  status: InitiativeStatusCode;
  isSynthetic: true;
}

export interface SyntheticProgrammeFixture {
  code: string;
  name: string;
  description: string;
  ownerOrgUnitCode: string;
  responsibleDepartment: string;
  responsibleOfficialRef: string;
  budgetReference: string;
  indicativeAllocationZar: string;
  startDate: string;
  endDate: string;
  status: ProgrammeStatusCode;
  initiatives: SyntheticInitiativeFixture[];
  isSynthetic: true;
}

export interface SyntheticObjectiveProgrammeLinkFixture {
  objectiveCode: string;
  programmeCode: string;
  contributionNotes: string;
  allocationWeightPct: string;
  isSynthetic: true;
}

export interface SyntheticStrategicPlanVersionFixture {
  versionNumber: number;
  title: string;
  status: StrategicPlanVersionStatusCode;
  vision: string;
  mission: string;
  strategicPriorities: StrategicPriorityItem[];
  effectiveFrom: string;
  effectiveTo: string;
  councilResolutionRef: string | null;
  amendmentReason: string | null;
  submittedBy: string | null;
  approvedBy: string | null;
  snapshotSha256: string;
  isDemonstrationPlan: true;
  isSynthetic: true;
  kpas: SyntheticKpaFixture[];
  objectives: SyntheticObjectiveFixture[];
  programmes: SyntheticProgrammeFixture[];
  links: SyntheticObjectiveProgrammeLinkFixture[];
}

export interface SyntheticStrategicPlanFixture {
  code: string;
  name: string;
  planType: StrategicPlanTypeCode;
  municipalEntity: string;
  ownerOrgUnitCode: string;
  cycleStartYear: number;
  cycleEndYear: number;
  description: string;
  isSynthetic: true;
  versions: SyntheticStrategicPlanVersionFixture[];
}

export interface SyntheticGovernanceDataset {
  metroCode: GovernanceMetroCode;
  municipalityName: string;
  isSynthetic: true;
  isDemonstrationData: true;
  disclaimer: string;
  plans: SyntheticStrategicPlanFixture[];
}

function scaledZar(baseMillions: number, factor: number): string {
  return new Decimal(baseMillions)
    .mul(1_000_000)
    .mul(factor)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

/**
 * Generates a deterministic, zero-PII synthetic Strategic Planning & IDP baseline for any of the 8 SA metros.
 * All figures, KPAs, and targets are fictional demonstration data (`isSynthetic: true`, `AGENTS.md` C7 & C9).
 */
export function generateSyntheticGovernanceDataset(
  metroCode: GovernanceMetroCode,
): SyntheticGovernanceDataset {
  const profile = METRO_PROFILES[metroCode];
  const f = profile.budgetScaleFactor;

  const idpPriorities: StrategicPriorityItem[] = [
    {
      code: 'PRI-01',
      title: 'Reliable Water, Sanitation & Electricity Trading Services (Demo)',
      description:
        'Reduce technical outages and strengthen preventative infrastructure maintenance across trading services.',
    },
    {
      code: 'PRI-02',
      title: 'Revenue Completeness & Billing Integrity (Demo)',
      description:
        'Strengthen meter-to-cash completeness, valuation alignment, and transparent financial management.',
    },
    {
      code: 'PRI-03',
      title: 'Responsive Service Delivery & Ward Visibility (Demo)',
      description:
        'Track service request turnaround and field work order verification across municipal wards.',
    },
    {
      code: 'PRI-04',
      title: 'Equitable Indigent Support & Free Basic Services (Demo)',
      description: 'Assure fair, auditable subsidy allocation to qualifying indigent households.',
    },
    {
      code: 'PRI-05',
      title: 'Verifiable Governance, Evidence & Audit Readiness (Demo)',
      description:
        'Anchor every reported performance indicator to verifiable source evidence and risk controls.',
    },
  ];

  const kpas: SyntheticKpaFixture[] = [
    {
      code: 'KPA-BSD',
      name: 'Basic Service Delivery & Infrastructure Assurance (Demo)',
      description:
        'Fictional demonstration KPA covering water, sanitation, electricity, and municipal service reliability.',
      displayOrder: 1,
      weightPct: '35.00',
      isDemonstrationKpa: true,
      isSynthetic: true,
    },
    {
      code: 'KPA-MFV',
      name: 'Municipal Financial Viability & Revenue Integrity (Demo)',
      description:
        'Fictional demonstration KPA covering revenue completeness, billing assurance, and budget execution.',
      displayOrder: 2,
      weightPct: '25.00',
      isDemonstrationKpa: true,
      isSynthetic: true,
    },
    {
      code: 'KPA-GGP',
      name: 'Good Governance, Evidence & Audit Readiness (Demo)',
      description:
        'Fictional demonstration KPA covering portfolio-of-evidence assurance, audit action closure, and enterprise risk.',
      displayOrder: 3,
      weightPct: '20.00',
      isDemonstrationKpa: true,
      isSynthetic: true,
    },
    {
      code: 'KPA-SIS',
      name: 'Social Protection & Indigent Support Governance (Demo)',
      description:
        'Fictional demonstration KPA covering transparent Free Basic Services and indigent benefit administration.',
      displayOrder: 4,
      weightPct: '10.00',
      isDemonstrationKpa: true,
      isSynthetic: true,
    },
    {
      code: 'KPA-ITD',
      name: 'Institutional Transformation & Digital Interoperability (Demo)',
      description:
        'Fictional demonstration KPA covering cross-system data quality, integration health, and departmental accountability.',
      displayOrder: 5,
      weightPct: '10.00',
      isDemonstrationKpa: true,
      isSynthetic: true,
    },
  ];

  const objectives: SyntheticObjectiveFixture[] = [
    {
      code: 'OBJ-WATER-01',
      kpaCode: 'KPA-BSD',
      name: 'Improve Potable Water Supply Continuity & Burst Response (Demo)',
      description:
        'Reduce prolonged water interruptions through proactive leak detection and timely field repair verification.',
      expectedOutcome:
        'Demonstrably faster verified restoration of potable water services across priority supply zones.',
      ownerOrgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Services',
      responsibleOfficialRef: `ROLE-EXEC-WATER-${metroCode}`,
      indicativeBudgetZar: scaledZar(420, f),
      priorityOrder: 1,
      isSynthetic: true,
    },
    {
      code: 'OBJ-ELEC-02',
      kpaCode: 'KPA-BSD',
      name: 'Stabilise Municipal Electricity Distribution Network (Demo)',
      description:
        'Strengthen substation maintenance and verified fault resolution to lower unplanned network downtime.',
      expectedOutcome:
        'Improved feeder availability and traceable completion evidence on electrical work orders.',
      ownerOrgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Electricity & Energy Directorate',
      responsibleOfficialRef: `ROLE-EXEC-ELEC-${metroCode}`,
      indicativeBudgetZar: scaledZar(510, f),
      priorityOrder: 2,
      isSynthetic: true,
    },
    {
      code: 'OBJ-REV-03',
      kpaCode: 'KPA-MFV',
      name: 'Strengthen Meter-to-Cash Billing Completeness & Revenue Assurance (Demo)',
      description:
        'Reconcile property rolls, active meters, and tariff schedules to surface review indicators for finance teams.',
      expectedOutcome: 'Reduced unbilled active connections and auditable revenue correction workflows.',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Budget & Treasury Office',
      responsibleOfficialRef: `ROLE-CFO-OFFICE-${metroCode}`,
      indicativeBudgetZar: scaledZar(165, f),
      priorityOrder: 3,
      isSynthetic: true,
    },
    {
      code: 'OBJ-GOV-04',
      kpaCode: 'KPA-GGP',
      name: 'Institutionalise Evidence-Backed Performance & Audit Action Tracking (Demo)',
      description:
        'Link reported quarterly SDBIP results and audit corrective actions to verifiable source records.',
      expectedOutcome:
        'Complete Portfolios of Evidence and timely closure of verified corrective action plans.',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Office of the Municipal Manager — PMS & Audit',
      responsibleOfficialRef: `ROLE-PMS-HEAD-${metroCode}`,
      indicativeBudgetZar: scaledZar(55, f),
      priorityOrder: 4,
      isSynthetic: true,
    },
    {
      code: 'OBJ-IND-05',
      kpaCode: 'KPA-SIS',
      name: 'Assure Accurate & Equitable Indigent Free Basic Services Allocation (Demo)',
      description:
        'Maintain transparent beneficiary eligibility reviews and monthly subsidy reconciliation controls.',
      expectedOutcome:
        'Verified indigent households receive approved Free Basic Services without unapproved leakage.',
      ownerOrgUnitCode: 'REV-BU',
      responsibleDepartment: 'Customer Care & Social Support',
      responsibleOfficialRef: `ROLE-INDIGENT-LEAD-${metroCode}`,
      indicativeBudgetZar: scaledZar(240, f),
      priorityOrder: 5,
      isSynthetic: true,
    },
    {
      code: 'OBJ-INT-06',
      kpaCode: 'KPA-ITD',
      name: 'Deliver Read-Only Cross-System Integration & Data Quality Assurance (Demo)',
      description:
        'Monitor CRM, field service, asset, and billing feeds with automated quality validation and exception triage.',
      expectedOutcome:
        'High cross-system reconciliation coverage and timely resolution of data quality exceptions.',
      ownerOrgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Corporate ICT & Integration Assurance',
      responsibleOfficialRef: `ROLE-CIO-OFFICE-${metroCode}`,
      indicativeBudgetZar: scaledZar(80, f),
      priorityOrder: 6,
      isSynthetic: true,
    },
  ];

  const programmes: SyntheticProgrammeFixture[] = [
    {
      code: 'PRG-WATER-RES',
      name: 'Water & Sanitation Infrastructure Turnaround Programme (Demo)',
      description:
        'Multi-year leak repair, pressure management, and pump station maintenance assurance programme.',
      ownerOrgUnitCode: 'WATER-ENT',
      responsibleDepartment: 'Water & Sanitation Services',
      responsibleOfficialRef: `ROLE-PROG-WATER-${metroCode}`,
      budgetReference: `SYNTH-VOTE-${metroCode}-WTR-01`,
      indicativeAllocationZar: scaledZar(390, f),
      startDate: '2022-07-01',
      endDate: '2027-06-30',
      status: 'active',
      isSynthetic: true,
      initiatives: [
        {
          code: 'INIT-WTR-DMA',
          name: 'Priority DMA Bulk Meter & Pressure Zone Calibration (Demo)',
          description: 'Calibrate district metered area instrumentation to support water loss tracking.',
          ownerOrgUnitCode: 'WATER-ENT',
          wardCode: profile.primaryWardCode,
          indicativeBudgetZar: scaledZar(140, f),
          plannedStartDate: '2025-07-01',
          plannedEndDate: '2027-06-30',
          status: 'in_progress',
          isSynthetic: true,
        },
        {
          code: 'INIT-WTR-PIPE',
          name: 'High-Failure Reticulation Pipe Replacement Phase 1 (Demo)',
          description: 'Replace ageing water distribution mains exhibiting recurring burst service requests.',
          ownerOrgUnitCode: 'WATER-ENT',
          wardCode: profile.secondaryWardCode,
          indicativeBudgetZar: scaledZar(250, f),
          plannedStartDate: '2024-07-01',
          plannedEndDate: '2027-06-30',
          status: 'in_progress',
          isSynthetic: true,
        },
      ],
    },
    {
      code: 'PRG-ELEC-GRID',
      name: 'Electricity Distribution Reliability & Maintenance Programme (Demo)',
      description: 'Targeted substation refurbishment and feeder fault telemetry programme.',
      ownerOrgUnitCode: 'INFRA-DIR',
      responsibleDepartment: 'Electricity & Energy Directorate',
      responsibleOfficialRef: `ROLE-PROG-ELEC-${metroCode}`,
      budgetReference: `SYNTH-VOTE-${metroCode}-ELC-02`,
      indicativeAllocationZar: scaledZar(480, f),
      startDate: '2022-07-01',
      endDate: '2027-06-30',
      status: 'active',
      isSynthetic: true,
      initiatives: [
        {
          code: 'INIT-ELC-SUB',
          name: 'Substation Switchgear Preventative Overhaul (Demo)',
          description: 'Scheduled preventative maintenance across critical municipal substations.',
          ownerOrgUnitCode: 'INFRA-DIR',
          wardCode: profile.primaryWardCode,
          indicativeBudgetZar: scaledZar(290, f),
          plannedStartDate: '2025-07-01',
          plannedEndDate: '2027-06-30',
          status: 'in_progress',
          isSynthetic: true,
        },
      ],
    },
    {
      code: 'PRG-REV-ASSURE',
      name: 'Billing Completeness & Tariff Assurance Programme (Demo)',
      description: 'Cross-reconciliation of property valuations, active meters, and tariff schedules.',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Budget & Treasury Office',
      responsibleOfficialRef: `ROLE-PROG-REV-${metroCode}`,
      budgetReference: `SYNTH-VOTE-${metroCode}-FIN-03`,
      indicativeAllocationZar: scaledZar(155, f),
      startDate: '2023-07-01',
      endDate: '2027-06-30',
      status: 'active',
      isSynthetic: true,
      initiatives: [
        {
          code: 'INIT-REV-MTR',
          name: 'Zero-Read & Unlinked Meter Field Audit Campaign (Demo)',
          description: 'Structured field inspection of zero-consumption and unlinked meter indicators.',
          ownerOrgUnitCode: 'METER-TEAM',
          wardCode: profile.primaryWardCode,
          indicativeBudgetZar: scaledZar(75, f),
          plannedStartDate: '2025-07-01',
          plannedEndDate: '2026-12-31',
          status: 'in_progress',
          isSynthetic: true,
        },
      ],
    },
    {
      code: 'PRG-IND-FBS',
      name: 'Indigent Register Integrity & Free Basic Services Programme (Demo)',
      description: 'Annual indigent renewal assurance and monthly subsidy reconciliation programme.',
      ownerOrgUnitCode: 'REV-BU',
      responsibleDepartment: 'Customer Care & Social Support',
      responsibleOfficialRef: `ROLE-PROG-IND-${metroCode}`,
      budgetReference: `SYNTH-VOTE-${metroCode}-SOC-04`,
      indicativeAllocationZar: scaledZar(230, f),
      startDate: '2022-07-01',
      endDate: '2027-06-30',
      status: 'active',
      isSynthetic: true,
      initiatives: [
        {
          code: 'INIT-IND-REN',
          name: 'Ward-Level Indigent Renewal & Outreach Verification (Demo)',
          description:
            'Assist qualifying households with renewal documentation and transparent eligibility status.',
          ownerOrgUnitCode: 'REV-BU',
          wardCode: profile.secondaryWardCode,
          indicativeBudgetZar: scaledZar(60, f),
          plannedStartDate: '2026-07-01',
          plannedEndDate: '2027-06-30',
          status: 'planned',
          isSynthetic: true,
        },
      ],
    },
    {
      code: 'PRG-GOV-POE',
      name: 'Evidence-Backed Performance & Integration Governance Programme (Demo)',
      description:
        'Enterprise integration health monitoring, Portfolio of Evidence controls, and audit closure assurance.',
      ownerOrgUnitCode: 'FIN-DEPT',
      responsibleDepartment: 'Office of the Municipal Manager — PMS & Audit',
      responsibleOfficialRef: `ROLE-PROG-GOV-${metroCode}`,
      budgetReference: `SYNTH-VOTE-${metroCode}-GOV-05`,
      indicativeAllocationZar: scaledZar(125, f),
      startDate: '2024-07-01',
      endDate: '2027-06-30',
      status: 'active',
      isSynthetic: true,
      initiatives: [
        {
          code: 'INIT-GOV-CONN',
          name: 'CRM-to-FSM Operational Reconciliation & Evidence Trail (Demo)',
          description: 'Establish automated read-only data quality and work-order evidence lineage.',
          ownerOrgUnitCode: 'INFRA-DIR',
          wardCode: profile.primaryWardCode,
          indicativeBudgetZar: scaledZar(65, f),
          plannedStartDate: '2025-07-01',
          plannedEndDate: '2027-06-30',
          status: 'in_progress',
          isSynthetic: true,
        },
      ],
    },
  ];

  const links: SyntheticObjectiveProgrammeLinkFixture[] = [
    {
      objectiveCode: 'OBJ-WATER-01',
      programmeCode: 'PRG-WATER-RES',
      contributionNotes: 'Primary capital and maintenance delivery vehicle for potable water reliability.',
      allocationWeightPct: '100.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-ELEC-02',
      programmeCode: 'PRG-ELEC-GRID',
      contributionNotes: 'Primary programme addressing electrical substation and feeder continuity.',
      allocationWeightPct: '100.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-REV-03',
      programmeCode: 'PRG-REV-ASSURE',
      contributionNotes: 'Direct meter-to-cash billing completeness and tariff validation execution.',
      allocationWeightPct: '85.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-REV-03',
      programmeCode: 'PRG-WATER-RES',
      contributionNotes: 'Bulk & consumer water meter calibration reduces non-revenue commercial losses.',
      allocationWeightPct: '15.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-GOV-04',
      programmeCode: 'PRG-GOV-POE',
      contributionNotes: 'Establishes verifiable Portfolios of Evidence and audit action governance.',
      allocationWeightPct: '100.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-IND-05',
      programmeCode: 'PRG-IND-FBS',
      contributionNotes:
        'Primary programme governing indigent eligibility and monthly FBS subsidy allocation.',
      allocationWeightPct: '100.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-INT-06',
      programmeCode: 'PRG-GOV-POE',
      contributionNotes: 'Delivers read-only operational integration health and cross-system reconciliation.',
      allocationWeightPct: '65.00',
      isSynthetic: true,
    },
    {
      objectiveCode: 'OBJ-INT-06',
      programmeCode: 'PRG-REV-ASSURE',
      contributionNotes:
        'Aligns billing, metering, and valuation feeds into canonical operational assurance.',
      allocationWeightPct: '35.00',
      isSynthetic: true,
    },
  ];

  const idpCode = `IDP-${metroCode}-2023-2027`;
  const v1Vision = `A resilient, accountable, and service-focused ${profile.municipalityName} delivering verifiable municipal services (Fictional Demonstration Vision).`;
  const v1Mission =
    'Deliver sustainable basic services, sound financial governance, and transparent performance assurance through evidence-backed planning (Fictional Demonstration Mission).';
  const v1Resolution = `SYNTH-COUNCIL-RES-${metroCode}-2022-05`;

  const v1Snapshot = computeStrategicPlanVersionSha256({
    planCode: idpCode,
    planType: 'idp',
    versionNumber: 1,
    title: '5-Year Integrated Development Plan FY2022/23–FY2026/27 (Approved Demo Baseline)',
    vision: v1Vision,
    mission: v1Mission,
    strategicPriorities: idpPriorities,
    effectiveFrom: '2022-07-01',
    effectiveTo: '2027-06-30',
    councilResolutionRef: v1Resolution,
    isDemonstrationPlan: true,
  });

  const v2Title = 'Mid-Term IDP Amendment FY2026/27 (Draft Review — Demo)';
  const v2Snapshot = computeStrategicPlanVersionSha256({
    planCode: idpCode,
    planType: 'idp',
    versionNumber: 2,
    title: v2Title,
    vision: v1Vision,
    mission: v1Mission,
    strategicPriorities: idpPriorities,
    effectiveFrom: '2026-07-01',
    effectiveTo: '2027-06-30',
    councilResolutionRef: null,
    isDemonstrationPlan: true,
  });

  const sectorCode = `SEC-TRADING-${metroCode}-2026-2027`;
  const sectorPriorities: StrategicPriorityItem[] = [
    {
      code: 'TRD-01',
      title: 'Trading Services Turnaround Readiness (Demo)',
      description:
        'Preparatory sector alignment for water, sanitation, and electricity operational reliability.',
    },
  ];
  const sectorResolution = `SYNTH-MAYCO-RES-${metroCode}-2025-06`;
  const sectorSnapshot = computeStrategicPlanVersionSha256({
    planCode: sectorCode,
    planType: 'sector_plan',
    versionNumber: 1,
    title: 'Trading Services Sector Strategy FY2025/26–FY2026/27 (Approved Demo)',
    vision: `Financially viable and operationally reliable trading services for ${profile.municipalityName} (Fictional Demo).`,
    mission:
      'Align technical operations, revenue completeness, and maintenance governance across trading services (Fictional Demo).',
    strategicPriorities: sectorPriorities,
    effectiveFrom: '2025-07-01',
    effectiveTo: '2027-06-30',
    councilResolutionRef: sectorResolution,
    isDemonstrationPlan: true,
  });

  return {
    metroCode,
    municipalityName: profile.municipalityName,
    isSynthetic: true,
    isDemonstrationData: true,
    disclaimer:
      'Synthetic demonstration governance data only (AGENTS.md C7, C9, C10). Fictional strategic plans, KPAs, budgets, and resolutions — not official municipal IDP records.',
    plans: [
      {
        code: idpCode,
        name: `Integrated Development Plan FY2022/23–FY2026/27 (${metroCode} Demo)`,
        planType: 'idp',
        municipalEntity: profile.entityName,
        ownerOrgUnitCode: 'FIN-DEPT',
        cycleStartYear: 2023,
        cycleEndYear: 2027,
        description:
          'Synthetic multi-year Integrated Development Plan baseline demonstrating versioned strategic planning, departmental ownership, and objective-to-programme alignment.',
        isSynthetic: true,
        versions: [
          {
            versionNumber: 1,
            title: '5-Year Integrated Development Plan FY2022/23–FY2026/27 (Approved Demo Baseline)',
            status: 'approved',
            vision: v1Vision,
            mission: v1Mission,
            strategicPriorities: idpPriorities,
            effectiveFrom: '2022-07-01',
            effectiveTo: '2027-06-30',
            councilResolutionRef: v1Resolution,
            amendmentReason: null,
            submittedBy: 'seed-planner-maker',
            approvedBy: 'seed-council-checker',
            snapshotSha256: v1Snapshot,
            isDemonstrationPlan: true,
            isSynthetic: true,
            kpas,
            objectives,
            programmes,
            links,
          },
          {
            versionNumber: 2,
            title: v2Title,
            status: 'draft',
            vision: v1Vision,
            mission: v1Mission,
            strategicPriorities: idpPriorities,
            effectiveFrom: '2026-07-01',
            effectiveTo: '2027-06-30',
            councilResolutionRef: null,
            amendmentReason:
              'Synthetic FY2026/27 annual IDP review draft prepared for maker-checker submission and approval demonstration.',
            submittedBy: null,
            approvedBy: null,
            snapshotSha256: v2Snapshot,
            isDemonstrationPlan: true,
            isSynthetic: true,
            kpas,
            objectives,
            programmes,
            links,
          },
        ],
      },
      {
        code: sectorCode,
        name: `Trading Services Sector Plan FY2025/26–FY2026/27 (${metroCode} Demo)`,
        planType: 'sector_plan',
        municipalEntity: profile.entityName,
        ownerOrgUnitCode: 'INFRA-DIR',
        cycleStartYear: 2026,
        cycleEndYear: 2027,
        description:
          'Synthetic trading services sector plan anchoring water and electricity turnaround programmes prior to Phase 5 Sprint 5 MTSR/PIAP linkage.',
        isSynthetic: true,
        versions: [
          {
            versionNumber: 1,
            title: 'Trading Services Sector Strategy FY2025/26–FY2026/27 (Approved Demo)',
            status: 'approved',
            vision: `Financially viable and operationally reliable trading services for ${profile.municipalityName} (Fictional Demo).`,
            mission:
              'Align technical operations, revenue completeness, and maintenance governance across trading services (Fictional Demo).',
            strategicPriorities: sectorPriorities,
            effectiveFrom: '2025-07-01',
            effectiveTo: '2027-06-30',
            councilResolutionRef: sectorResolution,
            amendmentReason: null,
            submittedBy: 'seed-sector-maker',
            approvedBy: 'seed-sector-checker',
            snapshotSha256: sectorSnapshot,
            isDemonstrationPlan: true,
            isSynthetic: true,
            kpas: kpas.slice(0, 2),
            objectives: objectives.slice(0, 3),
            programmes: programmes.slice(0, 2),
            links: links.slice(0, 2),
          },
        ],
      },
    ],
  };
}
