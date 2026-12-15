import { createHash } from 'node:crypto';

import {
  computeMappingConfigHash,
  DEFAULT_SYNTH_CRM_MAPPING,
  DEFAULT_SYNTH_FSM_MAPPING,
  type DeclarativeMappingConfig,
} from '@m360/canonical-models';
import {
  computeSourceSchemaHash,
  computeValidationRuleHash,
  DEFAULT_DATA_QUALITY_RULES,
  type RegistrySchemaField,
} from '@m360/data-validation';
import {
  generateSyntheticGovernanceDataset,
  generateSyntheticGovernanceSprint3Dataset,
  generateSyntheticGovernanceSprint4Dataset,
  generateSyntheticSdbipDataset,
  type GovernanceMetroCode,
} from '@m360/governance-engine';
import {
  generateSyntheticIndigentSprint10Dataset,
  generateSyntheticIndigentSprint7Dataset,
  generateSyntheticIndigentSprint8Dataset,
  generateSyntheticIndigentSprint9Dataset,
} from '@m360/indigent-engine';
import { computeMatchingRuleHash, DEFAULT_CRM_FSM_RECONCILIATION_RULE } from '@m360/reconciliation';
import { generateSyntheticRevenueDataset, generateSyntheticRevenueTransactions } from '@m360/revenue-engine';
import { computeRuleConfigHash, DEFAULT_BUSINESS_RULES } from '@m360/rules-engine';
import {
  generateSyntheticServiceDataset,
  generateSyntheticServiceSprint6Dataset,
  generateSyntheticServiceWorkOrders,
  type ServiceMetroCode,
} from '@m360/service-engine';
import {
  DEFAULT_ESCALATION_POLICY_TEMPLATES,
  DEFAULT_SLA_POLICY_TEMPLATES,
  DEFAULT_WORKFLOW_TEMPLATES,
} from '@m360/workflow-engine';

import type { Prisma as TenantPrisma } from './generated/tenant-prisma/client.js';
import {
  CanonicalEntityType,
  ConfigApprovalDecision,
  ConfigProvenance,
  ConfigVersionStatus,
  ConnectorAuthType,
  ConnectorStatus,
  ConnectorType,
  DataClassification,
  GeoAreaKind,
  MappingVersionStatus,
  MatchingStrategy,
  OrgUnitKind,
  OrgUnitMembershipRole,
  ReconciliationCardinality,
  RuleVersionStatus,
  SchemaCompatibilityMode,
  SchemaVersionStatus,
  SourceSystemCategory,
  SourceSystemEnvironment,
  SourceSystemStatus,
  SyncMode,
} from './generated/tenant-prisma/enums.js';
import { canonicalJson } from './repositories/audit.repository.js';
import { DEMO_TENANTS } from './seed-control.js';
import { GovernanceCalculationRepository } from './tenant/governance-calculation.repository.js';
import { GovernanceEvidenceRepository } from './tenant/governance-evidence.repository.js';
import { GovernanceSdbipRepository } from './tenant/governance-sdbip.repository.js';
import { GovernanceStrategyRepository } from './tenant/governance-strategy.repository.js';
import { IndigentAssessmentRepository } from './tenant/indigent-assessment.repository.js';
import { IndigentBenefitsRepository } from './tenant/indigent-benefits.repository.js';
import { IndigentFoundationRepository } from './tenant/indigent-foundation.repository.js';
import { IndigentLifecycleRepository } from './tenant/indigent-lifecycle.repository.js';
import { RevenueAssuranceRepository } from './tenant/revenue-assurance.repository.js';
import { RevenueMasterRepository } from './tenant/revenue-master.repository.js';
import { RevenueTransactionRepository } from './tenant/revenue-transaction.repository.js';
import { ServiceAssuranceRepository } from './tenant/service-assurance.repository.js';
import { ServiceControlTowerRepository } from './tenant/service-control-tower.repository.js';
import { ServiceDeliveryRepository } from './tenant/service-delivery.repository.js';
import { SlaEscalationRepository } from './tenant/sla-escalation.repository.js';
import { withTenant, type TenantClient } from './tenant/tenant-context.js';
import { WorkflowRepository } from './tenant/workflow.repository.js';

const EFFECTIVE_FROM = new Date('2026-07-01T00:00:00Z');

interface DemoOrgUnitSeed {
  code: string;
  name: string;
  kind: OrgUnitKind;
  parentCode?: string;
}

interface DemoGeoAreaSeed {
  code: string;
  name: string;
  kind: GeoAreaKind;
  parentCode?: string;
  /** Synthetic square polygon (centre lon, lat, half-size in degrees). Never official MDB shapes. */
  square?: { lon: number; lat: number; halfSize: number };
}

const DEMO_ORG_UNITS: Record<string, readonly DemoOrgUnitSeed[]> = {
  'demo-a': [
    { code: 'WATER-ENT', name: 'Demo A Water Utility Entity', kind: OrgUnitKind.municipal_entity },
    { code: 'INFRA-DIR', name: 'Demo A Infrastructure Directorate', kind: OrgUnitKind.directorate },
    {
      code: 'FIN-DEPT',
      name: 'Demo A Revenue & Finance Department',
      kind: OrgUnitKind.department,
      parentCode: 'INFRA-DIR',
    },
    {
      code: 'REV-BU',
      name: 'Demo A Billing Assurance Business Unit',
      kind: OrgUnitKind.business_unit,
      parentCode: 'FIN-DEPT',
    },
    {
      code: 'METER-TEAM',
      name: 'Demo A Metering Verification Team',
      kind: OrgUnitKind.team,
      parentCode: 'REV-BU',
    },
  ],
  'demo-b': [
    { code: 'REV-DIR', name: 'Demo B Metro Revenue Directorate', kind: OrgUnitKind.directorate },
    {
      code: 'CARE-DEPT',
      name: 'Demo B Customer Care Department',
      kind: OrgUnitKind.department,
      parentCode: 'REV-DIR',
    },
  ],
};

const DEMO_GEO_AREAS: Record<string, readonly DemoGeoAreaSeed[]> = {
  'demo-a': [
    {
      code: 'REG-COAST',
      name: 'Demo A Coastal Region (Synthetic)',
      kind: GeoAreaKind.region,
      square: { lon: 25.6, lat: -33.95, halfSize: 0.15 },
    },
    {
      code: 'WARD-01',
      name: 'Demo A Ward 1 (Synthetic)',
      kind: GeoAreaKind.ward,
      parentCode: 'REG-COAST',
      square: { lon: 25.55, lat: -33.92, halfSize: 0.04 },
    },
    {
      code: 'DMA-NORTH',
      name: 'Demo A North Water DMA (Synthetic)',
      kind: GeoAreaKind.dma,
      parentCode: 'REG-COAST',
      square: { lon: 25.65, lat: -33.98, halfSize: 0.04 },
    },
  ],
  'demo-b': [
    {
      code: 'REG-EAST',
      name: 'Demo B East Region (Synthetic)',
      kind: GeoAreaKind.region,
      square: { lon: 28.25, lat: -26.2, halfSize: 0.15 },
    },
    {
      code: 'WARD-01',
      name: 'Demo B Ward 1 (Synthetic)',
      kind: GeoAreaKind.ward,
      parentCode: 'REG-EAST',
      square: { lon: 28.22, lat: -26.18, halfSize: 0.04 },
    },
  ],
};

function squareGeoJson(lon: number, lat: number, halfSize: number): string {
  const minX = lon - halfSize;
  const maxX = lon + halfSize;
  const minY = lat - halfSize;
  const maxY = lat + halfSize;
  return JSON.stringify({
    type: 'Polygon',
    coordinates: [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ],
  });
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) organisational units for the
 * demo tenants in `m360_tenant_pool` via `withTenant` (so seeding itself exercises forced RLS).
 * Must NEVER be called against a production tenant database (AGENTS.md C7).
 */
