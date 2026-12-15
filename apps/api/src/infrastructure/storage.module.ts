import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { PublicBronzeStorage, TenantObjectStorage } from '@m360/storage';

import { API_CONFIG, type ApiConfig } from '../config/api-config.js';

export const TENANT_OBJECT_STORAGE = Symbol('TENANT_OBJECT_STORAGE');
export const PUBLIC_BRONZE_STORAGE = Symbol('PUBLIC_BRONZE_STORAGE');

@Injectable()
class StorageShutdownHook implements OnModuleDestroy {
  constructor(
    @Inject(TENANT_OBJECT_STORAGE) private readonly storage: TenantObjectStorage,
    @Inject(PUBLIC_BRONZE_STORAGE) private readonly publicBronze: PublicBronzeStorage,
  ) {}

  onModuleDestroy(): void {
    this.storage.destroy();
    this.publicBronze.destroy();
  }
}

/**
 * Global per-tenant and public-bronze S3 object storage providers (`@m360/storage`, E2-7, Phase 2 §16).
 */
@Global()
@Module({
  providers: [
    {
      provide: TENANT_OBJECT_STORAGE,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig): TenantObjectStorage =>
        new TenantObjectStorage({
          bucket: config.storage.bucket,
          ...(config.storage.endpoint ? { endpoint: config.storage.endpoint } : {}),
          ...(config.storage.accessKeyId ? { accessKeyId: config.storage.accessKeyId } : {}),
          ...(config.storage.secretAccessKey ? { secretAccessKey: config.storage.secretAccessKey } : {}),
          forcePathStyle: true,
        }),
    },
    {
      provide: PUBLIC_BRONZE_STORAGE,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig): PublicBronzeStorage =>
        new PublicBronzeStorage({
          bucket: config.storage.bronzeBucket,
          ...(config.storage.endpoint ? { endpoint: config.storage.endpoint } : {}),
          ...(config.storage.accessKeyId ? { accessKeyId: config.storage.accessKeyId } : {}),
          ...(config.storage.secretAccessKey ? { secretAccessKey: config.storage.secretAccessKey } : {}),
          forcePathStyle: true,
        }),
    },
    StorageShutdownHook,
  ],
  exports: [TENANT_OBJECT_STORAGE, PUBLIC_BRONZE_STORAGE],
})
export class StorageModule {}
