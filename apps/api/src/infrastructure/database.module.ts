import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createPlatformClient, MunicipalitySpatialRepository, type PlatformClient } from '@m360/database';

import { API_CONFIG, type ApiConfig } from '../config/api-config.js';

export const PLATFORM_DB = Symbol('PLATFORM_DB');

@Injectable()
class PlatformDbLifecycle implements OnApplicationShutdown {
  constructor(@Inject(PLATFORM_DB) private readonly db: PlatformClient) {}
  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}

/**
 * Platform database access (control plane + public reference data). Tenant databases get their own
 * tenant-aware client in Sprint 1 (docs/MULTI_TENANCY.md); this client never reads tenant operational data.
 */
@Global()
@Module({
  providers: [
    {
      provide: PLATFORM_DB,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig): PlatformClient =>
        createPlatformClient({
          connectionString: config.database.url,
          poolMax: config.database.poolMax,
          applicationName: 'm360-api',
        }),
    },
    {
      provide: MunicipalitySpatialRepository,
      inject: [PLATFORM_DB],
      useFactory: (db: PlatformClient) => new MunicipalitySpatialRepository(db),
    },
    PlatformDbLifecycle,
  ],
  exports: [PLATFORM_DB, MunicipalitySpatialRepository],
})
export class DatabaseModule {}
