import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';

import type { ResolvedTenantContext, TenantSummary } from '../tenancy/tenancy.types.js';
import { getHttpRequest } from './request-context.js';

export const IS_PUBLIC_KEY = 'm360:isPublic';
export const REQUIRE_TENANT_KEY = 'm360:requireTenant';

/** Marks a GraphQL resolver/method or REST controller/handler as intentionally unauthenticated. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Marks a GraphQL resolver/method or REST handler as requiring an active, validated tenant context. */
export const RequireTenant = () => SetMetadata(REQUIRE_TENANT_KEY, true);

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedPrincipal => {
    const req = getHttpRequest(context);
    if (!req.m360Principal) {
      throw new Error('CurrentPrincipal requested without OidcAuthGuard.');
    }
    return req.m360Principal;
  },
);

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ResolvedTenantContext => {
    const req = getHttpRequest(context);
    if (!req.m360Tenant) {
      throw new Error('CurrentTenant requested without @RequireTenant() / TenantGuard.');
    }
    return req.m360Tenant;
  },
);

export const OptionalTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ResolvedTenantContext | undefined => {
    return getHttpRequest(context).m360Tenant;
  },
);

export const AllowedTenants = createParamDecorator(
  (_data: unknown, context: ExecutionContext): readonly TenantSummary[] => {
    return getHttpRequest(context).m360AllowedTenants ?? [];
  },
);
