/**
 * In-memory token store for the Control Tower browser session (never writes tokens to localStorage).
 */
export interface SessionTokens {
  accessToken: string;
  idToken?: string;
}

let currentTokens: SessionTokens | null = null;

export function setSessionTokens(tokens: SessionTokens | null): void {
  currentTokens = tokens;
}

export function getSessionTokens(): SessionTokens | null {
  return currentTokens;
}
