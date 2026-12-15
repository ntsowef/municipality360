import type { PlatformClient } from './client.js';
import { LicenceStatus, PlacementTier, TenantStatus } from './generated/prisma/enums.js';

/** The twelve separately licensable Municipal360 product modules (docs/PRODUCT_CATALOGUE.md, Phase 4 §5). */
export const PLATFORM_MODULES = [
  { code: 'research', name: 'M360 Research', description: 'Public municipal finance data and comparisons.' },
  { code: 'connect', name: 'M360 Connect', description: 'Integration, connector health, and data quality.' },
  { code: 'revenue', name: 'M360 Revenue', description: 'Revenue and billing assurance.' },
  {
    code: 'indigent',
    name: 'M360 Indigent',
    description: 'Indigent management and Free Basic Services assurance.',
  },
  {
    code: 'water',
    name: 'M360 Water',
    description: 'Water balance, non-revenue water, and distribution losses.',
  },
  { code: 'energy', name: 'M360 Energy', description: 'Electricity distribution loss and outage assurance.' },
  { code: 'waste', name: 'M360 Waste', description: 'Refuse collection route and service assurance.' },
  { code: 'fleet', name: 'M360 Fleet', description: 'Fleet utilisation, fuel, and trip assurance.' },
  {
    code: 'assets',
    name: 'M360 Assets',
    description: 'Infrastructure asset register and maintenance assurance.',
  },
  {
    code: 'projects',
    name: 'M360 Projects',
    description: 'Capital projects, milestones, and contractor assurance.',
  },
  { code: 'service', name: 'M360 Service', description: 'Service delivery and SLA assurance.' },
  {
    code: 'governance',
    name: 'M360 Governance',
    description: 'Reform performance (MTSR, PIAPs), indicators, and audit evidence.',
  },
] as const;

