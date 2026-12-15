import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { ConfigurationService } from './configuration.service.js';
import {
  ConfigDryRunResultType,
  ConfigItemConnection,
  ConfigItemListArgs,
  ConfigItemType,
  ConfigPackExportType,
  ConfigPackImportResultType,
  ConfigSchemaConnection,
  ConfigSchemaListArgs,
  ConfigSchemaType,
  ConfigVersionType,
  CreateConfigVersionInput,
  DecideConfigVersionInput,
  ExportConfigPackArgs,
  ImportConfigPackInput,
  ResolvedConfigurationType,
  RetireConfigVersionInput,
  SubmitConfigVersionInput,
} from './configuration.types.js';

/**
 * GraphQL API for the effective-dated municipal configuration engine (ADR-0005, CFG-1..7).
 * Thin presentation layer: delegates all logic and persistence to `ConfigurationService`.
 */
@RequireTenant()
@Resolver(() => ConfigItemType)
export class ConfigurationResolver {
  constructor(private readonly service: ConfigurationService) {}

  @CheckPolicies((ability) => ability.can('read', 'ConfigItem'))
  @Query(() => ConfigSchemaConnection, {
    description: 'Registered configuration JSON Schemas (Draft 2020-12 generated from Zod).',
    complexity: connectionComplexity,
  })
  configurationSchemas(
    @CurrentAbility() ability: AppAbility,
    @Args() args: ConfigSchemaListArgs,
  ): Connection<ConfigSchemaType> {
    return this.service.listSchemas(ability, args.domain, args.first, args.after);
  }

  @CheckPolicies((ability) => ability.can('read', 'ConfigItem'))
  @Query(() => ConfigItemConnection, {
    description: 'Tenant configuration items and their versions, ordered by (domain, key).',
    complexity: connectionComplexity,
  })
  configurationItems(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ConfigItemListArgs,
  ): Promise<Connection<ConfigItemType>> {
    return this.service.listItems(tenant, ability, args.domain, args.first, args.after);
  }

  @CheckPolicies((ability) => ability.can('read', 'ConfigVersion'))
  @Query(() => ConfigVersionType, {
    nullable: true,
    description: 'Configuration version by ID within the active tenant (with approval history).',
  })
  configurationVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<ConfigVersionType | null> {
    return this.service.getVersion(tenant, ability, id);
  }

  @CheckPolicies((ability) => ability.can('read', 'ConfigVersion'))
  @Query(() => ResolvedConfigurationType, {
    nullable: true,
    description:
      'Resolves the approved configuration version effective as of `asOf` (YYYY-MM-DD, [effectiveFrom, effectiveTo)).',
  })
  resolveConfiguration(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('domain') domain: string,
    @Args('key') key: string,
    @Args('asOf', { type: () => String, nullable: true }) asOf?: string | null,
  ): Promise<ResolvedConfigurationType | null> {
    return this.service.resolveConfig(tenant, ability, domain, key, asOf);
  }

  @CheckPolicies((ability) => ability.can('read', 'ConfigVersion'))
  @Query(() => ConfigDryRunResultType, {
    description:
      'Validates a configuration version, diffs against active approved baseline, and checks overlap impact.',
  })
  dryRunConfigurationVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<ConfigDryRunResultType> {
    return this.service.dryRunVersion(tenant, ability, id);
  }

  @CheckPolicies((ability) => ability.can('read', 'ConfigVersion'))
  @Query(() => ConfigPackExportType, {
    description: 'Exports active approved tenant configuration items as a SHA-256-hashed YAML pack.',
  })
  exportConfigurationPack(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ExportConfigPackArgs,
  ): Promise<ConfigPackExportType> {
    return this.service.exportPack(tenant, ability, args.domains);
  }

  @CheckPolicies((ability) => ability.can('create', 'ConfigVersion'))
  @Mutation(() => ConfigVersionType, {
    description: 'Creates a schema-validated draft configuration version (Idempotency-Key supported).',
  })
  createConfigVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => CreateConfigVersionInput }) input: CreateConfigVersionInput,
  ): Promise<ConfigVersionType> {
    return this.service.createDraft(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @CheckPolicies((ability) => ability.can('submit', 'ConfigVersion'))
  @Mutation(() => ConfigVersionType, {
    description: 'Submits a draft configuration version for maker-checker review (draft -> in_review).',
  })
  submitConfigVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => SubmitConfigVersionInput }) input: SubmitConfigVersionInput,
  ): Promise<ConfigVersionType> {
    return this.service.submitVersion(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'ConfigVersion'))
  @Mutation(() => ConfigVersionType, {
    description:
      'Approves or rejects an in-review configuration version (maker-checker enforced; author cannot approve).',
  })
  decideConfigVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => DecideConfigVersionInput }) input: DecideConfigVersionInput,
  ): Promise<ConfigVersionType> {
    return this.service.decideVersion(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('approve', 'ConfigVersion'))
  @Mutation(() => ConfigVersionType, {
    description:
      'Retires an approved configuration version (approved -> retired) and invalidates resolution caches.',
  })
  retireConfigVersion(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RetireConfigVersionInput }) input: RetireConfigVersionInput,
  ): Promise<ConfigVersionType> {
    return this.service.retireVersion(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('create', 'ConfigVersion'))
  @Mutation(() => ConfigPackImportResultType, {
    description:
      'Imports a validated YAML configuration pack as DRAFT versions only (never auto-activates, CFG-6).',
  })
  importConfigPack(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => ImportConfigPackInput }) input: ImportConfigPackInput,
  ): Promise<ConfigPackImportResultType> {
    return this.service.importPack(tenant, principal, ability, input, correlationId, idempotencyKey);
  }
}
