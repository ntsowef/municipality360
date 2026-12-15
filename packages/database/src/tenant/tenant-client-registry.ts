import { createTenantClient, type TenantClient } from './tenant-context.js';

export interface TenantPlacementTarget {
  databaseName: string;
  connectionSecretRef: string;
}

/** Resolves a `connection_secret_ref` (from `control.tenant_placement`) to a PostgreSQL connection string. */
export type SecretResolver = (secretRef: string) => Promise<string> | string;

/** Local/container secret resolver backed by process environment variables. Fails closed if unset. */
export function envSecretResolver(env: NodeJS.ProcessEnv = process.env): SecretResolver {
  return (secretRef: string): string => {
    if (!/^[A-Z0-9_]+$/.test(secretRef)) {
      throw new Error(`Invalid environment secret reference: ${secretRef}`);
    }
    const value = env[secretRef];
    if (!value || !/^postgres(ql)?:\/\//.test(value)) {
      throw new Error(`Missing or invalid database connection string for secret reference: ${secretRef}`);
    }
    return value;
  };
}

export interface TenantClientRegistryOptions {
  poolMax?: number;
  applicationName?: string;
}

/**
 * Maintains ONE bounded `TenantClient` pool per physical tenant database (never per tenant), keyed by
 * `connectionSecretRef` (docs/MULTI_TENANCY.md §3).
 */
export class TenantClientRegistry {
  private readonly clients = new Map<string, TenantClient>();
  private readonly pending = new Map<string, Promise<TenantClient>>();

  constructor(
    private readonly resolveSecret: SecretResolver,
    private readonly options: TenantClientRegistryOptions = {},
  ) {}

  async getClient(target: TenantPlacementTarget): Promise<TenantClient> {
    const key = `${target.databaseName}::${target.connectionSecretRef}`;
    const existing = this.clients.get(key);
    if (existing) return existing;

    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;

    const creating = Promise.resolve(this.resolveSecret(target.connectionSecretRef))
      .then((connectionString) => {
        const client = createTenantClient({
          connectionString,
          poolMax: this.options.poolMax ?? 10,
          applicationName: this.options.applicationName ?? `m360-${target.databaseName}`,
        });
        this.clients.set(key, client);
        return client;
      })
      .finally(() => {
        this.pending.delete(key);
      });

    this.pending.set(key, creating);
    return creating;
  }

  async disconnectAll(): Promise<void> {
    const entries = [...this.clients.values()];
    this.clients.clear();
    await Promise.all(entries.map((c) => c.$disconnect()));
  }
}
