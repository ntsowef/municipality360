import { Inject, Injectable } from '@nestjs/common';
import {
  assertMfaSatisfied,
  MfaRequiredError,
  resolveMfaPolicy,
  type AuthenticatedPrincipal,
  type MfaPolicy,
} from '@m360/auth';
import { LicenceStatus, TenantStatus, type PlatformClient } from '@m360/database';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import type { ResolvedTenantContext, TenantSummary } from './tenancy.types.js';

export interface TenantResolutionResult {
  allowedTenants: readonly TenantSummary[];
  activeTenant?: ResolvedTenantContext;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the active tenant context from `token.m360_tenants ∩ active control.tenant ∩ x-m360-tenant`,
 * computes active product & feature entitlements, and enforces MFA assertions (E2-5, E3-2).
 *
 * Tenant identity NEVER comes from GraphQL arguments or request bodies (AGENTS.md C2).
 */
@Injectable()
export class TenantResolutionService {
  private readonly defaultMfaPolicy: MfaPolicy;

  constructor(
    @Inject(PLATFORM_DB) private readonly platformDb: PlatformClient,
    @Inject(API_CONFIG) config: ApiConfig,
  ) {
    this.defaultMfaPolicy = {
      requireMfa: true,
      requiredAmr: config.oidc.mfaAmrValues,
      requiredAcr: config.oidc.mfaAcrValues,
    };
  }

  async resolve(
    principal: AuthenticatedPrincipal,
    requestedHeader: string | undefined,
    requireTenant: boolean,
  ): Promise<TenantResolutionResult> {
    const today = new Date();
    const todayUtcDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    const tokenClaims = principal.tenants;
    const tokenIds = tokenClaims.filter((c) => UUID_RE.test(c));
    const tokenSlugs = tokenClaims.filter((c) => !UUID_RE.test(c)).map((s) => s.toLowerCase());

    const activeRecords =
      tokenIds.length === 0 && tokenSlugs.length === 0
        ? []
        : await this.platformDb.tenant.findMany({
            where: {
              status: TenantStatus.active,
              OR: [
                ...(tokenIds.length > 0 ? [{ id: { in: tokenIds } }] : []),
                ...(tokenSlugs.length > 0 ? [{ slug: { in: tokenSlugs } }] : []),
              ],
            },
            include: {
              municipality: { select: { demarcationCode: true, name: true } },
              placements: {
                where: {
                  validFrom: { lte: todayUtcDate },
                  OR: [{ validTo: null }, { validTo: { gte: todayUtcDate } }],
                },
                orderBy: { validFrom: 'desc' },
                take: 1,
              },
              entitlements: {
                where: {
                  status: { in: [LicenceStatus.active, LicenceStatus.trial] },
                  validFrom: { lte: todayUtcDate },
                  OR: [{ validTo: null }, { validTo: { gt: todayUtcDate } }],
                },
                include: {
                  module: { include: { features: { select: { code: true, defaultEnabled: true } } } },
                },
                orderBy: { moduleCode: 'asc' },
              },
              featureEntitlements: {
                where: {
                  validFrom: { lte: todayUtcDate },
                  OR: [{ validTo: null }, { validTo: { gt: todayUtcDate } }],
                },
                select: { featureCode: true, enabled: true },
              },
            },
            orderBy: { slug: 'asc' },
          });

    const contexts: ResolvedTenantContext[] = [];
    for (const t of activeRecords) {
      const placement = t.placements[0];
      if (!placement) continue;

      const licensedModules = [...new Set(t.entitlements.map((e) => e.moduleCode))];
      const overrides = new Map<string, boolean>(
        t.featureEntitlements.map((fe) => [fe.featureCode, fe.enabled]),
      );
      const effectiveFeatures = new Set<string>();
      for (const ent of t.entitlements) {
        for (const feat of ent.module.features) {
          const override = overrides.get(feat.code);
          const enabled = override !== undefined ? override : feat.defaultEnabled;
          if (enabled) effectiveFeatures.add(feat.code);
        }
      }

      contexts.push({
        id: t.id,
        tenantId: t.id,
        slug: t.slug,
        municipalityId: t.municipalityId,
        demarcationCode: t.municipality.demarcationCode,
        municipalityName: t.municipality.name,
        isDemo: t.isDemo,
        status: t.status,
        hostingRegion: t.hostingRegion,
        licensedModules,
        licensedFeatures: [...effectiveFeatures].sort(),
        placement: {
          tier: placement.tier,
          databaseName: placement.databaseName,
          connectionSecretRef: placement.connectionSecretRef,
        },
        mfaPolicy: t.mfaPolicy,
      });
    }

    const allowedTenants: TenantSummary[] = contexts.map((c) => ({
      id: c.id,
      slug: c.slug,
      municipalityId: c.municipalityId,
      demarcationCode: c.demarcationCode,
      municipalityName: c.municipalityName,
      isDemo: c.isDemo,
      status: c.status,
      hostingRegion: c.hostingRegion,
      licensedModules: c.licensedModules,
      licensedFeatures: c.licensedFeatures,
    }));

    const requested = requestedHeader?.trim();
    let activeTenant: ResolvedTenantContext | undefined;

    if (requested) {
      const requestedLower = requested.toLowerCase();
      activeTenant = contexts.find(
        (c) => c.slug.toLowerCase() === requestedLower || c.id.toLowerCase() === requestedLower,
      );
      if (!activeTenant) {
        this.enforceMfa(principal, undefined);
        throw m360Error(M360ErrorCode.Forbidden, 'Access to the requested tenant is forbidden.');
      }
    } else if (contexts.length === 1) {
      activeTenant = contexts[0];
    } else if (requireTenant) {
      this.enforceMfa(principal, undefined);
      if (contexts.length === 0) {
        throw m360Error(M360ErrorCode.Forbidden, 'No active tenant is assigned to this principal.');
      }
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'Header x-m360-tenant is required when principal has access to multiple tenants.',
      );
    }

