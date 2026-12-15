import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthError, OidcTokenVerifier } from '@m360/auth';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { IS_PUBLIC_KEY } from './decorators.js';
import { getHttpRequest, isGraphqlContext } from './request-context.js';

/**
 * Global authentication guard (E3-1).
 * Every operation requires a valid OIDC bearer token unless explicitly annotated with `@Public()`.
 */
@Injectable()
export class OidcAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: OidcTokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = getHttpRequest(context);
    const header = req.headers.authorization;
    try {
      req.m360Principal = await this.verifier.verifyAuthorizationHeader(
        typeof header === 'string' ? header : undefined,
      );
      return true;
    } catch (error) {
      const message = error instanceof AuthError ? error.message : 'Authentication required.';
      if (isGraphqlContext(context)) {
        throw m360Error(M360ErrorCode.Unauthenticated, message);
      }
      throw new UnauthorizedException(message);
    }
  }
}
