// Seeds public reference data and control-plane catalogues. Run with `pnpm db:seed` after `pnpm db:migrate`.
// Uses the migrator connection because seeding is a deployment step, not application traffic.
import { createPlatformClient } from './client.js';
import { seedDemoTenants, seedModules } from './seed-control.js';
import { seedReferenceData } from './seed-reference.js';
import { seedResearchReferenceCatalogues } from './seed-research-indicators.js';
import {
  seedDemoTenantAccess,
  seedDemoTenantBaselineConfig,
  seedDemoTenantConnect,
  seedDemoTenantConnectSprint2,
  seedDemoTenantConnectSprint3,
  seedDemoTenantConnectSprint4,
  seedDemoTenantConnectSprint5,
  seedDemoTenantGeoAreas,
  seedDemoTenantGovernanceSprint1,
  seedDemoTenantGovernanceSprint2,
  seedDemoTenantGovernanceSprint3,
  seedDemoTenantGovernanceSprint4,
  seedDemoTenantIndigentSprint10,
  seedDemoTenantIndigentSprint7,
  seedDemoTenantIndigentSprint8,
  seedDemoTenantIndigentSprint9,
  seedDemoTenantOrgUnits,
  seedDemoTenantRevenueSprint1,
  seedDemoTenantRevenueSprint2,
  seedDemoTenantRevenueSprint3,
  seedDemoTenantServiceSprint4,
  seedDemoTenantServiceSprint5,
  seedDemoTenantServiceSprint6,
} from './seed-tenant.js';
import { createTenantClient } from './tenant/tenant-context.js';

async function main(): Promise<void> {
  const url = process.env.PLATFORM_MIGRATION_DATABASE_URL;
  if (!url) throw new Error('PLATFORM_MIGRATION_DATABASE_URL is not set');
  const db = createPlatformClient({ connectionString: url, poolMax: 2, applicationName: 'm360-seed' });
  try {
    const count = await seedReferenceData(db);
    const modules = await seedModules(db);
    const research = await seedResearchReferenceCatalogues(db);
    console.log(
      `Seeded ${count} reference municipalities, ${modules} platform modules, ${research.dataSources} public data sources, ${research.financialPeriods} financial periods, ${research.demographics} verified metro demographic baselines, ${research.amountTypes} MFA amount types, and ${research.indicators} versioned research indicators.`,
    );

    const seedDemos = process.env.M360_SEED_DEMO_TENANTS === 'true';
    const env = process.env.M360_ENVIRONMENT ?? 'local';
    if (seedDemos) {
      if (env === 'production') {
        throw new Error(
          'Refusing to seed synthetic demo tenants when M360_ENVIRONMENT=production (AGENTS.md C7).',
        );
      }
      const demos = await seedDemoTenants(db);
      console.log(`Seeded ${demos} synthetic demo tenants (is_demo = true).`);

      const tenantUrl =
        process.env.TENANT_POOL_DATABASE_URL ?? process.env.TENANT_POOL_MIGRATION_DATABASE_URL;
      if (tenantUrl) {
        const tenantDb = createTenantClient({
          connectionString: tenantUrl,
          poolMax: 2,
          applicationName: 'm360-tenant-seed',
        });
        try {
          const orgUnits = await seedDemoTenantOrgUnits(tenantDb);
          const geoAreas = await seedDemoTenantGeoAreas(tenantDb);
          const configs = await seedDemoTenantBaselineConfig(tenantDb);
          const access = await seedDemoTenantAccess(tenantDb);
          const connectConnectors = await seedDemoTenantConnect(tenantDb);
          const connectSprint2 = await seedDemoTenantConnectSprint2(tenantDb);
          const connectSprint3 = await seedDemoTenantConnectSprint3(tenantDb);
          const connectSprint4 = await seedDemoTenantConnectSprint4(tenantDb);
          const connectSprint5 = await seedDemoTenantConnectSprint5(tenantDb);
          const revenueSprint1 = await seedDemoTenantRevenueSprint1(tenantDb);
          const revenueSprint2 = await seedDemoTenantRevenueSprint2(tenantDb);
          const revenueSprint3 = await seedDemoTenantRevenueSprint3(tenantDb);
          const serviceSprint4 = await seedDemoTenantServiceSprint4(tenantDb);
          const serviceSprint5 = await seedDemoTenantServiceSprint5(tenantDb);
          const serviceSprint6 = await seedDemoTenantServiceSprint6(tenantDb);
          const governanceSprint1 = await seedDemoTenantGovernanceSprint1(tenantDb);
          const governanceSprint2 = await seedDemoTenantGovernanceSprint2(tenantDb);
          const governanceSprint3 = await seedDemoTenantGovernanceSprint3(tenantDb);
          const governanceSprint4 = await seedDemoTenantGovernanceSprint4(tenantDb);
          const indigentSprint7 = await seedDemoTenantIndigentSprint7(tenantDb);
          const indigentSprint8 = await seedDemoTenantIndigentSprint8(tenantDb);
          const indigentSprint9 = await seedDemoTenantIndigentSprint9(tenantDb);
          const indigentSprint10 = await seedDemoTenantIndigentSprint10(tenantDb);
          console.log(
            `Seeded ${orgUnits} synthetic org units, ${geoAreas} synthetic geo areas, ${configs} baseline configs, ${access} access records, ${connectConnectors} M360 Connect simulated connectors, ${connectSprint2} Sprint 2 schemas/mappings/DQ rules, ${connectSprint3} Sprint 3 reconciliation definitions, ${connectSprint4} Sprint 4 business rules, ${connectSprint5} Sprint 5 workflow/SLA/escalation policies, ${revenueSprint1} Phase 4A Sprint 1 revenue master/tariff records, ${revenueSprint2} Phase 4A Sprint 2 revenue transactional records, ${revenueSprint3} Phase 4A Sprint 3 revenue rules/exposures/recoveries, ${serviceSprint4} Phase 4B Sprint 4 service catalogue/standards/routing/requests, ${serviceSprint5} Phase 4B Sprint 5 service work orders/backlog snapshots, ${serviceSprint6} Phase 4B Sprint 6 service resolutions/evidence/feedback/repeats/performance, ${governanceSprint1} Phase 5 Sprint 1 M360 Governance strategic plans/IDPs, ${governanceSprint2} Phase 5 Sprint 2 M360 Governance SDBIP plans/indicators/baselines/targets/scorecards, ${governanceSprint3} Phase 5 Sprint 3 M360 Governance methodologies/executions/results/submissions/restatements, ${governanceSprint4} Phase 5 Sprint 4 M360 Governance evidence portfolios/items/verifications/snapshots, ${indigentSprint7} Phase 4C Sprint 7 M360 Indigent policies/households/members/applications, ${indigentSprint8} Phase 4C Sprint 8 M360 Indigent assessments/verifications/field visits, ${indigentSprint9} Phase 4C Sprint 9 M360 Indigent beneficiaries/registrations/renewals/reassessments/appeals, and ${indigentSprint10} Phase 4C Sprint 10 M360 Indigent benefit types/packages/allocations/debt relief (is_synthetic = true).`,
          );
        } finally {
          await tenantDb.$disconnect();
        }
      }
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
