/**
 * Approved destination URL validator preventing Server-Side Request Forgery (SSRF)
 * for registered public data connectors (Phase 2 Sprint 1, SECURITY.md).
 *
 * Enforces:
 * - HTTPS only (unless `allowLocalHttpForTests` is explicitly set for deterministic localhost test doubles).
 * - No embedded URL credentials (`user:pass@host`).
 * - Blocks loopback, private RFC1918, link-local / cloud metadata (`169.254.169.254`),
 *   CGNAT (`100.64.0.0/10`), IPv6 loopback (`::1`), ULA (`fc00::/7`), link-local (`fe80::/10`),
 *   and internal pseudo-TLDs (`.local`, `.internal`, `.localhost`).
 * - Requires hostname to match an entry in `allowedHosts` (exact match or subdomain of `*.host`).
 */

export class SsrfValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfValidationError';
  }
}

export interface SsrfValidationOptions {
  /** Approved hostnames (e.g. `['municipaldata.treasury.gov.za', 'munimoney-media.openup.org.za']`). */
  allowedHosts: readonly string[];
  /** Only set true in automated tests targeting ephemeral local mock servers. Never set in production. */
  allowLocalHttpForTests?: boolean;
}

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);

function parseIpv4(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if ([a, b, c, d].some((p) => Number.isNaN(p) || p < 0 || p > 255)) return null;
  return [a, b, c, d];
}

export function isBlockedIpOrHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return true;
  }

  const ipv4 = parseIpv4(host);
  if (ipv4) {
    const [a, b] = ipv4;
    // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (a === 0 || a === 10 || a === 127) return true;
    // 100.64.0.0/10 (CGNAT)
    if (a === 100 && b >= 64 && b <= 127) return true;
    // 169.254.0.0/16 (link-local & cloud IMDS)
    if (a === 169 && b === 254) return true;
    // 172.16.0.0/12
    if (a === 172 && b >= 16 && b <= 31) return true;
    // 192.168.0.0/16
    if (a === 192 && b === 168) return true;
    // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
    if (a >= 224) return true;
    return false;
  }

  // IPv6 literals (contains colon)
  if (host.includes(':')) {
    if (
      host === '::' ||
      host === '::1' ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  return false;
}

export function isHostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const h = hostname.toLowerCase();
  for (const raw of allowedHosts) {
    const pattern = raw.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // '.example.gov.za'
      if (h.endsWith(suffix) && h.length > suffix.length) return true;
    } else if (h === pattern) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that an outbound URL is safe and permitted by the registered data source allowlist.
 * Returns the normalised `URL` instance or throws `SsrfValidationError`.
 */
export function validateApprovedDataSourceUrl(rawUrl: string, options: SsrfValidationOptions): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfValidationError(`Invalid data source URL: "${rawUrl}"`);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfValidationError('Data source URLs must not contain embedded credentials.');
  }

  const isHttps = parsed.protocol === 'https:';
  const isLocalHttpAllowed =
    options.allowLocalHttpForTests === true &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');

  if (!isHttps && !isLocalHttpAllowed) {
    throw new SsrfValidationError(
      `Disallowed protocol "${parsed.protocol}" for data source URL; only https: is permitted.`,
    );
  }

  if (!isLocalHttpAllowed && isBlockedIpOrHost(parsed.hostname)) {
    throw new SsrfValidationError(
      `Destination host "${parsed.hostname}" is blocked by SSRF private/loopback network policy.`,
    );
  }

  if (options.allowedHosts.length === 0) {
    throw new SsrfValidationError('Data source must define at least one approved destination host.');
  }

  if (!isHostAllowed(parsed.hostname, options.allowedHosts)) {
    throw new SsrfValidationError(
      `Destination host "${parsed.hostname}" is not in the approved allowlist [${options.allowedHosts.join(', ')}].`,
    );
  }

  return parsed;
}
