import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { createLoggerOptions } from '@m360/logger';
import { QueueName } from '@m360/shared-types';
import { PublicBronzeStorage, TenantObjectStorage } from '@m360/storage';
import { getActiveTraceLogContext } from '@m360/telemetry';
import { LoggerModule } from 'nestjs-pino';

import {
  EMAIL_NOTIFICATION_ADAPTER,
  NoopEmailAdapter,
  SmtpEmailAdapter,
  type EmailNotificationAdapter,
} from './adapters/email-notification.adapter.js';
import { OCDS_PROCUREMENT_CLIENT, OcdsProcurementClient } from './adapters/ocds-procurement.client.js';
import { MunicipalFinanceApiClient, PUBLIC_MFA_CLIENT } from './adapters/public-mfa.client.js';
import { loadWorkerConfig, WORKER_CONFIG, type WorkerConfig } from './config/worker-config.js';
import { ConnectExecutionProcessor } from './processors/connect-execution.processor.js';
import { ConnectReconciliationProcessor } from './processors/connect-reconciliation.processor.js';
import { ConnectRulesEvaluationProcessor } from './processors/connect-rules-evaluation.processor.js';
import { ConnectSilverTransformProcessor } from './processors/connect-silver-transform.processor.js';
import { ConnectSlaMonitoringProcessor } from './processors/connect-sla-monitoring.processor.js';
import { DomainEventsProcessor } from './processors/domain-events.processor.js';
import { GovernanceCalculationProcessor } from './processors/governance-calculation.processor.js';
import { MfaIngestProcessor } from './processors/mfa-ingest.processor.js';
import { MfaTransformProcessor } from './processors/mfa-transform.processor.js';
import { NotificationProcessor } from './processors/notification.processor.js';
import { PlatformProcessor } from './processors/platform.processor.js';
import { ReportsExportProcessor } from './processors/reports-export.processor.js';
import { ResearchAnalyticsProcessor } from './processors/research-analytics.processor.js';
import { RevenueReconciliationProcessor } from './processors/revenue-reconciliation.processor.js';
import { ServiceAssuranceProcessor } from './processors/service-assurance.processor.js';
import { ConnectReconciliationService } from './services/connect-reconciliation.service.js';
import { ConnectReportService } from './services/connect-report.service.js';
import { ConnectRulesEvaluationService } from './services/connect-rules-evaluation.service.js';
import { ConnectSilverTransformService } from './services/connect-silver-transform.service.js';
import { ConnectSlaMonitoringService } from './services/connect-sla-monitoring.service.js';
import { ConnectSyncService } from './services/connect-sync.service.js';
import { DataSourceSchedulerService } from './services/data-source-scheduler.service.js';
import { DataSourceSyncService } from './services/data-source-sync.service.js';
import { GovernanceCalculationWorkerService } from './services/governance-calculation.service.js';
import { MfaPipelineService, PUBLIC_BRONZE_STORAGE } from './services/mfa-pipeline.service.js';
import { MfaValidationService } from './services/mfa-validation.service.js';
import { OutboxRelayService } from './services/outbox-relay.service.js';
import { ProcurementSyncService } from './services/procurement-sync.service.js';
import { ResearchDocumentExtractorService } from './services/research-document-extractor.service.js';
import { ResearchExportService, WORKER_TENANT_STORAGE } from './services/research-export.service.js';
import { ResearchIndicatorService } from './services/research-indicator.service.js';
import { RevenueReconciliationWorkerService } from './services/revenue-reconciliation.service.js';
import { RevenueReportService } from './services/revenue-report.service.js';
import { ServiceAssuranceWorkerService } from './services/service-assurance.service.js';
import { ServiceReportService } from './services/service-report.service.js';
import { WorkerDatabaseService } from './services/worker-database.service.js';
import { WorkerMetricsService } from './services/worker-metrics.service.js';

