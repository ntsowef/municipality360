import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  RoleAssignmentRepository,
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
} from '@m360/database';
import { buildAbilityFor, EMPTY_SCOPES, type PrincipalScopes } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { IS_PUBLIC_KEY } from '../identity/decorators.js';
import { getHttpRequest, isGraphqlContext } from '../identity/request-context.js';
import { SecurityEventService } from '../security-events/security-event.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import { POLICY_HANDLERS_KEY, type PolicyHandler } from './policies.decorator.js';

/**
 * Layer-1 CASL authorisation guard (ADR-0021, E3-3).
 *
 * Runs after `OidcAuthGuard` and `TenantGuard`. Loads tenant-local role assignments & scopes inside
 * `withTenant`, constructs the CASL `AppAbility`, and enforces deny-by-default: any non-`@Public()`
 * endpoint missing `@CheckPolicies(...)` is rejected with `FORBIDDEN`.
 */
@Injectable()
export class PoliciesGuard implements CanActivate {
  private readonly roleAssignments = new RoleAssignmentRepository();

  constructor(
    private readonly reflector: Reflector,
    private readonly tenancy: TenantContextService,
    private readonly securityEvents: SecurityEventService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = getHttpRequest(context);
    const principal = req.m360Principal;
    if (!principal) {
      if (isGraphqlContext(context)) {
        throw m360Error(M360ErrorCode.Unauthenticated, 'Authentication required.');
      }
      throw new UnauthorizedException('Authentication required.');
    }

    const handlers = this.reflector.getAllAndOverride<PolicyHandler[] | undefined>(POLICY_HANDLERS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!handlers || handlers.length === 0) {
      const msg = 'Endpoint is missing required @CheckPolicies decorator (deny by default).';
      if (isGraphqlContext(context)) throw m360Error(M360ErrorCode.Forbidden, msg);
      throw new ForbiddenException(msg);
    }

    let mergedRoles = [...principal.roles];
    let customPermissions: readonly string[] = [];
    let scopes: PrincipalScopes = EMPTY_SCOPES;
    let isServiceAccount = false;

    if (req.m360Tenant) {
      const grants = await this.tenancy.runInTenant(req.m360Tenant, (tx) =>
        this.roleAssignments.loadGrantsForSubject(tx, principal.subject),
      );
      mergedRoles = [...new Set([...principal.roles, ...grants.roles])];
      customPermissions = grants.customPermissions;
      scopes = grants.scopes;
      isServiceAccount = grants.isServiceAccount;
    }

    const ability = buildAbilityFor({
      subject: principal.subject,
      ...(req.m360Tenant ? { tenantId: req.m360Tenant.tenantId } : {}),
      roles: mergedRoles,
      customPermissions,
      scopes,
      isServiceAccount,
    });
    req.m360Ability = ability;

    const allowed = handlers.every((handler) => handler(ability));
    if (!allowed) {
      if (req.m360Tenant) {
        const correlationId = typeof req.id === 'string' ? req.id : 'unknown';
        await this.securityEvents.recordBestEffort(req.m360Tenant, {
          severity: SecurityEventSeverity.warning,
          category: SecurityEventCategory.authorisation,
          eventType: 'rbac.policy_denied',
          actor: principal.subject,
          outcome: SecurityEventOutcome.denied,
          resource: `${context.getClass().name}.${context.getHandler().name}`,
          correlationId,
          details: { roles: mergedRoles },
        });
      }
      const msg = 'You are not authorised to perform this action.';
      if (isGraphqlContext(context)) throw m360Error(M360ErrorCode.Forbidden, msg);
      throw new ForbiddenException(msg);
    }

    return true;
  }
}
