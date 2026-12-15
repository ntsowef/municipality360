import { createHash } from 'node:crypto';

import { ConnectorError } from './errors.js';
import type { InferredFieldType, SchemaFieldDefinition, SourceSchema } from './types.js';

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerState {
  state: CircuitState;
  consecutiveFailures: number;
  openedAtMs: number | null;
  lastErrorCode?: string;
}

export interface CircuitBreakerStore {
  get(key: string): Promise<CircuitBreakerState>;
  set(key: string, state: CircuitBreakerState): Promise<void>;
}

export class InMemoryCircuitBreakerStore implements CircuitBreakerStore {
  private readonly map = new Map<string, CircuitBreakerState>();

  get(key: string): Promise<CircuitBreakerState> {
    return Promise.resolve(
      this.map.get(key) ?? {
        state: 'closed',
        consecutiveFailures: 0,
        openedAtMs: null,
      },
    );
  }

  set(key: string, state: CircuitBreakerState): Promise<void> {
    this.map.set(key, { ...state });
    return Promise.resolve();
  }
}

export interface CircuitBreakerOptions {
  key: string;
  failureThreshold: number;
  cooldownMs: number;
  store?: CircuitBreakerStore;
  now?: () => number;
}

/**
 * Per-connector circuit breaker preventing retry storms against unavailable municipal systems.
 */
export class CircuitBreaker {
  private readonly store: CircuitBreakerStore;
  private readonly now: () => number;
  private readonly key: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(options: CircuitBreakerOptions) {
    this.key = options.key;
    this.failureThreshold = Math.max(1, options.failureThreshold);
    this.cooldownMs = Math.max(1_000, options.cooldownMs);
    this.store = options.store ?? new InMemoryCircuitBreakerStore();
    this.now = options.now ?? (() => Date.now());
  }

  async snapshot(): Promise<CircuitBreakerState> {
    const current = await this.store.get(this.key);
    if (
      current.state === 'open' &&
      current.openedAtMs !== null &&
      this.now() - current.openedAtMs >= this.cooldownMs
    ) {
      return { ...current, state: 'half_open' };
    }
    return current;
  }

  async assertCanAttempt(): Promise<void> {
    const current = await this.snapshot();
    if (current.state === 'open') {
      throw new ConnectorError(
        'CIRCUIT_OPEN',
        `Circuit breaker is open for connector "${this.key}" after ${current.consecutiveFailures} consecutive failures.`,
        { retryable: true, details: { consecutiveFailures: current.consecutiveFailures } },
      );
    }
    if (current.state === 'half_open') {
      await this.store.set(this.key, current);
    }
  }

  async recordSuccess(): Promise<CircuitBreakerState> {
    const next: CircuitBreakerState = {
      state: 'closed',
      consecutiveFailures: 0,
      openedAtMs: null,
    };
    await this.store.set(this.key, next);
    return next;
  }

  async recordFailure(errorCode?: string): Promise<CircuitBreakerState> {
    const current = await this.store.get(this.key);
    const consecutiveFailures = current.consecutiveFailures + 1;
    const shouldOpen = current.state === 'half_open' || consecutiveFailures >= this.failureThreshold;
    const next: CircuitBreakerState = {
      state: shouldOpen ? 'open' : 'closed',
      consecutiveFailures,
      openedAtMs: shouldOpen ? this.now() : current.openedAtMs,
      ...(errorCode ? { lastErrorCode: errorCode } : {}),
    };
    await this.store.set(this.key, next);
    return next;
  }
}

/**
 * Simple deterministic token-bucket rate limiter protecting municipal source APIs.
 */
export class TokenBucketRateLimiter {
  private tokens: number;
  private lastRefillMs: number;
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(
    rateLimitPerMinute: number,
    options?: { now?: () => number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> },
  ) {
    this.capacity = Math.max(1, rateLimitPerMinute);
    this.tokens = this.capacity;
    this.refillPerMs = this.capacity / 60_000;
    this.now = options?.now ?? (() => Date.now());
    this.lastRefillMs = this.now();
    this.sleepFn = options?.sleep ?? delayWithSignal;
  }

