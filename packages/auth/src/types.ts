/** Verified identity extracted from an OIDC bearer token (never stores or handles passwords). */
export interface AuthenticatedPrincipal {
  /** Stable OIDC subject identifier (`sub`). */
  subject: string;
  /** Human-readable display name (`name` / `preferred_username` / fallback `sub`). */
  displayName: string;
  email?: string;
  /** Roles asserted by the IdP (`realm_access.roles` + top-level `roles`). */
  roles: readonly string[];
  /** Tenant slugs or UUIDs granted by the IdP (`m360_tenants` claim). */
  tenants: readonly string[];
  /** Authentication Methods References (`amr` claim, RFC 8176). */
  amr: readonly string[];
  /** Authentication Context Class Reference (`acr` claim). */
  acr?: string;
  issuer: string;
  issuedAt?: number;
  expiresAt?: number;
}

/**
 * Per-tenant or default MFA verification rules (docs/SECURITY.md §3, SPRINT_01_PROPOSAL E3-2).
 * A token satisfies MFA if ANY configured `requiredAmr` value appears in `claims.amr`, OR `claims.acr`
 * matches ANY configured `requiredAcr` value.
 */
export interface MfaPolicy {
  requireMfa?: boolean;
  requiredAmr?: readonly string[];
  requiredAcr?: readonly string[];
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly reason: 'INVALID_TOKEN' | 'TOKEN_EXPIRED' | 'MFA_REQUIRED',
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export class InvalidTokenError extends AuthError {
  constructor(message = 'Invalid or missing bearer token.') {
    super(message, 'INVALID_TOKEN');
    this.name = 'InvalidTokenError';
  }
}

export class TokenExpiredError extends AuthError {
  constructor(message = 'Bearer token has expired.') {
    super(message, 'TOKEN_EXPIRED');
    this.name = 'TokenExpiredError';
  }
}

export class MfaRequiredError extends AuthError {
  constructor(message = 'Multi-factor authentication assertion is required.') {
    super(message, 'MFA_REQUIRED');
    this.name = 'MfaRequiredError';
  }
}
