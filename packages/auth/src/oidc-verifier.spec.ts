import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { CryptoKey } from 'jose';

import { InvalidTokenError, OidcTokenVerifier, TokenExpiredError } from './index.js';

interface TestKeyPair {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: Record<string, unknown>;
}

async function generateRsaKey(kid: string): Promise<TestKeyPair> {
  const jose = await import('jose');
  const { publicKey, privateKey } = await jose.generateKeyPair('RS256');
  const publicJwk = (await jose.exportJWK(publicKey)) as Record<string, unknown>;
  publicJwk['kid'] = kid;
  publicJwk['alg'] = 'RS256';
  publicJwk['use'] = 'sig';
  return { kid, privateKey, publicJwk };
}

describe('OidcTokenVerifier', () => {
  const ISSUER = 'https://idp.m360.test/realms/m360';
  const AUDIENCE = 'm360-api';
  let key1: TestKeyPair;
  let key2: TestKeyPair;
  let activeJwks: Record<string, unknown>[];
  let server: Server;
  let jwksUri: string;
  let jwksFetchCount = 0;

  beforeAll(async () => {
    key1 = await generateRsaKey('key-1');
    key2 = await generateRsaKey('key-2');
    activeJwks = [key1.publicJwk];

    server = createServer((req, res) => {
      if (req.url === '/certs') {
        jwksFetchCount += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: activeJwks }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    jwksUri = `http://127.0.0.1:${port}/certs`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });

  async function signJwt(
    key: TestKeyPair,
    claims: Record<string, unknown>,
    opts: { issuer?: string; audience?: string; expiresIn?: string } = {},
  ): Promise<string> {
    const jose = await import('jose');
    return new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer(opts.issuer ?? ISSUER)
      .setAudience(opts.audience ?? AUDIENCE)
      .setSubject(typeof claims['sub'] === 'string' ? claims['sub'] : 'user-1')
      .setIssuedAt()
      .setExpirationTime(opts.expiresIn ?? '5m')
      .sign(key.privateKey);
  }

  it('verifies a valid bearer token and extracts roles, tenants, amr, and acr', async () => {
    const verifier = new OidcTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, jwksUri });
    const token = await signJwt(key1, {
      sub: 'demo-user-a',
      preferred_username: 'demo-a-analyst',
      name: 'Demo A Analyst',
      email: 'analyst-a@demo.m360.invalid',
      realm_access: { roles: ['analyst', 'research_viewer'] },
      m360_tenants: ['demo-a'],
      amr: ['pwd', 'otp'],
      acr: '2',
    });

    const principal = await verifier.verifyAuthorizationHeader(`Bearer ${token}`);
    expect(principal).toMatchObject({
      subject: 'demo-user-a',
      displayName: 'Demo A Analyst',
      email: 'analyst-a@demo.m360.invalid',
      roles: ['analyst', 'research_viewer'],
      tenants: ['demo-a'],
      amr: ['pwd', 'otp'],
      acr: '2',
      issuer: ISSUER,
    });
  });

  it('caches JWKS and reloads automatically on key rotation', async () => {
    const verifier = new OidcTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUri,
      jwksCooldownMs: 0,
    });

    const before = jwksFetchCount;
    const token1 = await signJwt(key1, { sub: 'u1', m360_tenants: ['demo-a'], amr: ['otp'] });
    await verifier.verifyToken(token1);
    await verifier.verifyToken(token1);
    // Second call uses the cached keyset.
    expect(jwksFetchCount - before).toBe(1);

    // Rotate signing keys on the IdP.
    activeJwks = [key2.publicJwk];
    const token2 = await signJwt(key2, { sub: 'u2', m360_tenants: ['demo-b'], amr: ['otp'] });
    const principal = await verifier.verifyToken(token2);
    expect(principal.subject).toBe('u2');
    expect(principal.tenants).toEqual(['demo-b']);
    expect(jwksFetchCount - before).toBe(2);

    // Restore key1 for remaining tests.
    activeJwks = [key1.publicJwk];
  });

  it('rejects expired tokens with TokenExpiredError', async () => {
    const verifier = new OidcTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      jwksUri,
      clockToleranceSeconds: 0,
    });
    const expired = await signJwt(key1, { sub: 'u-exp' }, { expiresIn: '-10s' });
    await expect(verifier.verifyToken(expired)).rejects.toThrow(TokenExpiredError);
  });

  it('rejects wrong issuer, wrong audience, missing header, and malformed tokens', async () => {
    const verifier = new OidcTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, jwksUri });
    const wrongIss = await signJwt(key1, { sub: 'u1' }, { issuer: 'https://evil.invalid' });
    const wrongAud = await signJwt(key1, { sub: 'u1' }, { audience: 'other-api' });

    await expect(verifier.verifyToken(wrongIss)).rejects.toThrow(InvalidTokenError);
    await expect(verifier.verifyToken(wrongAud)).rejects.toThrow(InvalidTokenError);
    await expect(verifier.verifyAuthorizationHeader(undefined)).rejects.toThrow(InvalidTokenError);
    await expect(verifier.verifyAuthorizationHeader('Basic dXNlcjpwYXNz')).rejects.toThrow(InvalidTokenError);
    await expect(verifier.verifyToken('not.a.jwt')).rejects.toThrow(InvalidTokenError);
  });
});
