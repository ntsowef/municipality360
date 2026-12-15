import { Injectable } from '@nestjs/common';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import type { ResolvedTenantContext } from './tenancy.types.js';

/**
 * Reusable backend service-layer commercial entitlement assertion helper.
 * Enforces active product module licences and feature entitlements inside application services.
 */
@Injectable()
export class EntitlementService {
  hasModule(tenant: ResolvedTenantContext, moduleCode: string): boolean {
    return tenant.licensedModules.includes(moduleCode);
  }

  hasFeature(tenant: ResolvedTenantContext, featureCode: string): boolean {
    return tenant.licensedFeatures.includes(featureCode);
  }

  assertModuleLicensed(tenant: ResolvedTenantContext, moduleCode: string): void {
    if (!this.hasModule(tenant, moduleCode)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        `Product module "${moduleCode}" is not actively licensed for municipality "${tenant.slug}".`,
      );
    }
  }

  assertFeatureEnabled(tenant: ResolvedTenantContext, featureCode: string): void {
    if (!this.hasFeature(tenant, featureCode)) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        `Product feature "${featureCode}" is not enabled for municipality "${tenant.slug}".`,
      );
    }
  }
}
