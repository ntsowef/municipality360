import { z } from 'zod';

/** Environment contract for the API process. Validated once at start-up; the process refuses to start if invalid. */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  M360_ENVIRONMENT: z.string().min(1).default('local'),
  M360_BUILD_VERSION: z.string().default('0.0.0-dev'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(36400),
  CORS_ORIGINS: z.string().default(''),
  PLATFORM_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  VALKEY_HOST: z.string().min(1),
  VALKEY_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  VALKEY_PASSWORD: z.string().min(1),
  GRAPHQL_MAX_DEPTH: z.coerce.number().int().min(2).max(20).default(8),
  GRAPHQL_MAX_COMPLEXITY: z.coerce.number().int().min(10).max(100_000).default(2_000),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  OIDC_ISSUER_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:36080/realms/m360'),
  OIDC_JWKS_URI: z
    .string()
    .default('')
    .refine((v) => v === '' || /^https?:\/\//.test(v), 'Must be empty or an http(s) URL'),
  OIDC_AUDIENCE: z.string().min(1).default('m360-api'),
  OIDC_MFA_AMR_VALUES: z.string().default('otp,totp,mfa,hwk,webauthn'),
  OIDC_MFA_ACR_VALUES: z.string().default('2,urn:m360:loa:mfa'),
  OTEL_ENABLED: z.string().default('true'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z
    .string()
    .default('')
    .refine((v) => v === '' || /^https?:\/\//.test(v), 'Must be empty or an http(s) URL'),
  S3_ENDPOINT_URL: z
    .string()
    .default('')
    .refine((v) => v === '' || /^https?:\/\//.test(v), 'Must be empty or an http(s) URL'),
  S3_BUCKET_EVIDENCE: z.string().min(1).default('m360-evidence'),
  S3_BUCKET_BRONZE: z.string().min(1).default('m360-bronze'),
  S3_ACCESS_KEY_ID: z.string().default(''),
  S3_SECRET_ACCESS_KEY: z.string().default(''),
});

export interface ApiConfig {
  nodeEnv: 'development' | 'test' | 'production';
  environment: string;
  buildVersion: string;
  logLevel: string;
  port: number;
  corsOrigins: string[];
  database: { url: string; poolMax: number };
  valkey: { host: string; port: number; password: string };
  graphql: { maxDepth: number; maxComplexity: number; introspection: boolean };
  rateLimitPerMinute: number;
  oidc: {
    issuer: string;
    jwksUri?: string;
    audience: string;
    mfaAmrValues: string[];
    mfaAcrValues: string[];
  };
  telemetry: {
    enabled: boolean;
    otlpTracesEndpoint?: string;
  };
  storage: {
    bucket: string;
    bronzeBucket: string;
    endpoint?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
  };
}

export const API_CONFIG = Symbol('API_CONFIG');

export function loadApiConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // List the offending variable names only: values may be secrets.
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Invalid API configuration. Check these environment variables: ${names}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    environment: e.M360_ENVIRONMENT,
    buildVersion: e.M360_BUILD_VERSION,
    logLevel: e.LOG_LEVEL,
    port: e.API_PORT,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    database: { url: e.PLATFORM_DATABASE_URL, poolMax: e.DATABASE_POOL_MAX },
    valkey: { host: e.VALKEY_HOST, port: e.VALKEY_PORT, password: e.VALKEY_PASSWORD },
    // Introspection is off in production; clients use the committed schema (apps/api/schema.gql).
    graphql: {
      maxDepth: e.GRAPHQL_MAX_DEPTH,
      maxComplexity: e.GRAPHQL_MAX_COMPLEXITY,
      introspection: e.NODE_ENV !== 'production',
    },
    rateLimitPerMinute: e.RATE_LIMIT_PER_MINUTE,
    oidc: {
      issuer: e.OIDC_ISSUER_URL,
      ...(e.OIDC_JWKS_URI.trim() ? { jwksUri: e.OIDC_JWKS_URI.trim() } : {}),
      audience: e.OIDC_AUDIENCE,
      mfaAmrValues: e.OIDC_MFA_AMR_VALUES.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      mfaAcrValues: e.OIDC_MFA_ACR_VALUES.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    },
    telemetry: {
      enabled: e.OTEL_ENABLED.toLowerCase() !== 'false',
      ...(e.OTEL_EXPORTER_OTLP_ENDPOINT.trim()
        ? { otlpTracesEndpoint: e.OTEL_EXPORTER_OTLP_ENDPOINT.trim() }
        : {}),
    },
    storage: {
      bucket: e.S3_BUCKET_EVIDENCE,
      bronzeBucket: e.S3_BUCKET_BRONZE,
      ...(e.S3_ENDPOINT_URL.trim() ? { endpoint: e.S3_ENDPOINT_URL.trim() } : {}),
      ...(e.S3_ACCESS_KEY_ID.trim() ? { accessKeyId: e.S3_ACCESS_KEY_ID.trim() } : {}),
      ...(e.S3_SECRET_ACCESS_KEY.trim() ? { secretAccessKey: e.S3_SECRET_ACCESS_KEY.trim() } : {}),
    },
  };
}
