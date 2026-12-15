import {
  assertMfaSatisfied,
  DEFAULT_MFA_POLICY,
  isMfaSatisfied,
  MfaRequiredError,
  resolveMfaPolicy,
} from './index.js';

describe('MFA assertion', () => {
  it('accepts standard TOTP / OTP / WebAuthn amr claims', () => {
    expect(isMfaSatisfied({ amr: ['pwd', 'otp'] })).toBe(true);
    expect(isMfaSatisfied({ amr: ['TOTP'] })).toBe(true);
    expect(isMfaSatisfied({ amr: ['webauthn'] })).toBe(true);
    expect(() => {
      assertMfaSatisfied({ amr: ['pwd', 'otp'] });
    }).not.toThrow();
  });

  it('accepts configured acr level when amr is absent (Keycloak LoA style)', () => {
    expect(isMfaSatisfied({ amr: [], acr: '2' })).toBe(true);
    expect(isMfaSatisfied({ amr: [], acr: 'urn:m360:loa:mfa' })).toBe(true);
  });

  it('rejects password-only tokens with MfaRequiredError', () => {
    expect(isMfaSatisfied({ amr: ['pwd'], acr: '1' })).toBe(false);
    expect(isMfaSatisfied({ amr: [] })).toBe(false);
    expect(() => {
      assertMfaSatisfied({ amr: ['pwd'], acr: '1' });
    }).toThrow(MfaRequiredError);
  });

  it('supports per-tenant custom claim mappings from control.tenant.mfa_policy', () => {
    const custom = resolveMfaPolicy(
      { requiredAmr: ['rsa_securid'], requiredAcr: ['urn:muni:loa:3'] },
      DEFAULT_MFA_POLICY,
    );
    expect(isMfaSatisfied({ amr: ['otp'], acr: '2' }, custom)).toBe(false);
    expect(isMfaSatisfied({ amr: ['rsa_securid'] }, custom)).toBe(true);
    expect(isMfaSatisfied({ amr: [], acr: 'urn:muni:loa:3' }, custom)).toBe(true);
  });

  it('falls back safely to platform defaults when tenant JSON is malformed', () => {
    const policy = resolveMfaPolicy({ requiredAmr: 'not-an-array' });
    expect(policy.requireMfa).toBe(true);
    expect(policy.requiredAmr).toEqual(DEFAULT_MFA_POLICY.requiredAmr);
  });
});