export async function seedDemoTenantOrgUnits(client: TenantClient): Promise<number> {
  let total = 0;
  for (const demo of DEMO_TENANTS) {
    const units = DEMO_ORG_UNITS[demo.slug] ?? [];
    await withTenant(client, demo.id, async (tx) => {
      const codeToId = new Map<string, string>();
      for (const unit of units) {
        const parentId = unit.parentCode ? (codeToId.get(unit.parentCode) ?? null) : null;
        const row = await tx.db.orgUnit.upsert({
          where: {
            municipalityId_code: {
              municipalityId: tx.tenantId,
              code: unit.code,
            },
          },
          create: {
            municipalityId: tx.tenantId,
            code: unit.code,
            name: unit.name,
            kind: unit.kind,
            parentId,
            validFrom: EFFECTIVE_FROM,
            isSynthetic: true,
          },
          update: {
            name: unit.name,
            kind: unit.kind,
            parentId,
            isSynthetic: true,
          },
        });
        codeToId.set(unit.code, row.id);
        total += 1;
      }
    });
  }
  return total;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) spatial areas for the demo
 * tenants using synthetic squares only (never official MDB boundaries; dependency D-09).
 */
export async function seedDemoTenantGeoAreas(client: TenantClient): Promise<number> {
  let total = 0;
  for (const demo of DEMO_TENANTS) {
    const areas = DEMO_GEO_AREAS[demo.slug] ?? [];
    await withTenant(client, demo.id, async (tx) => {
      const codeToId = new Map<string, string>();
      for (const area of areas) {
        const parentId = area.parentCode ? (codeToId.get(area.parentCode) ?? null) : null;
        const row = await tx.db.geoArea.upsert({
          where: {
            municipalityId_kind_code: {
              municipalityId: tx.tenantId,
              kind: area.kind,
              code: area.code,
            },
          },
          create: {
            municipalityId: tx.tenantId,
            kind: area.kind,
            code: area.code,
            name: area.name,
            parentId,
            source: 'synthetic-demo',
            validFrom: EFFECTIVE_FROM,
            isSynthetic: true,
          },
          update: {
            name: area.name,
            parentId,
            source: 'synthetic-demo',
            isSynthetic: true,
          },
        });
        if (area.square) {
          const geoJson = squareGeoJson(area.square.lon, area.square.lat, area.square.halfSize);
          await tx.db.$executeRaw`
            UPDATE tenant.geo_area
               SET geom = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geoJson}), 4326))
             WHERE municipality_id = ${tx.tenantId}::uuid
               AND id = ${row.id}::uuid`;
        }
        codeToId.set(area.code, row.id);
        total += 1;
      }
    });
  }
  return total;
}

/**
 * Idempotently seeds a clearly labelled synthetic baseline `profile.main` approved configuration
 * item for each demo tenant so local development and Control Tower have a working baseline.
 */
export async function seedDemoTenantBaselineConfig(client: TenantClient): Promise<number> {
  let total = 0;
  for (const demo of DEMO_TENANTS) {
    await withTenant(client, demo.id, async (tx) => {
      const item = await tx.db.configItem.upsert({
        where: {
          municipalityId_domain_key: {
            municipalityId: tx.tenantId,
            domain: 'profile',
            key: 'profile.main',
          },
        },
        create: {
          municipalityId: tx.tenantId,
          domain: 'profile',
          key: 'profile.main',
          description: 'Synthetic demo municipality profile baseline (AGENTS.md C7).',
        },
        update: {},
      });

      const existing = await tx.db.configVersion.findFirst({
        where: { municipalityId: tx.tenantId, configItemId: item.id, version: 1 },
      });
      if (!existing) {
        const body = {
          displayName: `${demo.slug.toUpperCase()} Synthetic Demo Municipality`,
          demarcationCode: demo.demarcationCode,
          financialYearStartMonth: 7,
          timezone: 'Africa/Johannesburg',
          currency: 'ZAR',
          languages: ['en-ZA'],
        };
        const bodySha256 = createHash('sha256').update(canonicalJson(body)).digest('hex');
        const created = await tx.db.configVersion.create({
          data: {
            municipalityId: tx.tenantId,
            configItemId: item.id,
            version: 1,
            schemaRef: 'm360.config.profile.v1',
            body,
            bodySha256,
            provenance: ConfigProvenance.m360_suggested,
            sourceCitation:
              'MFMA Act 56 of 2003 s.1 (financial year 1 July - 30 June); synthetic demo values.',
            effectiveFrom: EFFECTIVE_FROM,
            status: ConfigVersionStatus.approved,
            createdBy: 'seed-maker',
            submittedBy: 'seed-maker',
            submittedAt: EFFECTIVE_FROM,
            isSynthetic: true,
          },
        });
        await tx.db.configApproval.create({
          data: {
            municipalityId: tx.tenantId,
            configVersionId: created.id,
            approverSubject: 'seed-checker',
            decision: ConfigApprovalDecision.approved,
            reason: 'Initial synthetic demo baseline seed (maker != checker).',
          },
        });
      }
      total += 1;
    });
  }
  return total;
}

/**
 * Idempotently seeds synthetic demo user profiles, team memberships, and one custom tenant role
 * for `demo-a` (`isSynthetic: true`). Never called against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantAccess(client: TenantClient): Promise<number> {
  const demoA = DEMO_TENANTS[0];
  let count = 0;

  await withTenant(client, demoA.id, async (tx) => {
    await tx.db.role.upsert({
      where: {
        municipalityId_code: { municipalityId: tx.tenantId, code: 'revenue_reviewer' },
      },
      create: {
        municipalityId: tx.tenantId,
        code: 'revenue_reviewer',
        name: 'Revenue Assurance Reviewer (Synthetic Custom Role)',
        description: 'Custom tenant role demonstrating composed platform permissions.',
        permissions: ['org_unit:read', 'geo_area:read', 'config:read', 'audit:read'],
        isSystem: false,
        isSynthetic: true,
      },
      update: {},
    });
    count += 1;

    const lead = await tx.db.userProfile.upsert({
      where: {
        municipalityId_oidcSubject: { municipalityId: tx.tenantId, oidcSubject: 'demo-a-team-lead' },
      },
      create: {
        municipalityId: tx.tenantId,
        oidcSubject: 'demo-a-team-lead',
        displayName: 'Demo A Metering Team Lead (Synthetic)',
        emailHash: createHash('sha256').update('demo-a-team-lead@synthetic.m360.invalid').digest('hex'),
        isServiceAccount: false,
        isSynthetic: true,
      },
      update: {},
    });
    count += 1;

    await tx.db.userProfile.upsert({
      where: {
        municipalityId_oidcSubject: { municipalityId: tx.tenantId, oidcSubject: 'svc-demo-a-ingest' },
      },
      create: {
        municipalityId: tx.tenantId,
        oidcSubject: 'svc-demo-a-ingest',
        displayName: 'Demo A Ingestion Service Account (Synthetic)',
        isServiceAccount: true,
        isSynthetic: true,
      },
      update: {},
    });
    count += 1;

    const meterTeam = await tx.db.orgUnit.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'METER-TEAM' } },
      select: { id: true },
    });
    if (meterTeam) {
      await tx.db.orgUnitMembership.upsert({
        where: {
          municipalityId_orgUnitId_userId: {
            municipalityId: tx.tenantId,
            orgUnitId: meterTeam.id,
            userId: lead.id,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          orgUnitId: meterTeam.id,
          userId: lead.id,
          membershipRole: OrgUnitMembershipRole.lead,
          validFrom: EFFECTIVE_FROM,
        },
        update: {},
      });
    }
  });

  return count;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) M360 Connect simulated
 * municipal source systems (SynthCRM & SynthFSM) and connectors for demo tenants (`demo-a`, `demo-b`).
 * Must NEVER be called against production tenant databases (AGENTS.md C7, C12).
 */
