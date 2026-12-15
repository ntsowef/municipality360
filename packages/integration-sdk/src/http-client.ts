import { lookup as dnsLookup } from 'node:dns/promises';

import { isBlockedIpOrHost, validateApprovedDataSourceUrl } from '@m360/shared-types';

import { classifyConnectorError, classifyHttpStatus, ConnectorError } from './errors.js';
import {
  CircuitBreaker,
  computeBackoffDelayMs,
  delayWithSignal,
  TokenBucketRateLimiter,
  type CircuitBreakerStore,
} from './resilience.js';
import type { ConnectorHttpClient, HttpRequestOptions, HttpResponseResult } from './types.js';

export type { HttpRequestOptions, HttpResponseResult };

export type DnsLookupFn = (hostname: string) => Promise<readonly { address: string; family: number }[]>;

export interface SsrfSafeHttpClientOptions {
  connectorKey: string;
  allowedHosts: readonly string[];
  timeoutMs?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  rateLimitPerMinute?: number;
  circuitBreakerThreshold?: number;
  circuitBreakerCooldownMs?: number;
  circuitBreakerStore?: CircuitBreakerStore;
  /** Strictly for isolated local test servers and synthetic demo servers; never enabled for live endpoints. */
  allowLocalHttpForTests?: boolean;
  fetchImpl?: typeof fetch;
  dnsLookupImpl?: DnsLookupFn;
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  jitterFn?: () => number;
}

