/**
 * Browser OIDC Authorization Code + PKCE (S256) helpers (SPRINT_01_PROPOSAL E1-1, SECURITY §3).
 *
 * Only the short-lived PKCE verifier and anti-CSRF state are placed in `sessionStorage` across the
 * IdP redirect; tokens are held in memory only and cleared on reload or sign-out.
 */

const PKCE_STATE_KEY = 'm360_oidc_state';
const PKCE_VERIFIER_KEY = 'm360_oidc_verifier';

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function deriveCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

export interface AuthorizationRequestParams {
  issuerUrl: string;
  clientId: string;
  redirectUri: string;
  scope?: string;
}

export async function createPkceAuthorizationUrl(
  params: AuthorizationRequestParams,
): Promise<{ url: string; state: string; codeVerifier: string }> {
  const state = generateRandomToken(24);
  const codeVerifier = generateRandomToken(48);
  const codeChallenge = await deriveCodeChallenge(codeVerifier);

  const authEndpoint = `${params.issuerUrl.replace(/\/+$/, '')}/protocol/openid-connect/auth`;
  const search = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: 'code',
    scope: params.scope ?? 'openid profile email m360-tenant',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    url: `${authEndpoint}?${search.toString()}`,
    state,
    codeVerifier,
  };
}

export function storePkceHandshake(state: string, codeVerifier: string): void {
  sessionStorage.setItem(PKCE_STATE_KEY, state);
  sessionStorage.setItem(PKCE_VERIFIER_KEY, codeVerifier);
}

export function consumePkceHandshake(returnedState: string | null): string {
  const expectedState = sessionStorage.getItem(PKCE_STATE_KEY);
  const codeVerifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
  sessionStorage.removeItem(PKCE_STATE_KEY);
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);

  if (!expectedState || !codeVerifier || returnedState !== expectedState) {
    throw new Error('OIDC state verification failed. Please sign in again.');
  }
  return codeVerifier;
}

export interface TokenExchangeResult {
  accessToken: string;
  idToken?: string;
  expiresIn?: number;
}

export async function exchangeCodeForTokens(params: {
  issuerUrl: string;
  clientId: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
}): Promise<TokenExchangeResult> {
  const tokenEndpoint = `${params.issuerUrl.replace(/\/+$/, '')}/protocol/openid-connect/token`;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    code: params.code,
    code_verifier: params.codeVerifier,
  });

  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as {
    access_token?: string;
    id_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error('Identity provider response did not include an access token.');
  }
  return {
    accessToken: json.access_token,
    ...(json.id_token ? { idToken: json.id_token } : {}),
    ...(typeof json.expires_in === 'number' ? { expiresIn: json.expires_in } : {}),
  };
}

export function buildLogoutUrl(params: {
  issuerUrl: string;
  clientId: string;
  postLogoutRedirectUri: string;
  idTokenHint?: string;
}): string {
  const endpoint = `${params.issuerUrl.replace(/\/+$/, '')}/protocol/openid-connect/logout`;
  const search = new URLSearchParams({
    client_id: params.clientId,
    post_logout_redirect_uri: params.postLogoutRedirectUri,
  });
  if (params.idTokenHint) {
    search.set('id_token_hint', params.idTokenHint);
  }
  return `${endpoint}?${search.toString()}`;
}