export async function seedDemoTenantConnect(client: TenantClient): Promise<number> {
  let count = 0;

  for (const demo of DEMO_TENANTS) {
    await withTenant(client, demo.id, async (tx) => {
      const metroCode = demo.demarcationCode;

      const crm = await tx.db.sourceSystem.upsert({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-crm' } },
        create: {
          municipalityId: tx.tenantId,
          code: 'synth-crm',
          name: `${metroCode} Simulated Citizen CRM (Synthetic)`,
          municipalEntity: `${metroCode}-CORE`,
          department: 'Customer Operations',
          category: SourceSystemCategory.crm,
          vendor: 'Municipal360 Synthetic Simulator',
          systemVersion: '1.0-sim',
          environment: SourceSystemEnvironment.simulated,
          description:
            'Simulated municipal CRM system generating synthetic service requests for M360 Connect demonstrations (AGENTS.md C7, C12).',
          businessOwner: 'Customer Care Office (Synthetic)',
          technicalOwner: 'ICT Integration Team (Synthetic)',
          authoritativeDomains: ['service_requests'],
          integrationMethods: ['simulated_crm', 'rest_api', 'webhook', 'csv_file'],
          dataClassification: DataClassification.internal,
          operationalStatus: SourceSystemStatus.simulated,
          readOnlyMode: true,
          isSynthetic: true,
        },
        update: {},
      });

      const fsm = await tx.db.sourceSystem.upsert({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-fsm' } },
        create: {
          municipalityId: tx.tenantId,
          code: 'synth-fsm',
          name: `${metroCode} Simulated Field Services (Synthetic)`,
          municipalEntity: `${metroCode}-INFRA`,
          department: 'Infrastructure & Field Operations',
          category: SourceSystemCategory.field_service,
          vendor: 'Municipal360 Synthetic Simulator',
          systemVersion: '1.0-sim',
          environment: SourceSystemEnvironment.simulated,
          description:
            'Simulated municipal FSM system generating synthetic work orders and status events paired with SynthCRM (AGENTS.md C7, C12).',
          businessOwner: 'Field Operations Office (Synthetic)',
          technicalOwner: 'ICT Integration Team (Synthetic)',
          authoritativeDomains: ['work_orders'],
          integrationMethods: ['simulated_fsm', 'rest_api', 'json_file'],
          dataClassification: DataClassification.internal,
          operationalStatus: SourceSystemStatus.simulated,
          readOnlyMode: true,
          isSynthetic: true,
        },
        update: {},
      });

      const connectorsToSeed = [
        {
          sourceSystemId: crm.id,
          code: 'synth-crm-sync',
          name: `${metroCode} Simulated CRM Sync`,
          connectorType: ConnectorType.simulated_crm,
          dataFormat: 'json',
          targetEntity: 'service_request',
          config: {
            metroCode,
            seed: 20261214,
            recordCount: 40,
            batchSize: 20,
            includeSchemaDrift: false,
            simulateOutage: false,
          },
          allowedHosts: [] as string[],
          cred: null as null | { authType: ConnectorAuthType; secretRef: string },
        },
        {
          sourceSystemId: fsm.id,
          code: 'synth-fsm-sync',
          name: `${metroCode} Simulated FSM Sync`,
          connectorType: ConnectorType.simulated_fsm,
          dataFormat: 'json',
          targetEntity: 'work_order',
          config: {
            metroCode,
            seed: 20261214,
            recordCount: 40,
            batchSize: 20,
            includeSchemaDrift: false,
            simulateOutage: false,
          },
          allowedHosts: [] as string[],
          cred: null as null | { authType: ConnectorAuthType; secretRef: string },
        },
        {
          sourceSystemId: crm.id,
          code: 'synth-crm-webhook',
          name: `${metroCode} Simulated CRM Webhook Receiver`,
          connectorType: ConnectorType.webhook,
          dataFormat: 'json',
          targetEntity: 'service_request',
          config: {
            secretRef: 'env:M360_DEMO_WEBHOOK_SECRET',
            toleranceSeconds: 300,
            maxPayloadBytes: 2_097_152,
            entityType: 'service_request',
            idField: 'ticket_no',
            isSynthetic: true,
          },
          allowedHosts: [] as string[],
          cred: { authType: ConnectorAuthType.hmac_webhook, secretRef: 'env:M360_DEMO_WEBHOOK_SECRET' },
        },
        {
          sourceSystemId: crm.id,
          code: 'synth-crm-csv-drop',
          name: `${metroCode} Simulated CRM CSV File Drop`,
          connectorType: ConnectorType.csv_file,
          dataFormat: 'csv',
          targetEntity: 'service_request',
          config: {
            delimiter: ',',
            hasHeader: true,
            batchSize: 500,
            idField: 'ticket_no',
            updatedAtField: 'updated_on',
            entityType: 'service_request',
            isSynthetic: true,
          },
          allowedHosts: [] as string[],
          cred: null,
        },
      ];

      for (const spec of connectorsToSeed) {
        const existing = await tx.db.connector.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: spec.code } },
        });
        if (!existing) {
          const configSha256 = createHash('sha256').update(canonicalJson(spec.config)).digest('hex');
          const created = await tx.db.connector.create({
            data: {
              municipalityId: tx.tenantId,
              sourceSystemId: spec.sourceSystemId,
              code: spec.code,
              name: spec.name,
              connectorType: spec.connectorType,
              status: ConnectorStatus.simulated,
              dataFormat: spec.dataFormat,
              targetEntity: spec.targetEntity,
              expectedFreshnessMinutes: 60,
              readOnly: true,
              isSynthetic: true,
            },
          });
          await tx.db.connectorConfiguration.create({
            data: {
              municipalityId: tx.tenantId,
              connectorId: created.id,
              version: 1,
              configJson: spec.config,
              configSha256,
              allowedHosts: spec.allowedHosts,
              isActive: true,
              createdBy: 'seed-connect',
            },
          });
          if (spec.cred) {
            await tx.db.connectorCredentialReference.create({
              data: {
                municipalityId: tx.tenantId,
                connectorId: created.id,
                authType: spec.cred.authType,
                secretRef: spec.cred.secretRef,
                isActive: true,
                createdBy: 'seed-connect',
              },
            });
          }
          await tx.db.syncSchedule.create({
            data: {
              municipalityId: tx.tenantId,
              connectorId: created.id,
              cronExpression: '0 * * * *',
              timezone: 'Africa/Johannesburg',
              syncMode: SyncMode.incremental,
              enabled: false,
            },
          });
          await tx.db.syncCheckpoint.create({
            data: {
              municipalityId: tx.tenantId,
              connectorId: created.id,
            },
          });
          count += 1;
        }
      }
    });
  }

  return count;
}

const SYNTH_CRM_SCHEMA_FIELDS: readonly RegistrySchemaField[] = [
  {
    name: 'ticket_no',
    dataType: 'string',
    required: true,
    nullable: false,
    hasDefault: false,
    description: 'CRM ticket number',
  },
  { name: 'department', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'service_category', dataType: 'string', required: true, nullable: false, hasDefault: false },
  { name: 'service_subcategory', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'description', dataType: 'string', required: false, nullable: true, hasDefault: false },
  {
    name: 'priority',
    dataType: 'enum',
    required: false,
    nullable: true,
    hasDefault: true,
    enumValues: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'P1', 'P2', 'P3', 'P4'],
  },
  { name: 'source_status', dataType: 'string', required: true, nullable: false, hasDefault: false },
  { name: 'created_on', dataType: 'datetime', required: true, nullable: false, hasDefault: false },
  { name: 'updated_on', dataType: 'datetime', required: false, nullable: true, hasDefault: false },
  { name: 'resolved_on', dataType: 'datetime', required: false, nullable: true, hasDefault: false },
  { name: 'latitude', dataType: 'number', required: false, nullable: true, hasDefault: false },
  { name: 'longitude', dataType: 'number', required: false, nullable: true, hasDefault: false },
  { name: 'ward_code', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'region_name', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'asset_ref', dataType: 'string', required: false, nullable: true, hasDefault: false },
];

