import { ForbiddenException, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SecurityEventCategory, SecurityEventOutcome, SecurityEventSeverity } from '@m360/database';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { IS_PUBLIC_KEY } from '../identity/decorators.js';
import { getHttpRequest, isGraphqlContext } from '../identity/request-context.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { REQUIRED_FEATURES_KEY, REQUIRED_MODULES_KEY } from '../tenancy/entitlement.decorator.js';
import { EntitlementService } from '../tenancy/entitlement.service.js';

/**
 * Enforces commercial product module & feature entitlements (`@RequireModule` / `@RequireFeature`)
 * inside the backend request pipeline right after `TenantGuard` and before `PoliciesGuard`.
 */
@Injectable()
export class ModuleEntitlementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: EntitlementService,
    private readonly securityEvents: SecurityEventService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const requiredModules =
      this.reflector.getAllAndOverride<string[] | undefined>(REQUIRED_MODULES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const requiredFeatures =
      this.reflector.getAllAndOverride<string[] | undefined>(REQUIRED_FEATURES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (requiredModules.length === 0 && requiredFeatures.length === 0) {
      return true;
    }

    const req = getHttpRequest(context);
    const tenant = req.m360Tenant;
    if (!tenant) {
      const msg = 'An active municipal tenant is required for licensed module operations.';
      if (isGraphqlContext(context)) throw m360Error(M360ErrorCode.Forbidden, msg);
      throw new ForbiddenException(msg);
    }

    const correlationId = typeof req.id === 'string' ? req.id : 'unknown';
    const actor = req.m360Principal?.subject ?? 'anonymous';

    for (const moduleCode of requiredModules) {
      if (!this.entitlements.hasModule(tenant, moduleCode)) {
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.entitlement,
          eventType: 'entitlement.module_denied',
          actor,
          outcome: SecurityEventOutcome.denied,
          resource: `module:${moduleCode}`,
          correlationId,
          details: { requiredModule: moduleCode, handler: context.getHandler().name },
        });
        const msg = `Product module "${moduleCode}" is not actively licensed for municipality "${tenant.slug}".`;
        if (isGraphqlContext(context)) throw m360Error(M360ErrorCode.Forbidden, msg);
        throw new ForbiddenException(msg);
      }
    }

    for (const featureCode of requiredFeatures) {
      if (!this.entitlements.hasFeature(tenant, featureCode)) {
        await this.securityEvents.recordBestEffort(tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.entitlement,
          eventType: 'entitlement.feature_denied',
          actor,
          outcome: SecurityEventOutcome.denied,
          resource: `feature:${featureCode}`,
          correlationId,
          details: { requiredFeature: featureCode, handler: context.getHandler().name },
        });
        const msg = `Product feature "${featureCode}" is not enabled for municipality "${tenant.slug}".`;
        if (isGraphqlContext(context)) throw m360Error(M360ErrorCode.Forbidden, msg);
        throw new ForbiddenException(msg);
      }
    }

    return true;
  }
}
