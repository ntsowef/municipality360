import type { LoggerOptions } from 'pino';

/**
 * Paths that must never reach a log line (docs/SECURITY.md, AGENTS.md C8).
 * Personal information should not be in log objects in the first place; this list is the safety net.
 */
export const REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.secret',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.idNumber',
  '*.phone',
  '*.email',
];

export interface LoggerConfig {
  service: string;
  level?: string;
  environment?: string;
  /** Optional Pino mixin hook (used to attach active OpenTelemetry `traceId`/`spanId` without coupling logger to OTel). */
  mixin?: () => Record<string, unknown>;
}

/** Pino options for every Municipal360 process. Timestamps are ISO-8601 UTC. */
export function createLoggerOptions({
  service,
  level = 'info',
  environment = 'local',
  mixin,
}: LoggerConfig): LoggerOptions {
  return {
    level,
    base: { service, environment },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
    ...(mixin ? { mixin } : {}),
    formatters: {
      level: (label) => ({ level: label }),
    },
  };
}