const SYNTH_FSM_SCHEMA_FIELDS: readonly RegistrySchemaField[] = [
  {
    name: 'work_order_no',
    dataType: 'string',
    required: true,
    nullable: false,
    hasDefault: false,
    description: 'FSM work order ID',
  },
  { name: 'ticket_no', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'asset_ref', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'department', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'assigned_team', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'work_category', dataType: 'string', required: true, nullable: false, hasDefault: false },
  { name: 'priority', dataType: 'string', required: false, nullable: true, hasDefault: true },
  { name: 'status', dataType: 'string', required: true, nullable: false, hasDefault: false },
  { name: 'scheduled_on', dataType: 'datetime', required: false, nullable: true, hasDefault: false },
  { name: 'started_on', dataType: 'datetime', required: false, nullable: true, hasDefault: false },
  { name: 'completed_on', dataType: 'datetime', required: false, nullable: true, hasDefault: false },
  { name: 'updated_on', dataType: 'datetime', required: false, nullable: true, hasDefault: false },
  { name: 'resolution_notes', dataType: 'string', required: false, nullable: true, hasDefault: false },
  { name: 'evidence_refs', dataType: 'array', required: false, nullable: true, hasDefault: false },
];

function extractMappingRows(config: DeclarativeMappingConfig): {
  fields: {
    sortOrder: number;
    sourcePath: string | null;
    targetField: string;
    targetType: string;
    required: boolean;
    sourceTimezone: string | null;
    defaultValueJson: TenantPrisma.InputJsonValue | null;
    allowDefault: boolean;
    transformJson: TenantPrisma.InputJsonValue | null;
    lookupDomain: string | null;
    valueMapField: string | null;
  }[];
  values: { fieldName: string; sourceValue: string; targetValue: string; isDefault: boolean }[];
} {
  const fields = config.fields.map((f, idx) => ({
    sortOrder: idx,
    sourcePath: f.sourcePath ?? null,
    targetField: f.targetField,
    targetType: f.targetType,
    required: f.required,
    sourceTimezone: f.sourceTimezone ?? null,
    defaultValueJson: f.defaultValue !== undefined ? (f.defaultValue as TenantPrisma.InputJsonValue) : null,
    allowDefault: f.allowDefault,
    transformJson: f.transforms.length > 0 ? (f.transforms as unknown as TenantPrisma.InputJsonValue) : null,
    lookupDomain: f.lookupDomain ?? null,
    valueMapField: f.valueMapField ?? null,
  }));
  const values: { fieldName: string; sourceValue: string; targetValue: string; isDefault: boolean }[] = [];
  for (const [fieldName, entries] of Object.entries(config.valueMaps)) {
    for (const v of entries) {
      values.push({
        fieldName,
        sourceValue: v.sourceValue,
        targetValue: v.targetValue,
        isDefault: v.isDefault,
      });
    }
  }
  return { fields, values };
}

/**
 * Idempotently seeds Phase 3 Sprint 2 Schema Registry baselines, declarative Data Mapping
 * definitions (SynthCRM → ServiceRequest, SynthFSM → WorkOrder), and the 12 configurable
 * Data Quality validation rules for demo tenants (`isSynthetic: true`, AGENTS.md C7).
 */
export async function seedDemoTenantConnectSprint2(client: TenantClient): Promise<number> {
  let count = 0;

  for (const demo of DEMO_TENANTS) {
    await withTenant(client, demo.id, async (tx) => {
      const crm = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-crm' } },
      });
      const fsm = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-fsm' } },
      });

      const schemaSpecs: {
        sourceSystemId: string;
        code: string;
        entityName: string;
        description: string;
        fields: readonly RegistrySchemaField[];
        mappingCode: string;
        mappingName: string;
        targetEntity: CanonicalEntityType;
        mappingConfig: DeclarativeMappingConfig;
      }[] = [];

      if (crm) {
        schemaSpecs.push({
          sourceSystemId: crm.id,
          code: 'synth-crm-service-request',
          entityName: 'service_request',
          description: 'Synthetic CRM service request payload schema v1 (AGENTS.md C7).',
          fields: SYNTH_CRM_SCHEMA_FIELDS,
          mappingCode: 'synth-crm-to-service-request',
          mappingName: 'SynthCRM → Canonical ServiceRequest v1',
          targetEntity: CanonicalEntityType.service_request,
          mappingConfig: DEFAULT_SYNTH_CRM_MAPPING,
        });
      }
      if (fsm) {
        schemaSpecs.push({
          sourceSystemId: fsm.id,
          code: 'synth-fsm-work-order',
          entityName: 'work_order',
          description: 'Synthetic FSM work order payload schema v1 (AGENTS.md C7).',
          fields: SYNTH_FSM_SCHEMA_FIELDS,
          mappingCode: 'synth-fsm-to-work-order',
          mappingName: 'SynthFSM → Canonical WorkOrder v1',
          targetEntity: CanonicalEntityType.work_order,
          mappingConfig: DEFAULT_SYNTH_FSM_MAPPING,
        });
      }

      for (const spec of schemaSpecs) {
        let schema = await tx.db.sourceSchema.findUnique({
          where: {
            municipalityId_sourceSystemId_code: {
              municipalityId: tx.tenantId,
              sourceSystemId: spec.sourceSystemId,
              code: spec.code,
            },
          },
          include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
        });

        let activeSchemaVersionId = schema?.versions[0]?.id ?? null;

        if (!schema) {
          const schemaHash = computeSourceSchemaHash(spec.fields);
          const created = await tx.db.sourceSchema.create({
            data: {
              municipalityId: tx.tenantId,
              sourceSystemId: spec.sourceSystemId,
              code: spec.code,
              entityName: spec.entityName,
              description: spec.description,
              status: SchemaVersionStatus.active,
              isSynthetic: true,
              versions: {
                create: {
                  versionNumber: 1,
                  schemaHash,
                  fieldsJson: spec.fields as unknown as TenantPrisma.JsonArray,
                  compatibilityMode: SchemaCompatibilityMode.backward,
                  status: SchemaVersionStatus.active,
                  effectiveFrom: EFFECTIVE_FROM,
                  createdBy: 'seed-connect-s2',
                  activatedBy: 'seed-connect-s2',
                  activatedAt: EFFECTIVE_FROM,
                },
              },
            },
            include: { versions: true },
          });
          schema = created;
          activeSchemaVersionId = created.versions[0]?.id ?? null;
          if (activeSchemaVersionId) {
            await tx.db.sourceSchema.update({
              where: { id: created.id },
              data: { activeVersionId: activeSchemaVersionId },
            });
          }
          count += 1;
        }

        const existingMap = await tx.db.mappingDefinition.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: spec.mappingCode } },
          include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
        });
        const configSha256 = computeMappingConfigHash(spec.mappingConfig);
        if (!existingMap) {
          const rows = extractMappingRows(spec.mappingConfig);
          const createdMap = await tx.db.mappingDefinition.create({
            data: {
              municipalityId: tx.tenantId,
              sourceSystemId: spec.sourceSystemId,
              sourceSchemaId: schema.id,
              code: spec.mappingCode,
              name: spec.mappingName,
              targetEntity: spec.targetEntity,
              description: `Seeded baseline declarative mapping for ${spec.mappingName} (AGENTS.md C1, C7).`,
              isSynthetic: true,
              versions: {
                create: {
                  versionNumber: 1,
                  sourceSchemaVersionId: activeSchemaVersionId,
                  configJson: spec.mappingConfig,
                  configSha256,
                  status: MappingVersionStatus.active,
                  createdBy: 'seed-connect-s2',
                  approvedBy: 'seed-connect-s2-approver',
                  approvedAt: EFFECTIVE_FROM,
                  activatedAt: EFFECTIVE_FROM,
                  fieldMappings: {
                    create: rows.fields.map((f) => ({
                      sortOrder: f.sortOrder,
                      sourcePath: f.sourcePath,
                      targetField: f.targetField,
                      targetType: f.targetType,
                      required: f.required,
                      sourceTimezone: f.sourceTimezone,
                      ...(f.defaultValueJson !== null ? { defaultValueJson: f.defaultValueJson } : {}),
                      allowDefault: f.allowDefault,
                      ...(f.transformJson !== null ? { transformJson: f.transformJson } : {}),
                      lookupDomain: f.lookupDomain,
                      valueMapField: f.valueMapField,
                    })),
                  },
                  valueMappings: {
                    create: rows.values.map((v) => ({
                      fieldName: v.fieldName,
                      sourceValue: v.sourceValue,
                      targetValue: v.targetValue,
                      isDefault: v.isDefault,
                    })),
                  },
                },
              },
            },
            include: { versions: true },
          });
          if (createdMap.versions[0]?.id) {
            await tx.db.mappingDefinition.update({
              where: { id: createdMap.id },
              data: { activeVersionId: createdMap.versions[0].id },
            });
          }
          count += 1;
        } else if (
          existingMap.isSynthetic &&
          existingMap.versions[0]?.createdBy === 'seed-connect-s2' &&
          existingMap.versions[0].configSha256 !== configSha256
        ) {
          await tx.db.mappingVersion.update({
            where: { id: existingMap.versions[0].id },
            data: {
              configJson: spec.mappingConfig,
              configSha256,
            },
          });
        }
      }

      for (const rule of DEFAULT_DATA_QUALITY_RULES) {
        const existingRule = await tx.db.validationRule.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: rule.code } },
        });
        if (!existingRule) {
          const defHash = computeValidationRuleHash(rule.definition);
          await tx.db.validationRule.create({
            data: {
              municipalityId: tx.tenantId,
              code: rule.code,
              name: rule.name,
              description: null,
              targetEntity: rule.targetEntity,
              dimension: rule.dimension,
              severity: rule.severity,
              failureOutcome: rule.failureOutcome,
              isActive: true,
              isSystemDefault: true,
              isSynthetic: true,
              versions: {
                create: {
                  versionNumber: 1,
                  definitionJson: rule.definition,
                  definitionSha256: defHash,
                  effectiveFrom: EFFECTIVE_FROM,
                  createdBy: 'seed-connect-s2',
                },
              },
            },
          });
          count += 1;
        }
      }
    });
  }

  return count;
}

