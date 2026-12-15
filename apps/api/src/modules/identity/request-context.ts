import type { ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext, type GqlContextType } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';
import type { Request } from 'express';

import type { ResolvedTenantContext, TenantSummary } from '../tenancy/tenancy.types.js';

export interface M360Request extends Request {
  m360Principal?: AuthenticatedPrincipal;
  m360Tenant?: ResolvedTenantContext;
  m360AllowedTenants?: readonly TenantSummary[];
  m360Ability?: AppAbility;
}

export function isGraphqlContext(context: ExecutionContext): boolean {
  return context.getType<GqlContextType>() === 'graphql';
}

export function getHttpRequest(context: ExecutionContext): M360Request {
  if (isGraphqlContext(context)) {
    const gqlCtx = GqlExecutionContext.create(context).getContext<{ req: M360Request }>();
    return gqlCtx.req;
  }
  return context.switchToHttp().getRequest<M360Request>();
}