const configProvider = { provide: WORKER_CONFIG, useFactory: () => loadWorkerConfig(process.env) };

@Module({
  imports: [
    LoggerModule.forRootAsync({
      providers: [configProvider],
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig) => ({
        pinoHttp: createLoggerOptions({
          service: 'm360-worker',
          level: config.logLevel,
          environment: config.environment,
          mixin: () => getActiveTraceLogContext(),
        }),
      }),
    }),
    BullModule.forRootAsync({
      extraProviders: [configProvider],
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig) => ({
        prefix: 'm360',
        connection: {
          host: config.valkey.host,
          port: config.valkey.port,
          password: config.valkey.password,
          // Workers must keep retrying the connection rather than crash on a transient Valkey restart.
          maxRetriesPerRequest: null,
          connectionName: 'm360-worker',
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
      { name: QueueName.Transform },
      { name: QueueName.Analytics },
      { name: QueueName.Reports },
    ),
  ],
  providers: [
    configProvider,
    {
      provide: EMAIL_NOTIFICATION_ADAPTER,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): EmailNotificationAdapter =>
        config.smtp.enabled
          ? new SmtpEmailAdapter(config.smtp.host, config.smtp.port, config.smtp.from)
          : new NoopEmailAdapter(),
    },
    {
      provide: PUBLIC_MFA_CLIENT,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): MunicipalFinanceApiClient =>
        new MunicipalFinanceApiClient({
          baseUrl: config.mfa.baseUrl,
          maxConcurrency: config.mfa.maxConcurrency,
          userAgent: config.mfa.userAgent,
        }),
    },
    {
      provide: OCDS_PROCUREMENT_CLIENT,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): OcdsProcurementClient =>
        new OcdsProcurementClient({
          userAgent: config.mfa.userAgent,
        }),
    },
    {
      provide: PUBLIC_BRONZE_STORAGE,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): PublicBronzeStorage =>
        new PublicBronzeStorage({
          bucket: config.s3.bronzeBucket,
          endpoint: config.s3.endpoint,
          region: config.s3.region,
          accessKeyId: config.s3.accessKeyId,
          secretAccessKey: config.s3.secretAccessKey,
        }),
    },
    {
      provide: WORKER_TENANT_STORAGE,
      inject: [WORKER_CONFIG],
      useFactory: (config: WorkerConfig): TenantObjectStorage =>
        new TenantObjectStorage({
          bucket: config.s3.bucket,
          endpoint: config.s3.endpoint,
          region: config.s3.region,
          accessKeyId: config.s3.accessKeyId,
          secretAccessKey: config.s3.secretAccessKey,
        }),
    },
    WorkerDatabaseService,
    WorkerMetricsService,
    OutboxRelayService,
    ConnectSyncService,
    ConnectSilverTransformService,
    ConnectReconciliationService,
    ConnectRulesEvaluationService,
    ConnectSlaMonitoringService,
    ConnectReportService,
    MfaValidationService,
    MfaPipelineService,
    DataSourceSyncService,
    DataSourceSchedulerService,
    ProcurementSyncService,
    ResearchDocumentExtractorService,
    ResearchIndicatorService,
    ResearchExportService,
    RevenueReconciliationWorkerService,
    RevenueReportService,
    ServiceAssuranceWorkerService,
    ServiceReportService,
    GovernanceCalculationWorkerService,
    PlatformProcessor,
    DomainEventsProcessor,
    ConnectExecutionProcessor,
    ConnectSilverTransformProcessor,
    ConnectReconciliationProcessor,
    ConnectRulesEvaluationProcessor,
    ConnectSlaMonitoringProcessor,
    NotificationProcessor,
    MfaIngestProcessor,
    MfaTransformProcessor,
    ResearchAnalyticsProcessor,
    ReportsExportProcessor,
    RevenueReconciliationProcessor,
    ServiceAssuranceProcessor,
    GovernanceCalculationProcessor,
  ],
})
export class WorkerModule {}