/**
 * Idempotently seeds baseline Sprint 3 Reconciliation Definition, MatchingRule, and active
 * MatchingRuleVersion (SynthCRM Service Requests <-> SynthFSM Work Orders) for demo tenants.
 * Must NEVER be called against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantConnectSprint3(client: TenantClient): Promise<number> {
  let count = 0;

  for (const demo of DEMO_TENANTS) {
    await withTenant(client, demo.id, async (tx) => {
      const crm = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-crm' } },
      });
      const fsm = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-fsm' } },
      });
      if (!crm || !fsm) return;

      const existing = await tx.db.reconciliationDefinition.findUnique({
        where: {
          municipalityId_code: {
            municipalityId: tx.tenantId,
            code: 'synth-crm-fsm-service-delivery',
          },
        },
        include: {
          matchingRules: { include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } },
        },
      });
      const ruleHash = computeMatchingRuleHash(DEFAULT_CRM_FSM_RECONCILIATION_RULE);
      if (existing) {
        const latestVer = existing.matchingRules[0]?.versions[0];
        if (
          existing.isSynthetic &&
          latestVer?.createdBy === 'seed-connect-s3' &&
          latestVer.ruleConfigSha256 !== ruleHash
        ) {
          await tx.db.matchingRuleVersion.update({
            where: { id: latestVer.id },
            data: {
              ruleConfigJson: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
              ruleConfigSha256: ruleHash,
            },
          });
        }
        return;
      }

      const def = await tx.db.reconciliationDefinition.create({
        data: {
          municipalityId: tx.tenantId,
          code: 'synth-crm-fsm-service-delivery',
          name: `${demo.demarcationCode} CRM Service Request ↔ FSM Work Order Reconciliation (Synthetic)`,
          description:
            'Baseline one-to-many reconciliation between Simulated Citizen CRM service requests and Simulated FSM work orders with grace window, destination completeness gate, duplicate/stale/status checks, and non-auto-merge repeat-complaint candidate detection (AGENTS.md C1, C4, C7).',
          sourceSystemId: crm.id,
          destinationSystemId: fsm.id,
          businessDomain: 'service_delivery',
          sourceEntityType: CanonicalEntityType.service_request,
          destinationEntityType: CanonicalEntityType.work_order,
          cardinality: ReconciliationCardinality.one_to_many,
          matchingStrategy: MatchingStrategy.exact_id,
          matchingFields: [
            DEFAULT_CRM_FSM_RECONCILIATION_RULE.sourceKeyField,
            DEFAULT_CRM_FSM_RECONCILIATION_RULE.destinationKeyField,
          ],
          toleranceConfigJson: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
          reconciliationWindowHours: 720,
          syncGracePeriodMinutes: DEFAULT_CRM_FSM_RECONCILIATION_RULE.syncGracePeriodMinutes,
          requireDestinationSyncComplete: true,
          scheduleCron: '0 */4 * * *',
          exceptionPolicyJson: {
            createExceptionOn: ['unmatched', 'confirmed_duplicate', 'status_mismatch', 'stale_transaction'],
            requireHumanReviewForCandidates: true,
          },
          isActive: true,
          isSynthetic: true,
        },
      });

      const rule = await tx.db.matchingRule.create({
        data: {
          municipalityId: tx.tenantId,
          reconciliationDefinitionId: def.id,
          code: 'synth-crm-fsm-rule-v1',
          name: 'CRM ↔ FSM Exact ID + 1:N Category Discriminator + Geo Repeat Candidates',
          description: 'Default matching rule version 1 seeded for synthetic demonstration.',
          isActive: true,
          isSynthetic: true,
        },
      });

      const version = await tx.db.matchingRuleVersion.create({
        data: {
          municipalityId: tx.tenantId,
          matchingRuleId: rule.id,
          versionNumber: 1,
          ruleConfigJson: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
          ruleConfigSha256: ruleHash,
          effectiveFrom: EFFECTIVE_FROM,
          createdBy: 'seed-connect-s3',
          isActive: true,
        },
      });

      await tx.db.matchingRule.update({
        where: { id: rule.id },
        data: { activeVersionId: version.id },
      });

      count += 1;
    });
  }

  return count;
}

/**
 * Idempotently seeds the initial 12-rule operational assurance catalogue (`M360-R001` – `M360-R012`)
 * as active Version 1 rules for demo tenants (`is_synthetic = true`).
 * Must NEVER be called against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantConnectSprint4(client: TenantClient): Promise<number> {
  let count = 0;

  for (const demo of DEMO_TENANTS) {
    await withTenant(client, demo.id, async (tx) => {
      for (const spec of DEFAULT_BUSINESS_RULES) {
        const existing = await tx.db.businessRule.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: spec.code } },
          include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
        });
        const configHash = computeRuleConfigHash(spec.config);

        if (existing) {
          const latestVer = existing.versions[0];
          if (
            existing.isSynthetic &&
            latestVer?.createdBy === 'seed-connect-s4' &&
            latestVer.ruleConfigSha256 !== configHash
          ) {
            await tx.db.ruleVersion.update({
              where: { id: latestVer.id },
              data: {
                ruleConfigJson: spec.config,
                ruleConfigSha256: configHash,
              },
            });
          }
          continue;
        }

        const rule = await tx.db.businessRule.create({
          data: {
            municipalityId: tx.tenantId,
            code: spec.code,
            name: spec.name,
            description: spec.description,
            targetFactType: spec.config.targetFactType,
            severity: spec.config.severity,
            priority: spec.config.priority,
            departmentScope: spec.config.departmentScope,
            suppressionWindowMinutes: spec.config.suppressionWindowMinutes,
            isActive: true,
            isSystemDefault: true,
            isSynthetic: true,
          },
        });

        const ver = await tx.db.ruleVersion.create({
          data: {
            municipalityId: tx.tenantId,
            businessRuleId: rule.id,
            versionNumber: 1,
            ruleConfigJson: spec.config,
            ruleConfigSha256: configHash,
            status: RuleVersionStatus.active,
            effectiveFrom: EFFECTIVE_FROM,
            createdBy: 'seed-connect-s4',
            publishedBy: 'seed-connect-s4',
            publishedAt: EFFECTIVE_FROM,
          },
        });

        await tx.db.businessRule.update({
          where: { id: rule.id },
          data: { activeVersionId: ver.id },
        });
        count += 1;
      }
    });
  }

  return count;
}

/**
 * Seeds idempotent Phase 3 Sprint 5 workflow definitions (`exception-default`, `corrective-action-default`),
 * 3 independent demonstration SLA policies (explicitly marked `isDemonstrationTarget = true` per §19 & C9),
 * and 2 multi-level escalation policies for `demo-a` and `demo-b` (`is_synthetic = true`).
 */
