import { createHash } from 'node:crypto';

/**
 * Deterministic canonical JSON serialiser: sorts object keys lexicographically so SHA-256 digests
 * stay identical across PostgreSQL JSONB round-trips and JS runtimes (CFG-4, AUD-2).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** Computes the SHA-256 hex digest of a configuration body's canonical JSON representation (CFG-4). */
export function canonicalConfigHash(body: unknown): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}