/** Baseline feature catalogue seeded for each of the twelve Municipal360 products. */
export const PLATFORM_MODULE_FEATURES = [
  {
    moduleCode: 'research',
    code: 'research.finance_benchmarks',
    name: 'Municipal Finance Benchmarks',
    description: 'Periodic National Treasury Municipal Finance API indicators and peer benchmarks.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'research',
    code: 'research.peer_comparisons',
    name: 'Metro & Peer Comparisons',
    description: 'Multi-year side-by-side financial health comparison tables and exports.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'connect',
    code: 'connect.ingestion_pipelines',
    name: 'Streaming Ingestion Pipelines',
    description: 'Bronze-to-Silver streaming file and adapter ingestion with control totals.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'connect',
    code: 'connect.connector_health',
    name: 'Connector Health & DLQ',
    description: 'Connector run monitoring, data quality alerts, and dead-letter replay.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'revenue',
    code: 'revenue.billing_reconciliation',
    name: 'Billing & Valuation Reconciliation',
    description: 'Cross-system account, valuation roll, and billing completeness indicators.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'revenue',
    code: 'revenue.meter_gap_detection',
    name: 'Meter & Tariff Gap Indicators',
    description: 'Unmetered consumption, zero-read, and tariff mismatch review indicators.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'revenue',
    code: 'revenue.tariff_assurance',
    name: 'Historical Tariff Schedules & Precision Engine',
    description: 'Effective-dated stepped/flat/demand municipal tariffs and deterministic ZAR calculations.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'revenue',
    code: 'revenue.exposure_recovery',
    name: 'Financial Exposure & Recovery Verification',
    description: 'Deduplicated exposure sizing strictly separated from verified recovery outcomes.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'indigent',
    code: 'indigent.policy_engine',
    name: 'Versioned Indigent Policy Engine',
    description: 'Configurable municipality-specific eligibility criteria, benefit packages, and appeals.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'indigent',
    code: 'indigent.application_workflow',
    name: 'Indigent Application & Beneficiary Workflow',
    description: 'Household registration, document/field verification, approvals, renewals, and appeals.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'indigent',
    code: 'indigent.fbs_reconciliation',
    name: 'Free Basic Services Reconciliation',
    description: 'Approved vs allocated vs billed/vended Free Basic Services subsidy assurance.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'water',
    code: 'water.water_balance',
    name: 'IWA Water Balance',
    description: 'System input volume, authorised consumption, and non-revenue water breakdowns.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'energy',
    code: 'energy.distribution_losses',
    name: 'Distribution Loss Assurance',
    description: 'Substation input vs billed electricity loss tracking and outage indicators.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'waste',
    code: 'waste.route_assurance',
    name: 'Collection Route Assurance',
    description: 'Scheduled vs completed refuse collection route coverage indicators.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'fleet',
    code: 'fleet.trip_utilisation',
    name: 'Fleet Utilisation & Fuel',
    description: 'Vehicle utilisation, fuel anomaly, and maintenance compliance indicators.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'assets',
    code: 'assets.register_assurance',
    name: 'Asset Register Assurance',
    description: 'Infrastructure asset completeness, condition grading, and maintenance backlog.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'projects',
    code: 'projects.milestone_tracking',
    name: 'Capital Project Milestones',
    description: 'Capital expenditure vs physical milestone verification indicators.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'service',
    code: 'service.catalogue_routing',
    name: 'Service Catalogue & Departmental Routing',
    description:
      'Configurable hierarchical municipal service categories, subcategories, and ward/departmental routing matrices.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'service',
    code: 'service.sla_assurance',
    name: 'Service Delivery SLA Assurance',
    description: 'Calendar-aware SLA tracking, pause states, and escalation monitoring.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'service',
    code: 'service.duplicate_detection',
    name: 'Spatial Duplicate Detection',
    description: 'PostGIS proximity duplicate ticket clustering for field service queues.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'governance',
    code: 'governance.strategic_planning',
    name: 'Strategic Planning & IDP Management',
    description:
      'Multi-year versioned municipal strategic plans, IDPs, KPAs, objectives, programmes, initiatives, and maker-checker approvals.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'governance',
    code: 'governance.indicator_tracking',
    name: 'Reform & Indicator Tracking',
    description: 'Versioned performance indicators, scorecards, and progress reviews.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'governance',
    code: 'governance.audit_evidence_pack',
    name: 'Audit Evidence Packs',
    description: 'Immutable evidence bundles and sign-off trails for audit readiness.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'governance',
    code: 'governance.reform_management',
    name: 'MTSR & PIAP Reform Management',
    description:
      'Metro Trading Services Reform programmes, sector strategies, PIAP commitments, and milestones.',
    defaultEnabled: true,
  },
  {
    moduleCode: 'governance',
    code: 'governance.risk_compliance',
    name: 'Enterprise Risk & Compliance Register',
    description:
      'Configurable municipal risk matrices, mitigations, compliance calendars, and oversight reporting.',
    defaultEnabled: true,
  },
] as const;

/** Directed prerequisite dependencies between Municipal360 products (operational modules require M360 Connect). */
export const PLATFORM_MODULE_DEPENDENCIES = [
  { moduleCode: 'revenue', dependsOnCode: 'connect' },
  { moduleCode: 'service', dependsOnCode: 'connect' },
  { moduleCode: 'water', dependsOnCode: 'connect' },
  { moduleCode: 'energy', dependsOnCode: 'connect' },
  { moduleCode: 'waste', dependsOnCode: 'connect' },
  { moduleCode: 'fleet', dependsOnCode: 'connect' },
  { moduleCode: 'assets', dependsOnCode: 'connect' },
  { moduleCode: 'projects', dependsOnCode: 'connect' },
] as const;

/**
 * Deterministic UUIDs for the two synthetic demo tenants used in local development and isolation tests.
 * Never seeded in production (AGENTS.md C7).
 */