    this.enforceMfa(principal, activeTenant?.mfaPolicy);

    return { allowedTenants, activeTenant };
  }

  /**
   * Resolves a single active tenant by slug for machine-to-machine HMAC-authenticated webhooks
   * (where OIDC user tokens are absent and per-connector HMAC secrets authenticate the caller).
   * Still enforces `TenantStatus.active`, active placement, and computes active commercial entitlements.
   */
  async resolveActiveTenantBySlug(slug: string): Promise<ResolvedTenantContext | null> {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return null;

    const today = new Date();
    const todayUtcDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    const t = await this.platformDb.tenant.findFirst({
      where: { slug: normalized, status: TenantStatus.active },
      include: {
        municipality: { select: { demarcationCode: true, name: true } },
        placements: {
          where: {
            validFrom: { lte: todayUtcDate },
            OR: [{ validTo: null }, { validTo: { gte: todayUtcDate } }],
          },
          orderBy: { validFrom: 'desc' },
          take: 1,
        },
        entitlements: {
          where: {
            status: { in: [LicenceStatus.active, LicenceStatus.trial] },
            validFrom: { lte: todayUtcDate },
            OR: [{ validTo: null }, { validTo: { gt: todayUtcDate } }],
          },
          include: {
            module: { include: { features: { select: { code: true, defaultEnabled: true } } } },
          },
          orderBy: { moduleCode: 'asc' },
        },
        featureEntitlements: {
          where: {
            validFrom: { lte: todayUtcDate },
            OR: [{ validTo: null }, { validTo: { gt: todayUtcDate } }],
          },
          select: { featureCode: true, enabled: true },
        },
      },
    });

    const placement = t?.placements[0];
    if (!t || !placement) return null;

    const licensedModules = [...new Set(t.entitlements.map((e) => e.moduleCode))];
    const overrides = new Map<string, boolean>(
      t.featureEntitlements.map((fe) => [fe.featureCode, fe.enabled]),
    );
    const effectiveFeatures = new Set<string>();
    for (const ent of t.entitlements) {
      for (const feat of ent.module.features) {
        const override = overrides.get(feat.code);
        const enabled = override !== undefined ? override : feat.defaultEnabled;
        if (enabled) effectiveFeatures.add(feat.code);
      }
    }

    return {
      id: t.id,
      tenantId: t.id,
      slug: t.slug,
      municipalityId: t.municipalityId,
      demarcationCode: t.municipality.demarcationCode,
      municipalityName: t.municipality.name,
      isDemo: t.isDemo,
      status: t.status,
      hostingRegion: t.hostingRegion,
      licensedModules,
      licensedFeatures: [...effectiveFeatures].sort(),
      placement: {
        tier: placement.tier,
        databaseName: placement.databaseName,
        connectionSecretRef: placement.connectionSecretRef,
      },
      mfaPolicy: t.mfaPolicy,
    };
  }

  private enforceMfa(principal: AuthenticatedPrincipal, tenantMfaPolicy: unknown): void {
    const policy = resolveMfaPolicy(tenantMfaPolicy, this.defaultMfaPolicy);
    try {
      assertMfaSatisfied(principal, policy);
    } catch (error) {
      if (error instanceof MfaRequiredError) {
        throw m360Error(M360ErrorCode.Unauthenticated, error.message);
      }
      throw error;
    }
  }
}
