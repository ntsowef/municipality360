import { ConnectorError } from './errors.js';

export interface SecretResolver {
  resolve(secretRef: string): Promise<string | null>;
}

const SECRET_REF_PATTERN = /^(env:[A-Z][A-Z0-9_]{1,120}|vault:[a-zA-Z0-9/_-]{2,180}|[A-Z][A-Z0-9_]{1,120})$/;

const FORBIDDEN_CREDENTIAL_SNIPPETS = ['://', 'bearer ', 'basic ', '-----begin', 'eyj'];

/**
 * Validates that a credential reference is strictly a symbolic secret reference name and never
 * an inline secret, connection URI, JWT, or PEM key (AGENTS.md §5, ADR-0023).
 */
export function validateSecretReference(secretRef: string): { valid: boolean; reason?: string } {
  const trimmed = secretRef.trim();
  if (!trimmed || trimmed.length > 200) {
    return { valid: false, reason: 'Secret reference must be between 1 and 200 characters.' };
  }
  const lower = trimmed.toLowerCase();
  for (const snippet of FORBIDDEN_CREDENTIAL_SNIPPETS) {
    if (lower.includes(snippet)) {
      return {
        valid: false,
        reason: 'Secret reference must never contain inline credentials, URIs, tokens, or private keys.',
      };
    }
  }
  if (!SECRET_REF_PATTERN.test(trimmed)) {
    return {
      valid: false,
      reason: 'Secret reference must match "env:VAR_NAME", "vault:path/to/secret", or "ENV_VAR_NAME".',
    };
  }
  return { valid: true };
}

/**
 * Resolves symbolic `env:VAR_NAME` or `VAR_NAME` references from an environment dictionary.
 * Never embeds resolved secret values into error messages.
 */
export class EnvSecretResolver implements SecretResolver {
  constructor(private readonly env: Readonly<Record<string, string | undefined>> = process.env) {}

  resolve(secretRef: string): Promise<string | null> {
    const check = validateSecretReference(secretRef);
    if (!check.valid) {
      return Promise.reject(
        new ConnectorError('CONFIG_INVALID', check.reason ?? 'Invalid secret reference.', {
          retryable: false,
        }),
      );
    }
    const key = secretRef.startsWith('env:') ? secretRef.slice(4) : secretRef;
    const value = this.env[key];
    return Promise.resolve(typeof value === 'string' && value.length > 0 ? value : null);
  }
}

/** Deterministic in-memory resolver for tests and local simulated demonstrations. */
export class MapSecretResolver implements SecretResolver {
  private readonly store: Map<string, string>;

  constructor(entries: Readonly<Record<string, string>> = {}) {
    this.store = new Map(Object.entries(entries));
  }

  resolve(secretRef: string): Promise<string | null> {
    const check = validateSecretReference(secretRef);
    if (!check.valid) {
      return Promise.reject(
        new ConnectorError('CONFIG_INVALID', check.reason ?? 'Invalid secret reference.', {
          retryable: false,
        }),
      );
    }
    const raw = this.store.get(secretRef);
    if (raw !== undefined) return Promise.resolve(raw);
    if (secretRef.startsWith('env:')) {
      return Promise.resolve(this.store.get(secretRef.slice(4)) ?? null);
    }
    return Promise.resolve(null);
  }
}