export const DEMO_TENANTS = [
  {
    id: '019b1000-0000-7000-8000-000000000001',
    slug: 'demo-a',
    demarcationCode: 'NMA',
    hostingRegion: 'za-local',
    databaseName: 'm360_tenant_pool',
    connectionSecretRef: 'TENANT_POOL_DATABASE_URL',
    licenceRef: 'DEMO-A-SYNTHETIC',
    modules: ['connect', 'research', 'revenue', 'service', 'governance', 'indigent'] as const,
  },
  {
    id: '019b1000-0000-7000-8000-000000000002',
    slug: 'demo-b',
    demarcationCode: 'EKU',
    hostingRegion: 'za-local',
    databaseName: 'm360_tenant_pool',
    connectionSecretRef: 'TENANT_POOL_DATABASE_URL',
    licenceRef: 'DEMO-B-SYNTHETIC',
    modules: ['connect', 'research'] as const,
  },
] as const;

const DEMO_EFFECTIVE_FROM = new Date('2026-07-01T00:00:00Z');

/** Idempotent upsert of the 12 platform modules, their features, and dependency graph. Safe in every env. */
export async function seedModules(db: PlatformClient): Promise<number> {
  for (const mod of PLATFORM_MODULES) {
    await db.module.upsert({
      where: { code: mod.code },
      create: mod,
      update: { name: mod.name, description: mod.description },
    });
  }
  for (const feat of PLATFORM_MODULE_FEATURES) {
    await db.moduleFeature.upsert({
      where: { code: feat.code },
      create: feat,
      update: {
        moduleCode: feat.moduleCode,
        name: feat.name,
        description: feat.description,
        defaultEnabled: feat.defaultEnabled,
      },
    });
  }
  for (const dep of PLATFORM_MODULE_DEPENDENCIES) {
    await db.moduleDependency.upsert({
      where: { moduleCode_dependsOnCode: { moduleCode: dep.moduleCode, dependsOnCode: dep.dependsOnCode } },
      create: dep,
      update: {},
    });
  }
  return PLATFORM_MODULES.length;
}

/**
 * Idempotent upsert of the synthetic demo tenants (`demo-a`, `demo-b`), their T1 pooled placements,
 * and effective-dated module & feature entitlements. Must NEVER be called against production (AGENTS.md C7).
 */
export async function seedDemoTenants(db: PlatformClient): Promise<number> {
  await seedModules(db);

  for (const demo of DEMO_TENANTS) {
    const municipality = await db.municipality.findUnique({
      where: { demarcationCode: demo.demarcationCode },
      select: { id: true },
    });
    if (!municipality) {
      throw new Error(
        `Reference municipality ${demo.demarcationCode} not found. Run seedReferenceData before seedDemoTenants.`,
      );
    }

    const tenant = await db.tenant.upsert({
      where: { slug: demo.slug },
      create: {
        id: demo.id,
        municipalityId: municipality.id,
        slug: demo.slug,
        status: TenantStatus.active,
        isDemo: true,
        hostingRegion: demo.hostingRegion,
      },
      update: {
        municipalityId: municipality.id,
        status: TenantStatus.active,
        isDemo: true,
        hostingRegion: demo.hostingRegion,
      },
    });

    const existingPlacement = await db.tenantPlacement.findFirst({
      where: { tenantId: tenant.id, validTo: null },
    });
    if (!existingPlacement) {
      await db.tenantPlacement.create({
        data: {
          tenantId: tenant.id,
          tier: PlacementTier.T1,
          databaseName: demo.databaseName,
          connectionSecretRef: demo.connectionSecretRef,
          validFrom: DEMO_EFFECTIVE_FROM,
        },
      });
    }

    for (const moduleCode of demo.modules) {
      const existingEntitlement = await db.moduleEntitlement.findFirst({
        where: { tenantId: tenant.id, moduleCode, validTo: null },
      });
      if (!existingEntitlement) {
        await db.moduleEntitlement.create({
          data: {
            tenantId: tenant.id,
            moduleCode,
            status: LicenceStatus.active,
            validFrom: DEMO_EFFECTIVE_FROM,
            licenceRef: demo.licenceRef,
          },
        });
      }
    }
  }

  return DEMO_TENANTS.length;
}