const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class SsrfSafeHttpClient implements ConnectorHttpClient {
  private readonly allowedHosts: readonly string[];
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly allowLocalHttpForTests: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly dnsLookupImpl: DnsLookupFn;
  private readonly sleepImpl: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly jitterFn: () => number;
  readonly circuitBreaker: CircuitBreaker;
  private readonly rateLimiter: TokenBucketRateLimiter;

  constructor(options: SsrfSafeHttpClientOptions) {
    this.allowedHosts = options.allowedHosts;
    this.timeoutMs = Math.max(500, options.timeoutMs ?? 15_000);
    this.maxRetries = Math.max(0, options.maxRetries ?? 3);
    this.backoffBaseMs = Math.max(10, options.backoffBaseMs ?? 250);
    this.allowLocalHttpForTests = options.allowLocalHttpForTests === true;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.dnsLookupImpl =
      options.dnsLookupImpl ?? ((hostname) => dnsLookup(hostname, { all: true, order: 'verbatim' }));
    this.sleepImpl = options.sleepImpl ?? delayWithSignal;
    this.jitterFn = options.jitterFn ?? Math.random;
    this.circuitBreaker = new CircuitBreaker({
      key: options.connectorKey,
      failureThreshold: options.circuitBreakerThreshold ?? 5,
      cooldownMs: options.circuitBreakerCooldownMs ?? 60_000,
      ...(options.circuitBreakerStore ? { store: options.circuitBreakerStore } : {}),
    });
    this.rateLimiter = new TokenBucketRateLimiter(options.rateLimitPerMinute ?? 120, {
      sleep: this.sleepImpl,
    });
  }

  /**
   * Validates URL syntax, allowlist membership, and DNS resolution against SSRF & DNS rebinding.
   */
  async assertUrlAllowed(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
      parsed = validateApprovedDataSourceUrl(rawUrl, {
        allowedHosts: this.allowedHosts,
        allowLocalHttpForTests: this.allowLocalHttpForTests,
      });
    } catch (err) {
      throw new ConnectorError(
        'SSRF_BLOCKED',
        err instanceof Error ? err.message : 'Outbound URL rejected by SSRF guard.',
        { retryable: false, cause: err },
      );
    }

    const isLocalTestHost =
      this.allowLocalHttpForTests && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');

    if (!isLocalTestHost) {
      let addresses: readonly { address: string; family: number }[];
      try {
        addresses = await this.dnsLookupImpl(parsed.hostname);
      } catch (err) {
        throw new ConnectorError('UPSTREAM_UNAVAILABLE', `DNS lookup failed for host "${parsed.hostname}".`, {
          retryable: true,
          cause: err,
        });
      }
      if (addresses.length === 0) {
        throw new ConnectorError(
          'DNS_REBINDING_BLOCKED',
          `DNS resolution returned no addresses for "${parsed.hostname}".`,
          { retryable: false },
        );
      }
      for (const entry of addresses) {
        if (isBlockedIpOrHost(entry.address)) {
          throw new ConnectorError(
            'DNS_REBINDING_BLOCKED',
            `Host "${parsed.hostname}" resolved to blocked internal/private IP address.`,
            { retryable: false, details: { hostname: parsed.hostname } },
          );
        }
      }
    }

    return parsed;
  }

  async request(rawUrl: string, options: HttpRequestOptions = {}): Promise<HttpResponseResult> {
    await this.circuitBreaker.assertCanAttempt();

    let lastError: ConnectorError | undefined;
    const maxAttempts = this.maxRetries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const started = performance.now();
      try {
        await this.rateLimiter.acquire(options.signal);
        const result = await this.executeOnceWithSafeRedirects(rawUrl, options, started, attempt);
        await this.circuitBreaker.recordSuccess();
        return result;
      } catch (err) {
        const classified = classifyConnectorError(err);
        const connectorErr =
          err instanceof ConnectorError
            ? err
            : new ConnectorError(classified.code, classified.message, {
                retryable: classified.retryable,
                ...(classified.httpStatus !== undefined ? { httpStatus: classified.httpStatus } : {}),
                cause: err,
              });
        lastError = connectorErr;

        // Only trip circuit breaker on connectivity/upstream/rate-limit failures, not client-side SSRF/config mistakes.
        if (connectorErr.retryable || connectorErr.code === 'AUTH_FAILED') {
          await this.circuitBreaker.recordFailure(connectorErr.code);
        }

        if (!connectorErr.retryable || attempt >= maxAttempts) {
          throw connectorErr;
        }

        const delayMs = computeBackoffDelayMs(attempt, this.backoffBaseMs, 30_000, this.jitterFn);
        await this.sleepImpl(delayMs, options.signal);
      }
    }

    throw (
      lastError ??
      new ConnectorError('UNKNOWN_ERROR', 'HTTP request failed after retries.', { retryable: true })
    );
  }

  private async executeOnceWithSafeRedirects(
    initialUrl: string,
    options: HttpRequestOptions,
    startedAt: number,
    attempt: number,
  ): Promise<HttpResponseResult> {
    let currentUrl = initialUrl;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const validated = await this.assertUrlAllowed(currentUrl);
      const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
      const mergedSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

      const response = await this.fetchImpl(validated.toString(), {
        method: options.method ?? 'GET',
        headers: {
          'user-agent': 'Municipal360-Connect-SDK/1.0 (Read-Only Assurance)',
          ...options.headers,
        },
        ...(options.body !== undefined ? { body: options.body } : {}),
        redirect: 'manual',
        signal: mergedSignal,
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          throw new ConnectorError(
            'SSRF_BLOCKED',
            `Redirect limit exceeded or missing Location header (HTTP ${response.status}).`,
            { retryable: false, httpStatus: response.status },
          );
        }
        currentUrl = new URL(location, validated).toString();
        continue;
      }

      const bodyText = await response.text();
      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));

      if (response.status === 304 || (response.status >= 200 && response.status < 300)) {
        return {
          status: response.status,
          headers: response.headers,
          bodyText,
          url: validated.toString(),
          latencyMs,
          attempts: attempt,
        };
      }

      const classified = classifyHttpStatus(response.status);
      throw new ConnectorError(
        classified.code,
        `Upstream HTTP ${response.status} from "${validated.hostname}".`,
        {
          retryable: classified.retryable,
          httpStatus: response.status,
        },
      );
    }

    throw new ConnectorError('SSRF_BLOCKED', 'Too many HTTP redirects.', { retryable: false });
  }
}
