import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { QueueName } from '@m360/shared-types';

import { API_CONFIG, type ApiConfig } from '../config/api-config.js';
import { ValkeyThrottlerStorage } from './valkey-throttler.storage.js';

/**
 * BullMQ producers and shared Valkey throttler storage. The API only enqueues; processing happens in apps/worker.
 * Producers do not buffer commands while Valkey is down (enableOfflineQueue: false), so callers fail fast
 * and readiness reports the outage, instead of requests hanging.
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => ({
        prefix: 'm360',
        connection: {
          host: config.valkey.host,
          port: config.valkey.port,
          password: config.valkey.password,
          enableOfflineQueue: false,
          connectionName: 'm360-api',
        },
      }),
    }),
    BullModule.registerQueue(
      { name: QueueName.Platform },
      { name: QueueName.DomainEvents },
      { name: QueueName.Notifications },
      { name: QueueName.Ingest },
      { name: QueueName.ConnectExecution },
      { name: QueueName.ConnectSilverTransform },
      { name: QueueName.ConnectReconciliation },
      { name: QueueName.ConnectRulesEvaluation },
      { name: QueueName.ConnectSlaMonitoring },
      { name: QueueName.RevenueReconciliation },
      { name: QueueName.ServiceAssurance },
      { name: QueueName.GovernanceCalculation },
      { name: QueueName.Analytics },
      { name: QueueName.Reports },
    ),
  ],
  providers: [ValkeyThrottlerStorage],
  exports: [BullModule, ValkeyThrottlerStorage],
})
export class QueueModule {}
