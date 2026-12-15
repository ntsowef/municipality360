import { webcrypto } from 'node:crypto';

import { createPkceAuthorizationUrl, deriveCodeChallenge } from './pkce';

// jsdom in Node exposes TextEncoder/crypto variably; bind Node Web Crypto explicitly for deterministic tests.
beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});

describe('OIDC PKCE S256 helpers', () => {
  it('computes RFC 7636 Appendix B S256 code challenge accurately', async () => {
    // RFC 7636 test vector
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const challenge = await deriveCodeChallenge(verifier);
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('builds a Keycloak PKCE authorization URL with S256 and m360-tenant scope', async () => {
    const { url, state, codeVerifier } = await createPkceAuthorizationUrl({
      issuerUrl: 'http://127.0.0.1:36080/realms/m360',
      clientId: 'm360-web',
      redirectUri: 'http://127.0.0.1:36100/auth/callback',
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/realms/m360/protocol/openid-connect/auth');
    expect(parsed.searchParams.get('client_id')).toBe('m360-web');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('state')).toBe(state);
    expect(parsed.searchParams.get('scope')).toContain('m360-tenant');
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);
  });
});
