import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { GraphQLModule } from '@nestjs/graphql';
import { ThrottlerModule } from '@nestjs/throttler';

import { BigIntScalar, DecimalScalar, GeoJsonScalar } from './common/graphql/scalars/index.js';
import { buildGraphqlOptions } from './common/graphql/graphql.options.js';
import { HttpAndGqlThrottlerGuard } from './common/graphql/gql-throttler.guard.js';
import { API_CONFIG, type ApiConfig } from './config/api-config.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './infrastructure/database.module.js';
import { LoggingModule } from './infrastructure/logging.module.js';
import { QueueModule } from './infrastructure/queue.module.js';
import { StorageModule } from './infrastructure/storage.module.js';
import { ValkeyThrottlerStorage } from './infrastructure/valkey-throttler.storage.js';
import { AccessModule } from './modules/access/access.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthorisationModule } from './modules/authorisation/authorisation.module.js';
import { ModuleEntitlementGuard } from './modules/authorisation/module-entitlement.guard.js';
import { PoliciesGuard } from './modules/authorisation/policies.guard.js';
import { ConfigurationModule } from './modules/configuration/configuration.module.js';
import { ConnectModule } from './modules/connect/connect.module.js';
import { DocumentModule } from './modules/documents/document.module.js';
import { GeoModule } from './modules/geo/geo.module.js';
import { GovernanceModule } from './modules/governance/governance.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { OidcAuthGuard } from './modules/identity/oidc-auth.guard.js';
import { IndigentModule } from './modules/indigent/indigent.module.js';
import { MessagingModule } from './modules/messaging/messaging.module.js';
import { NotificationModule } from './modules/notifications/notification.module.js';
import { OrgUnitModule } from './modules/org-unit/org-unit.module.js';
import { PlatformModule } from './modules/platform/platform.module.js';
import { ReferenceModule } from './modules/reference/reference.module.js';
import { ResearchModule } from './modules/research/research.module.js';
import { RevenueModule } from './modules/revenue/revenue.module.js';
import { SecurityEventModule } from './modules/security-events/security-event.module.js';
import { ServiceModule } from './modules/service/service.module.js';
import { TenancyModule } from './modules/tenancy/tenancy.module.js';
import { TenantGuard } from './modules/tenancy/tenant.guard.js';

@Module({
  imports: [
    ConfigModule,
    LoggingModule,
    DatabaseModule,
    QueueModule,
    StorageModule,
    IdentityModule,
    TenancyModule,
    SecurityEventModule,
    AuthorisationModule,
    // Distributed Valkey-backed rate-limit counters shared across API replicas (E1-7, API-1).
    ThrottlerModule.forRootAsync({
      inject: [API_CONFIG, ValkeyThrottlerStorage],
      useFactory: (config: ApiConfig, storage: ValkeyThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: config.rateLimitPerMinute }],
        storage,
      }),
    }),
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => buildGraphqlOptions(config),
    }),
    HealthModule,
    PlatformModule,
    ReferenceModule,
    OrgUnitModule,
    AccessModule,
    AuditModule,
    MessagingModule,
    NotificationModule,
    DocumentModule,
    ConfigurationModule,
    GeoModule,
    ResearchModule,
    ConnectModule,
    RevenueModule,
    ServiceModule,
    IndigentModule,
    GovernanceModule,
  ],
  providers: [
    DecimalScalar,
    BigIntScalar,
    GeoJsonScalar,
    { provide: APP_GUARD, useClass: HttpAndGqlThrottlerGuard },
    { provide: APP_GUARD, useExisting: OidcAuthGuard },
    { provide: APP_GUARD, useExisting: TenantGuard },
    { provide: APP_GUARD, useExisting: ModuleEntitlementGuard },
    { provide: APP_GUARD, useExisting: PoliciesGuard },
    // Validates every GraphQL input and REST body against its class-validator decorators; unknown fields rejected.
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    },
  ],
})
export class AppModule {}
