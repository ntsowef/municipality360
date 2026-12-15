// Writes the generated GraphQL schema to apps/api/schema.gql (committed). CI fails if it is out of date,
// which makes every schema change visible in review (docs/GRAPHQL_API.md §9).
import 'reflect-metadata';

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';
import { GraphQLSchemaBuilderModule, GraphQLSchemaFactory } from '@nestjs/graphql';
import { lexicographicSortSchema, printSchema } from 'graphql';

import { BigIntScalar, DecimalScalar, GeoJsonScalar } from './common/graphql/scalars/index.js';
import { AccessResolver } from './modules/access/access.resolver.js';
import { AuditResolver } from './modules/audit/audit.resolver.js';
import { ConfigurationResolver } from './modules/configuration/configuration.resolver.js';
import { ConnectResolver } from './modules/connect/connect.resolver.js';
import { ConnectSprint2Resolver } from './modules/connect/connect-sprint2.resolver.js';
import { ConnectSprint3Resolver } from './modules/connect/connect-sprint3.resolver.js';
import { ConnectSprint4Resolver } from './modules/connect/connect-sprint4.resolver.js';
import { ConnectSprint5Resolver } from './modules/connect/connect-sprint5.resolver.js';
import { ConnectSprint6Resolver } from './modules/connect/connect-sprint6.resolver.js';
import { DocumentResolver } from './modules/documents/document.resolver.js';
import { GeoAreaResolver } from './modules/geo/geo.resolver.js';
import { GovernanceCalculationResolver } from './modules/governance/governance-calculation.resolver.js';
import { GovernanceEvidenceResolver } from './modules/governance/governance-evidence.resolver.js';
import { GovernanceSdbipResolver } from './modules/governance/governance-sdbip.resolver.js';
import { GovernanceResolver } from './modules/governance/governance.resolver.js';
import { IdentityResolver } from './modules/identity/identity.resolver.js';
import { IndigentAssessmentResolver } from './modules/indigent/indigent-assessment.resolver.js';
import { IndigentBenefitsResolver } from './modules/indigent/indigent-benefits.resolver.js';
import { IndigentLifecycleResolver } from './modules/indigent/indigent-lifecycle.resolver.js';
import { IndigentResolver } from './modules/indigent/indigent.resolver.js';
import { MessagingResolver } from './modules/messaging/messaging.resolver.js';
import { NotificationResolver } from './modules/notifications/notification.resolver.js';
import { OrgUnitResolver } from './modules/org-unit/org-unit.resolver.js';
import { PlatformResolver } from './modules/platform/platform.resolver.js';
import { MunicipalityResolver } from './modules/reference/municipality.resolver.js';
import { ResearchKnowledgeResolver } from './modules/research/research-knowledge.resolver.js';
import { ResearchResolver } from './modules/research/research.resolver.js';
import { RevenueResolver } from './modules/revenue/revenue.resolver.js';
import { RevenueSprint2Resolver } from './modules/revenue/revenue-sprint2.resolver.js';
import { RevenueSprint3Resolver } from './modules/revenue/revenue-sprint3.resolver.js';
import { SecurityEventResolver } from './modules/security-events/security-event.resolver.js';
import { ServiceResolver } from './modules/service/service.resolver.js';
import { ServiceSprint5Resolver } from './modules/service/service-sprint5.resolver.js';
import { ServiceSprint6Resolver } from './modules/service/service-sprint6.resolver.js';
import { TenancyResolver } from './modules/tenancy/tenancy.resolver.js';
import { TenantAdminResolver } from './modules/tenancy/tenant-admin.resolver.js';

async function main(): Promise<void> {
  const app = await NestFactory.create(GraphQLSchemaBuilderModule, { logger: false });
  await app.init();
  const factory = app.get(GraphQLSchemaFactory);
  const schema = await factory.create(
    [
      PlatformResolver,
      MunicipalityResolver,
      IdentityResolver,
      TenancyResolver,
      TenantAdminResolver,
      OrgUnitResolver,
      AccessResolver,
      AuditResolver,
      SecurityEventResolver,
      MessagingResolver,
      NotificationResolver,
      DocumentResolver,
      ConfigurationResolver,
      GeoAreaResolver,
      ResearchResolver,
      ResearchKnowledgeResolver,
      ConnectResolver,
      ConnectSprint2Resolver,
      ConnectSprint3Resolver,
      ConnectSprint4Resolver,
      ConnectSprint5Resolver,
      ConnectSprint6Resolver,
      RevenueResolver,
      RevenueSprint2Resolver,
      RevenueSprint3Resolver,
      ServiceResolver,
      ServiceSprint5Resolver,
      ServiceSprint6Resolver,
      IndigentResolver,
      IndigentAssessmentResolver,
      IndigentLifecycleResolver,
      IndigentBenefitsResolver,
      GovernanceResolver,
      GovernanceSdbipResolver,
      GovernanceCalculationResolver,
      GovernanceEvidenceResolver,
    ],
    [DecimalScalar, BigIntScalar, GeoJsonScalar],
    {
      dateScalarMode: 'isoDate',
      numberScalarMode: 'integer',
    },
  );
  const out = join(__dirname, '..', 'schema.gql');
  writeFileSync(
    out,
    `# Generated by \`pnpm --filter @m360/api schema:print\`. Do not edit.\n\n${printSchema(lexicographicSortSchema(schema))}\n`,
  );
  await app.close();
  console.log(`Wrote ${out}`);
}

void main();