  async acquire(signal?: AbortSignal): Promise<void> {
    const currentNow = this.now();
    const elapsed = Math.max(0, currentNow - this.lastRefillMs);
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    this.lastRefillMs = currentNow;

    if (this.tokens >= 1) {
      this.tokens -= 1;
      return;
    }

    const waitMs = Math.ceil((1 - this.tokens) / this.refillPerMs);
    await this.sleepFn(waitMs, signal);
    this.tokens = 0;
    this.lastRefillMs = this.now();
  }
}

export function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(new ConnectorError('TIMEOUT', 'Operation aborted.', { retryable: true }));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ConnectorError('TIMEOUT', 'Operation aborted.', { retryable: true }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function computeBackoffDelayMs(
  attempt: number,
  baseMs: number,
  maxMs = 30_000,
  jitterFn: () => number = Math.random,
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  const jitter = Math.floor(exp * 0.25 * Math.max(0, Math.min(1, jitterFn())));
  return Math.min(maxMs, Math.floor(exp + jitter));
}

export function computeSha256Hex(input: string | Buffer | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function canonicalStableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStableJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStableJson(record[k])}`).join(',')}}`;
}

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function detectScalarType(val: unknown): InferredFieldType {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean') return 'boolean';
  if (typeof val === 'number') return 'number';
  if (typeof val === 'string') {
    if (ISO_DATETIME_RE.test(val.trim())) return 'datetime';
    return 'string';
  }
  if (Array.isArray(val)) return 'array';
  if (typeof val === 'object') return 'object';
  return 'string';
}

export function computeSchemaHash(fields: readonly SchemaFieldDefinition[]): string {
  const normalised = [...fields]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((f) => ({ name: f.name, type: f.type, required: f.required, nullable: f.nullable }));
  return computeSha256Hex(canonicalStableJson(normalised));
}

/**
 * Infers a deterministic SourceSchema signature from sample records for schema-drift detection.
 */
export function inferSchemaFromRecords(
  entityName: string,
  records: readonly Record<string, unknown>[],
): SourceSchema {
  const fieldStats = new Map<
    string,
    {
      types: Set<InferredFieldType>;
      presentCount: number;
      nullable: boolean;
      samples: (string | number | boolean)[];
    }
  >();

  for (const row of records) {
    for (const [key, value] of Object.entries(row)) {
      let entry = fieldStats.get(key);
      if (!entry) {
        entry = { types: new Set(), presentCount: 0, nullable: false, samples: [] };
        fieldStats.set(key, entry);
      }
      entry.presentCount += 1;
      const detected = detectScalarType(value);
      if (detected === 'null' || value === '') {
        entry.nullable = true;
      } else {
        entry.types.add(detected);
        if (
          entry.samples.length < 3 &&
          (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
        ) {
          const safeSample = typeof value === 'string' ? value.slice(0, 80) : value;
          if (!entry.samples.includes(safeSample)) {
            entry.samples.push(safeSample);
          }
        }
      }
    }
  }

  const total = records.length;
  const fields: SchemaFieldDefinition[] = [...fieldStats.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, stat]) => {
      let type: InferredFieldType = 'null';
      if (stat.types.size === 1) {
        type = [...stat.types][0] ?? 'string';
      } else if (stat.types.size > 1) {
        type = 'mixed';
      }
      const required = total > 0 && stat.presentCount === total && !stat.nullable;
      return {
        name,
        type,
        required,
        nullable: stat.nullable || stat.presentCount < total,
        ...(stat.samples.length > 0 ? { sampleValues: stat.samples } : {}),
      };
    });

  return {
    entityName,
    schemaHash: computeSchemaHash(fields),
    discoveredAt: new Date().toISOString(),
    fields,
    sampleRecordCount: total,
  };
}

export function computeSyncIdempotencyKey(parts: {
  tenantId: string;
  connectorId: string;
  triggerType: string;
  windowKey: string;
}): string {
  const digest = computeSha256Hex(
    `${parts.tenantId.toLowerCase()}|${parts.connectorId.toLowerCase()}|${parts.triggerType}|${parts.windowKey}`,
  );
  return `sync-${digest.slice(0, 32)}`;
}