export async function seedDemoTenantConnectSprint5(client: TenantClient): Promise<number> {
  const wfRepo = new WorkflowRepository();
  const slaRepo = new SlaEscalationRepository();
  let count = 0;

  for (const demo of DEMO_TENANTS) {
    await withTenant(client, demo.id, async (tx) => {
      for (const tpl of DEFAULT_WORKFLOW_TEMPLATES) {
        const existing = await wfRepo.findActiveDefinitionByCode(tx, tpl.code);
        if (!existing) {
          await wfRepo.createOrVersionDefinition(tx, {
            code: tpl.code,
            name: tpl.name,
            description: tpl.description,
            entityType: tpl.entityType,
            config: tpl.config,
            activateImmediately: true,
            createdBy: 'seed-connect-s5',
            isSynthetic: true,
          });
          count += 1;
        }
      }

      for (const sla of DEFAULT_SLA_POLICY_TEMPLATES) {
        const existing = await tx.db.sLAPolicy.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: sla.code } },
        });
        if (!existing) {
          await slaRepo.configureSlaPolicy(tx, {
            code: sla.code,
            name: sla.name,
            description: sla.description,
            category: sla.category,
            config: sla.config,
            createdBy: 'seed-connect-s5',
            isSynthetic: true,
          });
          count += 1;
        }
      }

      for (const esc of DEFAULT_ESCALATION_POLICY_TEMPLATES) {
        const existing = await tx.db.escalationPolicy.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: esc.code } },
        });
        if (!existing) {
          await slaRepo.configureEscalationPolicy(tx, {
            code: esc.code,
            name: esc.name,
            description: esc.description,
            slaCategory: esc.slaCategory,
            config: esc.config,
            createdBy: 'seed-connect-s5',
            isSynthetic: true,
          });
          count += 1;
        }
      }
    });
  }

  return count;
}

/**
 * Idempotently seeds Phase 4A Sprint 1 synthetic billing/metering source systems, Connect connectors,
 * and baseline customer accounts, properties, meters, and 2-year historical tariffs ONLY for demo tenants
 * actively licensed for M360 Revenue (`demo-a`). Must NEVER be called in production (AGENTS.md C7).
 */
