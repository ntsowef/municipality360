import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  M360_ENVIRONMENT: z.string().min(1).default('local'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  VALKEY_HOST: z.string().min(1),
  VALKEY_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  VALKEY_PASSWORD: z.string().min(1),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  PLATFORM_DATABASE_URL: z
    .string()
    .default('')
    .refine((v) => v === '' || /^postgres(ql)?:\/\//.test(v), 'Must be empty or a PostgreSQL URL'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),
  /** Polling interval for the transactional outbox relay in ms (0 disables timer, e.g. in deterministic tests). */
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(0).max(60_000).default(2_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  /** Optional Prometheus HTTP metrics port (0 disables listener; disabled in tests). */
  WORKER_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  SMTP_ENABLED: z.string().default('false'),
  SMTP_HOST: z.string().default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(36026),
  SMTP_FROM: z.string().default('noreply@municipal360.invalid'),
  S3_ENDPOINT: z.string().optional(),
  S3_ENDPOINT_URL: z.string().optional(),
  S3_REGION: z.string().default('af-south-1'),
  S3_BUCKET: z.string().optional(),
  S3_BUCKET_EVIDENCE: z.string().optional(),
  S3_BRONZE_BUCKET: z.string().optional(),
  S3_BUCKET_BRONZE: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().default('m360-local'),
  S3_SECRET_ACCESS_KEY: z.string().default('m360-local'),
  MFA_API_BASE_URL: z.string().optional(),
  MUNICIPAL_FINANCE_API_BASE: z.string().optional(),
  MFA_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
  MFA_USER_AGENT: z.string().default('Municipal360-Research/1.0'),
});

export interface WorkerConfig {
  environment: string;
  logLevel: string;
  valkey: { host: string; port: number; password: string };
  concurrency: number;
  database: { platformUrl?: string; poolMax: number };
  outbox: { pollIntervalMs: number; batchSize: number };
  metricsPort: number;
  smtp: { enabled: boolean; host: string; port: number; from: string };
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    bronzeBucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
  mfa: {
    baseUrl: string;
    maxConcurrency: number;
    userAgent: string;
  };
}

export const WORKER_CONFIG = Symbol('WORKER_CONFIG');

export function loadWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Invalid worker configuration. Check these environment variables: ${names}`);
  }
  const e = parsed.data;
  return {
    environment: e.M360_ENVIRONMENT,
    logLevel: e.LOG_LEVEL,
    valkey: { host: e.VALKEY_HOST, port: e.VALKEY_PORT, password: e.VALKEY_PASSWORD },
    concurrency: e.WORKER_CONCURRENCY,
    database: {
      ...(e.PLATFORM_DATABASE_URL ? { platformUrl: e.PLATFORM_DATABASE_URL } : {}),
      poolMax: e.DATABASE_POOL_MAX,
    },
    outbox: {
      pollIntervalMs: e.OUTBOX_POLL_INTERVAL_MS,
      batchSize: e.OUTBOX_BATCH_SIZE,
    },
    metricsPort: e.NODE_ENV === 'test' ? 0 : e.WORKER_METRICS_PORT,
    smtp: {
      enabled: e.NODE_ENV !== 'test' && e.SMTP_ENABLED.toLowerCase() === 'true',
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      from: e.SMTP_FROM,
    },
    s3: {
      endpoint: e.S3_ENDPOINT ?? e.S3_ENDPOINT_URL ?? 'http://127.0.0.1:36333',
      region: e.S3_REGION,
      bucket: e.S3_BUCKET ?? e.S3_BUCKET_EVIDENCE ?? 'm360-evidence',
      bronzeBucket: e.S3_BRONZE_BUCKET ?? e.S3_BUCKET_BRONZE ?? 'm360-bronze',
      accessKeyId: e.S3_ACCESS_KEY_ID,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY,
    },
    mfa: {
      baseUrl: (
        e.MFA_API_BASE_URL ??
        e.MUNICIPAL_FINANCE_API_BASE ??
        'https://municipaldata.treasury.gov.za/api'
      ).replace(/\/+$/, ''),
      maxConcurrency: e.MFA_MAX_CONCURRENCY,
      userAgent: e.MFA_USER_AGENT,
    },
  };
}
