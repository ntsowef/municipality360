import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GraphQLError } from 'graphql';

import { M360ErrorCode } from '../../common/graphql/error-codes.js';
import { IS_PUBLIC_KEY, REQUIRE_TENANT_KEY } from '../identity/decorators.js';
import { getHttpRequest, isGraphqlContext } from '../identity/request-context.js';
import { TenantResolutionService } from './tenant-resolution.service.js';

/**
 * Global tenant-resolution and MFA guard (E2-5, E3-2).
 * Runs immediately after `OidcAuthGuard` on every non-`@Public()` operation.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantResolution: TenantResolutionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const requireTenant =
      this.reflector.getAllAndOverride<boolean | undefined>(REQUIRE_TENANT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? false;
    const req = getHttpRequest(context);
    if (!req.m360Principal) {
      throw new UnauthorizedException('Authentication required.');
    }

    const rawHeader = req.headers['x-m360-tenant'];
    const tenantHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    try {
      const resolved = await this.tenantResolution.resolve(req.m360Principal, tenantHeader, requireTenant);
      req.m360AllowedTenants = resolved.allowedTenants;
      req.m360Tenant = resolved.activeTenant;
      return true;
    } catch (error) {
      if (isGraphqlContext(context)) {
        throw error;
      }
      if (error instanceof GraphQLError) {
        const code = error.extensions['code'];
        if (code === M360ErrorCode.Unauthenticated) throw new UnauthorizedException(error.message);
        if (code === M360ErrorCode.Forbidden) throw new ForbiddenException(error.message);
        if (code === M360ErrorCode.BadUserInput) throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