export async function seedDemoTenantRevenueSprint1(client: TenantClient): Promise<number> {
  const revRepo = new RevenueMasterRepository();
  let totalSeeded = 0;

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('revenue')) {
      continue;
    }

    await withTenant(client, demo.id, async (tx) => {
      const billingSys = await tx.db.sourceSystem.upsert({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-billing' } },
        create: {
          municipalityId: tx.tenantId,
          code: 'synth-billing',
          name: `${demo.demarcationCode} Simulated Billing ERP (Synthetic)`,
          municipalEntity: `${demo.demarcationCode}-FIN`,
          department: 'Budget & Treasury — Revenue Services',
          category: SourceSystemCategory.billing,
          vendor: 'Municipal360 Synthetic Simulator',
          systemVersion: '1.0-sim',
          environment: SourceSystemEnvironment.simulated,
          description:
            'Synthetic read-only billing & valuation roll source for Phase 4A Sprint 1 demonstrations (AGENTS.md C7, C12).',
          businessOwner: 'Revenue Management Office (Synthetic)',
          technicalOwner: 'ICT Integration Team (Synthetic)',
          authoritativeDomains: ['billing_accounts', 'properties', 'tariffs'],
          integrationMethods: ['simulated_billing', 'csv_file', 'json_file'],
          dataClassification: DataClassification.restricted_pii,
          operationalStatus: SourceSystemStatus.simulated,
          readOnlyMode: true,
          isSynthetic: true,
        },
        update: {},
      });

      const meteringSys = await tx.db.sourceSystem.upsert({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-metering' } },
        create: {
          municipalityId: tx.tenantId,
          code: 'synth-metering',
          name: `${demo.demarcationCode} Simulated Utility Metering AMI (Synthetic)`,
          municipalEntity: `${demo.demarcationCode}-UTIL`,
          department: 'Water & Electricity Metering Operations',
          category: SourceSystemCategory.metering,
          vendor: 'Municipal360 Synthetic Simulator',
          systemVersion: '1.0-sim',
          environment: SourceSystemEnvironment.simulated,
          description:
            'Synthetic read-only water & electricity meter register source for Phase 4A Sprint 1 demonstrations (AGENTS.md C7, C12).',
          businessOwner: 'Utility Metering Office (Synthetic)',
          technicalOwner: 'ICT Integration Team (Synthetic)',
          authoritativeDomains: ['meters'],
          integrationMethods: ['simulated_metering', 'csv_file', 'json_file'],
          dataClassification: DataClassification.internal,
          operationalStatus: SourceSystemStatus.simulated,
          readOnlyMode: true,
          isSynthetic: true,
        },
        update: {},
      });

      const revenueConnectorSpecs = [
        {
          sourceSystemId: billingSys.id,
          code: 'synth-billing-master',
          name: 'Synthetic Billing ERP Master Sync',
          connectorType: ConnectorType.simulated_billing,
          targetEntity: 'billing_account',
        },
        {
          sourceSystemId: meteringSys.id,
          code: 'synth-metering-register',
          name: 'Synthetic Metering Register Sync',
          connectorType: ConnectorType.simulated_metering,
          targetEntity: 'meter',
        },
      ] as const;

      for (const spec of revenueConnectorSpecs) {
        const existingConn = await tx.db.connector.findUnique({
          where: { municipalityId_code: { municipalityId: tx.tenantId, code: spec.code } },
        });
        if (!existingConn) {
          const cfg = { metroCode: demo.demarcationCode, accountCount: 12, batchSize: 25 };
          const created = await tx.db.connector.create({
            data: {
              municipalityId: tx.tenantId,
              sourceSystemId: spec.sourceSystemId,
              code: spec.code,
              name: spec.name,
              connectorType: spec.connectorType,
              status: ConnectorStatus.simulated,
              dataFormat: 'json',
              targetEntity: spec.targetEntity,
              expectedFreshnessMinutes: 1440,
              readOnly: true,
              isSynthetic: true,
            },
          });
          await tx.db.connectorConfiguration.create({
            data: {
              municipalityId: tx.tenantId,
              connectorId: created.id,
              version: 1,
              configJson: cfg,
              configSha256: createHash('sha256').update(canonicalJson(cfg)).digest('hex'),
              allowedHosts: [],
              isActive: true,
              createdBy: 'seed-revenue-s1',
            },
          });
          await tx.db.syncSchedule.create({
            data: {
              municipalityId: tx.tenantId,
              connectorId: created.id,
              cronExpression: '0 2 * * *',
              timezone: 'Africa/Johannesburg',
              syncMode: SyncMode.incremental,
              enabled: false,
            },
          });
          await tx.db.syncCheckpoint.create({
            data: {
              municipalityId: tx.tenantId,
              connectorId: created.id,
            },
          });
        }
      }

      const dataset = generateSyntheticRevenueDataset(demo.demarcationCode, {
        accountCount: 12,
        includeInvalidSamples: false,
      });

      const summary = await revRepo.importValidatedDataset(tx, dataset, {
        actorSubject: 'seed-revenue-s1',
        billingSourceSystemId: billingSys.id,
        meteringSourceSystemId: meteringSys.id,
        lineageBatchId: `seed-revenue-s1-${demo.demarcationCode.toLowerCase()}`,
      });
      totalSeeded +=
        summary.accountsImported +
        summary.propertiesImported +
        summary.metersImported +
        summary.tariffVersionsImported;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 4A Sprint 2
 * transactional revenue records (2 billing periods: FY2025/26 clean baseline `2026-06` and
 * FY2026/27 anomaly showcase `2026-07` with 8 labelled ground-truth discrepancies) for demo
 * tenants licensed for `revenue` (`demo-a`). Must NEVER run against production (AGENTS.md C7).
 */
export async function seedDemoTenantRevenueSprint2(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const txRepo = new RevenueTransactionRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('revenue')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const billingSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-billing' } },
        select: { id: true },
      });
      const meteringSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-metering' } },
        select: { id: true },
      });

      const dataset = generateSyntheticRevenueTransactions(demo.demarcationCode);
      const summary = await txRepo.importValidatedTransactions(tx, dataset, {
        billingSourceSystemId: billingSys?.id ?? null,
        meteringSourceSystemId: meteringSys?.id ?? null,
        lineageBatchId: `seed-revenue-s2-${demo.demarcationCode.toLowerCase()}`,
      });
      totalSeeded +=
        summary.billingPeriodsImported +
        summary.meterReadingsImported +
        summary.consumptionRecordsImported +
        summary.billingRecordsImported +
        summary.paymentsImported +
        summary.paymentAllocationsImported +
        summary.vendingTransactionsImported;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds Phase 4A Sprint 3 M360 Revenue Assurance for revenue-licensed demo tenants (`demo-a`):
 * - All 12 configurable revenue assurance rules (`M360-REV-001`..`012`) in Phase 3's `tenant.business_rule`.
 * - Persisted `RevenueAssessment` and deduplicated `FinancialExposure` rows for `2026-07` linked to
 *   shared `tenant.exception` records (`is_synthetic = true`).
 * - One verified recovery lifecycle example on the `R 66.41` FY2025/26-vs-FY2026/27 tariff error
 *   with distinct maker (`seed-rev-maker`) and independent verifier (`seed-rev-verifier`).
 * Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantRevenueSprint3(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const assuranceRepo = new RevenueAssuranceRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('revenue')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const rulesAdded = await assuranceRepo.ensureRevenueBusinessRules(tx, {
        actorSubject: 'seed-revenue-s3',
        isSynthetic: true,
      });
      totalSeeded += rulesAdded;

      const assessmentRef = `REV-ASMT-SEED-${demo.demarcationCode}-2026-07`;
      const persisted = await assuranceRepo.persistAssessmentAndExposures(tx, {
        periodCode: '2026-07',
        assessedBy: 'seed-revenue-s3',
        correlationId: `seed-rev-s3-${demo.demarcationCode.toLowerCase()}`,
        raiseExceptions: true,
        assessmentRefOverride: assessmentRef,
      });
      if (!persisted) return;
      totalSeeded += persisted.exposuresPersisted;

      // Seed one complete verified recovery lifecycle example (distinct maker != independent verifier)
      const recRef = `REV-REC-SEED-${demo.demarcationCode}-0007`;
      const existingRec = await tx.db.revenueRecovery.findUnique({
        where: { municipalityId_recoveryRef: { municipalityId: tx.tenantId, recoveryRef: recRef } },
        select: { id: true },
      });
      if (!existingRec) {
        const tariffExp = await tx.db.financialExposure.findFirst({
          where: {
            municipalityId: tx.tenantId,
            billingPeriod: { periodCode: '2026-07' },
            category: 'incorrect_tariff_charge',
          },
        });
        if (tariffExp) {
          let ver = tariffExp.version;
          if (tariffExp.stage === 'potential_exposure') {
            const s1 = await assuranceRepo.advanceExposureStage(tx, {
              exposureId: tariffExp.id,
              expectedVersion: ver,
              targetStage: 'under_investigation',
              actorSubject: 'seed-rev-investigator',
              note: 'Verified FY2025/26 stale tariff schedule v1 applied on 2026-07-25 water bill.',
            });
            ver = s1.version;
            const s2 = await assuranceRepo.advanceExposureStage(tx, {
              exposureId: tariffExp.id,
              expectedVersion: ver,
              targetStage: 'confirmed_billing_error',
              actorSubject: 'seed-rev-investigator',
              note: 'Confirmed R 66.41 under-billing variance (R 848.07 expected vs R 781.66 billed).',
            });
            ver = s2.version;
            await assuranceRepo.advanceExposureStage(tx, {
              exposureId: tariffExp.id,
              expectedVersion: ver,
              targetStage: 'authorised_correction',
              actorSubject: 'seed-rev-manager',
              erpCorrectionRef: `ERP-JRN-${demo.demarcationCode}-2026-07-0007`,
              note: 'Finance manager authorised ERP billing recalculation journal.',
            });
          }

          const claim = await assuranceRepo.recordRecoveryClaim(tx, {
            financialExposureId: tariffExp.id,
            recoveryRef: recRef,
            confirmedBillingErrorZar: '66.41',
            authorisedCorrectionZar: '66.41',
            erpAdjustmentRef: `ERP-JRN-${demo.demarcationCode}-2026-07-0007`,
            evidenceSummary:
              'Synthetic billing recalculation journal & settlement receipt (is_synthetic = true).',
            recordedBy: 'seed-rev-maker',
          });

          await assuranceRepo.verifyRecovery(tx, {
            recoveryId: claim.id,
            expectedVersion: claim.version,
            verifierSubject: 'seed-rev-verifier',
            verifiedAdjustmentZar: '66.41',
            confirmedRecoverableAmountZar: '66.41',
            actualRecoveredAmountZar: '66.41',
            verificationNote:
              'Independently verified ERP journal and cash settlement receipt (maker != checker).',
          });
          totalSeeded += 1;
        }
      }
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 4B Sprint 4
 * M360 Service catalogue categories, effective-dated demonstration service standards,
 * departmental/ward routing rules, and synthetic CanonicalServiceRequest fixtures on demo tenants
 * licensed for `service` (currently `demo-a` only).
 * Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantServiceSprint4(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const serviceRepo = new ServiceDeliveryRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('service')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as ServiceMetroCode;
      const dataset = generateSyntheticServiceDataset(metroCode);
      const summary = await serviceRepo.importSyntheticServiceBaseline(tx, dataset);
      totalSeeded +=
        summary.categoriesImported +
        summary.standardsImported +
        summary.routingConfigsImported +
        summary.requestsImported;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 4B Sprint 5
 * M360 Service work orders, SLA clocks/escalations, and backlog snapshots on demo tenants
 * licensed for `service` (currently `demo-a` only).
 * Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantServiceSprint5(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const assuranceRepo = new ServiceAssuranceRepository();
  const asOfIso = '2026-11-15T10:00:00.000Z';

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('service')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as ServiceMetroCode;
      const woDataset = generateSyntheticServiceWorkOrders(metroCode, asOfIso);
      const woSummary = await assuranceRepo.importSyntheticServiceWorkOrders(tx, woDataset);
      await assuranceRepo.runServiceSlaAndEscalationPass(tx, {
        asOfIso,
        actorSubject: 'seed-service-s5',
        correlationId: `seed-svc-s5-${metroCode.toLowerCase()}`,
        isSynthetic: true,
      });
      const snapshots = await assuranceRepo.captureBacklogSnapshots(tx, {
        asOfIso,
        actorSubject: 'seed-service-s5',
      });
      totalSeeded += woSummary.workOrdersImported + snapshots.length;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 4B Sprint 6
 * M360 Service resolutions, completion evidence, citizen feedback, repeat failure clusters,
 * and 6-dimensional performance rollups on demo tenants licensed for `service` (`demo-a` only).
 * Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantServiceSprint6(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const ctRepo = new ServiceControlTowerRepository();
  const asOfIso = '2026-11-15T10:00:00.000Z';

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('service')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as ServiceMetroCode;
      const dataset = generateSyntheticServiceSprint6Dataset(metroCode, asOfIso);
      const summary = await ctRepo.importSyntheticServiceSprint6(tx, dataset, 'seed-service-s6');
      totalSeeded +=
        summary.resolutionsImported +
        summary.evidenceImported +
        summary.feedbackImported +
        summary.repeatFailuresDetected +
        summary.performanceScopesPersisted;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 5 Sprint 1
 * M360 Governance strategic plans, versioned IDPs, KPAs, strategic objectives, programmes,
 * initiatives, and objective-programme links on demo tenants licensed for `governance` (`demo-a` only).
 * Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantGovernanceSprint1(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const governanceRepo = new GovernanceStrategyRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('governance')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as GovernanceMetroCode;
      const dataset = generateSyntheticGovernanceDataset(metroCode);
      const summary = await governanceRepo.importSyntheticGovernanceBaseline(
        tx,
        dataset,
        'seed-governance-s1',
      );
      totalSeeded +=
        summary.plansImported +
        summary.versionsImported +
        summary.kpasImported +
        summary.objectivesImported +
        summary.programmesImported +
        summary.initiativesImported +
        summary.linksImported;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 5 Sprint 2
 * M360 Governance FY2026/27 SDBIP plans/versions, versioned indicators, prior-year baselines,
 * annual/quarterly targets, and organisational scorecards on demo tenants licensed for
 * `governance` (`demo-a` only). Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantGovernanceSprint2(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const sdbipRepo = new GovernanceSdbipRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('governance')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as GovernanceMetroCode;
      const dataset = generateSyntheticSdbipDataset(metroCode);
      const summary = await sdbipRepo.importSyntheticSdbipBaseline(tx, dataset, 'seed-governance-s2');
      totalSeeded +=
        summary.plansImported +
        summary.versionsImported +
        summary.indicatorsImported +
        summary.indicatorVersionsImported +
        summary.baselinesImported +
        summary.targetsImported +
        summary.scorecardsImported;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 5 Sprint 3
 * M360 Governance declarative calculation methodologies, execution snapshots, indicator results,
 * multi-stage submissions/reviews, and an authorised restatement on demo tenants licensed for
 * `governance` (`demo-a` only). Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantGovernanceSprint3(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const calcRepo = new GovernanceCalculationRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('governance')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as GovernanceMetroCode;
      const dataset = generateSyntheticGovernanceSprint3Dataset(metroCode);
      const summary = await calcRepo.importSyntheticGovernanceSprint3(tx, dataset, 'seed-governance-s3');
      totalSeeded +=
        summary.methodologiesImported +
        summary.executionsImported +
        summary.resultsImported +
        summary.submissionsImported +
        summary.reviewsImported +
        summary.adjustmentsImported;
    });
  }

  return totalSeeded;
}

/**
 * Idempotently seeds clearly labelled synthetic (`isSynthetic: true`) Phase 5 Sprint 4
 * M360 Governance Portfolios of Evidence, versioned evidence items & lineage references,
 * independent verification reconciliations (raising deduplicated Phase 3 review exceptions),
 * and an approved immutable historical report snapshot on demo tenants licensed for
 * `governance` (`demo-a` only). Must NEVER run against production tenant databases (AGENTS.md C7).
 */
export async function seedDemoTenantGovernanceSprint4(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const evRepo = new GovernanceEvidenceRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('governance')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const metroCode = (
        ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'].includes(demo.demarcationCode)
          ? demo.demarcationCode
          : 'NMA'
      ) as GovernanceMetroCode;
      const dataset = generateSyntheticGovernanceSprint4Dataset(metroCode);
      const summary = await evRepo.importSyntheticGovernanceSprint4(tx, dataset, 'seed-governance-s4');
      totalSeeded +=
        summary.portfoliosImported +
        summary.itemsImported +
        summary.referencesImported +
        summary.verificationsRecorded +
        summary.reportSnapshotsImported;
    });
  }

  return totalSeeded;
}

