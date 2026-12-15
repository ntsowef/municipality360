import type * as Jose from 'jose';

import { InvalidTokenError, TokenExpiredError, type AuthenticatedPrincipal } from './types.js';

export interface OidcVerifierConfig {
  /** Expected JWT issuer (`iss`), e.g. `http://127.0.0.1:36080/realms/m360`. */
  issuer: string;
  /** Expected JWT audience (`aud`), e.g. `m360-api`. */
  audience: string;
  /**
   * Optional explicit JWKS URI. Defaults to `<issuer>/protocol/openid-connect/certs` (Keycloak standard).
   * Useful inside Docker networks where external `iss` differs from internal JWKS hostname.
   */
  jwksUri?: string;
  /** Allowed clock skew in seconds (default 5). */
  clockToleranceSeconds?: number;
  /** Claim name carrying allowed tenant identifiers (default `m360_tenants`). */
  tenantClaimName?: string;
  /** Minimum ms between remote JWKS reloads on unknown `kid` (default 5 000). */
  jwksCooldownMs?: number;
  /** Maximum ms to cache JWKS keys before refreshing (default 600 000 = 10 min). */
  jwksCacheMaxAgeMs?: number;
}

type JoseModule = typeof Jose;
let joseModulePromise: Promise<JoseModule> | undefined;

function loadJose(): Promise<JoseModule> {
  // jose v6 is ESM-only; dynamic import works natively under Node 24/26 CJS and Jest --experimental-vm-modules.
  joseModulePromise ??= import('jose');
  return joseModulePromise;
}

function asStringArray(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function extractRoles(payload: Record<string, unknown>): string[] {
  const roles = new Set<string>(asStringArray(payload['roles']));
  const realmAccess = payload['realm_access'];
  if (realmAccess && typeof realmAccess === 'object') {
    for (const r of asStringArray((realmAccess as Record<string, unknown>)['roles'])) {
      roles.add(r);
    }
  }
  return [...roles].sort();
}

/**
 * Verifies OIDC bearer access tokens using `jose` remote JWKS with caching and automatic key-rotation
 * reload on unknown `kid`. Never stores passwords or mints credentials.
 */
export class OidcTokenVerifier {
  private readonly jwksUrl: URL;
  private readonly tenantClaimName: string;
  private readonly clockToleranceSeconds: number;
  private readonly jwksCooldownMs: number;
  private readonly jwksCacheMaxAgeMs: number;
  private jwksPromise: Promise<ReturnType<JoseModule['createRemoteJWKSet']>> | undefined;

  constructor(private readonly config: OidcVerifierConfig) {
    const defaultJwks = `${config.issuer.replace(/\/+$/, '')}/protocol/openid-connect/certs`;
    this.jwksUrl = new URL(config.jwksUri && config.jwksUri.trim().length > 0 ? config.jwksUri : defaultJwks);
    this.tenantClaimName = config.tenantClaimName ?? 'm360_tenants';
    this.clockToleranceSeconds = config.clockToleranceSeconds ?? 5;
    this.jwksCooldownMs = config.jwksCooldownMs ?? 5_000;
    this.jwksCacheMaxAgeMs = config.jwksCacheMaxAgeMs ?? 600_000;
  }

  private getJwks(): Promise<ReturnType<JoseModule['createRemoteJWKSet']>> {
    this.jwksPromise ??= loadJose().then((jose) =>
      jose.createRemoteJWKSet(this.jwksUrl, {
        cooldownDuration: this.jwksCooldownMs,
        cacheMaxAge: this.jwksCacheMaxAgeMs,
      }),
    );
    return this.jwksPromise;
  }

  async verifyAuthorizationHeader(authorizationHeader: string | undefined): Promise<AuthenticatedPrincipal> {
    if (!authorizationHeader) {
      throw new InvalidTokenError('Missing Authorization header.');
    }
    const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
    if (!match?.[1]) {
      throw new InvalidTokenError('Malformed Authorization header (expected Bearer token).');
    }
    return this.verifyToken(match[1]);
  }

  async verifyToken(token: string): Promise<AuthenticatedPrincipal> {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new InvalidTokenError('Empty bearer token.');
    }
    const jose = await loadJose();
    const jwks = await this.getJwks();
    try {
      const { payload } = await jose.jwtVerify(trimmed, jwks, {
        issuer: this.config.issuer,
        audience: this.config.audience,
        clockTolerance: this.clockToleranceSeconds,
      });

      const raw = payload as Record<string, unknown>;
      const subject = typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : undefined;
      if (!subject) {
        throw new InvalidTokenError('Token is missing required subject (sub) claim.');
      }

      const name = typeof raw['name'] === 'string' && raw['name'].trim() ? raw['name'].trim() : undefined;
      const preferredUsername =
        typeof raw['preferred_username'] === 'string' && raw['preferred_username'].trim()
          ? raw['preferred_username'].trim()
          : undefined;
      const email = typeof raw['email'] === 'string' && raw['email'].trim() ? raw['email'].trim() : undefined;
      const acr = typeof raw['acr'] === 'string' && raw['acr'].trim() ? raw['acr'].trim() : undefined;

      // Read configured claim (default `m360_tenants`), also accepting legacy singular `m360_tenant` if present.
      const tenants = [
        ...new Set([...asStringArray(raw[this.tenantClaimName]), ...asStringArray(raw['m360_tenant'])]),
      ];

      return {
        subject,
        displayName: name ?? preferredUsername ?? subject,
        ...(email ? { email } : {}),
        roles: extractRoles(raw),
        tenants,
        amr: asStringArray(raw['amr']),
        ...(acr ? { acr } : {}),
        issuer: payload.iss ?? this.config.issuer,
        ...(payload.iat !== undefined ? { issuedAt: payload.iat } : {}),
        ...(payload.exp !== undefined ? { expiresAt: payload.exp } : {}),
      };
    } catch (error) {
      if (error instanceof InvalidTokenError || error instanceof TokenExpiredError) {
        throw error;
      }
      if (error instanceof jose.errors.JWTExpired) {
        throw new TokenExpiredError();
      }
      throw new InvalidTokenError('Bearer token verification failed.');
    }
  }
}
