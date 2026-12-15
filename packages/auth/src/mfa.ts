import { z } from 'zod';

import { MfaRequiredError, type AuthenticatedPrincipal, type MfaPolicy } from './types.js';

export const DEFAULT_MFA_AMR_VALUES = ['otp', 'totp', 'mfa', 'hwk', 'webauthn'] as const;
export const DEFAULT_MFA_ACR_VALUES = ['2', 'urn:m360:loa:mfa'] as const;

export interface ResolvedMfaPolicy {
  requireMfa: boolean;
  requiredAmr: readonly string[];
  requiredAcr: readonly string[];
}

export const DEFAULT_MFA_POLICY: ResolvedMfaPolicy = {
  requireMfa: true,
  requiredAmr: DEFAULT_MFA_AMR_VALUES,
  requiredAcr: DEFAULT_MFA_ACR_VALUES,
};

const mfaPolicySchema = z.object({
  requireMfa: z.boolean().optional(),
  requiredAmr: z.array(z.string().min(1).max(64)).optional(),
  requiredAcr: z.array(z.string().min(1).max(128)).optional(),
});

/** Merges an optional per-tenant JSON `mfa_policy` record onto the platform defaults. */
export function resolveMfaPolicy(raw: unknown, fallback: MfaPolicy = DEFAULT_MFA_POLICY): ResolvedMfaPolicy {
  const base: ResolvedMfaPolicy = {
    requireMfa: fallback.requireMfa ?? DEFAULT_MFA_POLICY.requireMfa,
    requiredAmr: fallback.requiredAmr ?? DEFAULT_MFA_POLICY.requiredAmr,
    requiredAcr: fallback.requiredAcr ?? DEFAULT_MFA_POLICY.requiredAcr,
  };
  if (raw === null || raw === undefined) return base;
  const parsed = mfaPolicySchema.safeParse(raw);
  if (!parsed.success) return base;
  return {
    requireMfa: parsed.data.requireMfa ?? base.requireMfa,
    requiredAmr: parsed.data.requiredAmr ?? base.requiredAmr,
    requiredAcr: parsed.data.requiredAcr ?? base.requiredAcr,
  };
}

/** Returns true when the token's `amr` or `acr` claims prove MFA according to the active policy. */
export function isMfaSatisfied(
  principal: Pick<AuthenticatedPrincipal, 'amr' | 'acr'>,
  policy: MfaPolicy = DEFAULT_MFA_POLICY,
): boolean {
  const resolved = resolveMfaPolicy(undefined, policy);
  if (!resolved.requireMfa) return true;

  const amrSet = new Set(principal.amr.map((v) => v.toLowerCase()));
  for (const expected of resolved.requiredAmr) {
    if (amrSet.has(expected.toLowerCase())) return true;
  }

  if (principal.acr) {
    const acrLower = principal.acr.toLowerCase();
    for (const expected of resolved.requiredAcr) {
      if (acrLower === expected.toLowerCase()) return true;
    }
  }

  return false;
}

/** Fails closed with `MfaRequiredError` (mapped to GraphQL `UNAUTHENTICATED`) if MFA was not asserted. */
export function assertMfaSatisfied(
  principal: Pick<AuthenticatedPrincipal, 'amr' | 'acr'>,
  policy: MfaPolicy = DEFAULT_MFA_POLICY,
): void {
  if (!isMfaSatisfied(principal, policy)) {
    throw new MfaRequiredError();
  }
}