/**
 * Seeds Phase 4C — Sprint 7 M360 Indigent Management baseline (versioned policies, criteria,
 * POPIA-protected households incl. accountless/informal residents, members & multi-channel
 * applications) for indigent-licensed synthetic demo tenants only (idempotent).
 */
export async function seedDemoTenantIndigentSprint7(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const repo = new IndigentFoundationRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('indigent')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const dataset = generateSyntheticIndigentSprint7Dataset(demo.demarcationCode);
      const summary = await repo.importSyntheticIndigentSprint7(tx, dataset, 'seed-indigent-s7');
      totalSeeded +=
        summary.policiesImported +
        summary.policyVersionsImported +
        summary.criteriaImported +
        summary.householdsImported +
        summary.membersImported +
        summary.applicationsImported;
    });
  }

  return totalSeeded;
}

/**
 * Seeds Phase 4C — Sprint 8 M360 Indigent income declarations, simulated external verification
 * requests/results (including Scenario #16 provider_unavailable), field verifications,
 * socioeconomic profiles, and eligibility assessments for indigent-licensed demo tenants only.
 */
export async function seedDemoTenantIndigentSprint8(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const repo = new IndigentAssessmentRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('indigent')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const dataset = generateSyntheticIndigentSprint8Dataset(demo.demarcationCode);
      const summary = await repo.importSyntheticIndigentSprint8(tx, dataset, 'seed-indigent-s8');
      totalSeeded +=
        summary.incomeDeclarationsImported +
        summary.verificationRequestsImported +
        summary.fieldVerificationsImported +
        summary.socioeconomicAssessmentsComputed +
        summary.eligibilityAssessmentsComputed;
    });
  }

  return totalSeeded;
}

/**
 * Seeds Phase 4C — Sprint 9 M360 Indigent beneficiary registrations (Scenarios #9/#10/#16 continuity),
 * expired registration + renewal + reassessments (Scenario #14 & NULL != 0), and independent appeal
 * + decision (Scenario #15) for indigent-licensed synthetic demo tenants only (idempotent).
 */
export async function seedDemoTenantIndigentSprint9(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const repo = new IndigentLifecycleRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('indigent')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const dataset = generateSyntheticIndigentSprint9Dataset(demo.demarcationCode);
      const summary = await repo.importSyntheticIndigentSprint9(tx, dataset);
      totalSeeded +=
        summary.beneficiariesImported +
        summary.registrationsImported +
        summary.renewalsImported +
        summary.reassessmentsImported +
        summary.appealsImported +
        summary.appealDecisionsImported;
    });
  }

  return totalSeeded;
}

/**
 * Seeds Phase 4C — Sprint 10 M360 Indigent demonstration benefit types (C9), versioned benefit
 * packages (formal + accountless/informal), flexible benefit allocations (Scenarios #12/#13 +
 * communal standpipe & informal voucher without requiring M360 Revenue), and C3/C5 debt relief
 * applications for indigent-licensed synthetic demo tenants only (idempotent).
 */
export async function seedDemoTenantIndigentSprint10(client: TenantClient): Promise<number> {
  let totalSeeded = 0;
  const repo = new IndigentBenefitsRepository();

  for (const demo of DEMO_TENANTS) {
    if (!(demo.modules as readonly string[]).includes('indigent')) continue;

    await withTenant(client, demo.id, async (tx) => {
      const dataset = generateSyntheticIndigentSprint10Dataset(demo.demarcationCode);
      const summary = await repo.importSyntheticIndigentSprint10(tx, dataset, 'seed-indigent-s10');
      totalSeeded +=
        summary.benefitTypesImported +
        summary.benefitPackagesImported +
        summary.allocationsImported +
        summary.debtReliefImported;
    });
  }

  return totalSeeded;
}
