import { Args, Float, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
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
import { GeoAreaService } from './geo.service.js';
import {
  CreateGeoAreaInput,
  GeoAreaConnection,
  GeoAreaListArgs,
  GeoAreasAtArgs,
  GeoAreaType,
  RetireGeoAreaInput,
  UpdateGeoAreaInput,
} from './geo.types.js';

/** Tenant-scoped PostGIS geographic areas (wards, regions, service areas, DMAs, zones; CORE-6). */
@RequireTenant()
@Resolver(() => GeoAreaType)
export class GeoAreaResolver {
  constructor(private readonly service: GeoAreaService) {}

  @CheckPolicies((ability) => ability.can('read', 'GeoArea'))
  @Query(() => GeoAreaConnection, {
    description: 'Tenant geographic areas ordered by code, protected by forced RLS and CASL geo_area scopes.',
    complexity: connectionComplexity,
  })
  geoAreas(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: GeoAreaListArgs,
  ): Promise<Connection<GeoAreaType>> {
    return this.service.list(tenant, ability, {
      kind: args.kind,
      first: args.first,
      after: args.after,
      simplifyTolerance: args.simplifyTolerance,
    });
  }

  @CheckPolicies((ability) => ability.can('read', 'GeoArea'))
  @Query(() => GeoAreaType, {
    nullable: true,
    description: 'Geographic area by ID within the active tenant.',
  })
  geoArea(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
    @Args('simplifyTolerance', { type: () => Float, nullable: true }) simplifyTolerance?: number,
  ): Promise<GeoAreaType | null> {
    return this.service.findById(tenant, ability, id, simplifyTolerance);
  }

  @CheckPolicies((ability) => ability.can('read', 'GeoArea'))
  @Query(() => GeoAreaConnection, {
    description: 'Tenant geographic areas covering a WGS 84 coordinate (PostGIS ST_Covers, scoped by CASL).',
  })
  geoAreasAt(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: GeoAreasAtArgs,
  ): Promise<Connection<GeoAreaType>> {
    return this.service.findCoveringPoint(tenant, ability, args.location, args.kind, args.simplifyTolerance);
  }

  @CheckPolicies((ability) => ability.can('create', 'GeoArea'))
  @Mutation(() => GeoAreaType, {
    description: 'Creates a tenant geographic area with optional PostGIS-validated GeoJSON boundary.',
  })
  createGeoArea(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => CreateGeoAreaInput }) input: CreateGeoAreaInput,
  ): Promise<GeoAreaType> {
    return this.service.create(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @CheckPolicies((ability) => ability.can('update', 'GeoArea'))
  @Mutation(() => GeoAreaType, {
    description: 'Updates a tenant geographic area metadata or PostGIS GeoJSON boundary (audited).',
  })
  updateGeoArea(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => UpdateGeoAreaInput }) input: UpdateGeoAreaInput,
  ): Promise<GeoAreaType> {
    return this.service.update(tenant, principal, ability, input, correlationId);
  }

  @CheckPolicies((ability) => ability.can('update', 'GeoArea'))
  @Mutation(() => GeoAreaType, {
    description: 'Retires a tenant geographic area by setting validTo (audited).',
  })
  retireGeoArea(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => RetireGeoAreaInput }) input: RetireGeoAreaInput,
  ): Promise<GeoAreaType> {
    return this.service.retire(tenant, principal, ability, input, correlationId);
  }
}
