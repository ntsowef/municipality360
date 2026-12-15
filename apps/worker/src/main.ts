import 'reflect-metadata';

import { initTelemetry, shutdownTelemetry } from '@m360/telemetry';

if (process.env.OTEL_ENABLED?.toLowerCase() !== 'false') {
  initTelemetry({
    serviceName: 'm360-worker',
    serviceVersion: process.env.M360_BUILD_VERSION ?? '0.3.0',
    environment: process.env.M360_ENVIRONMENT ?? 'local',
    ...(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
      ? { otlpTracesEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT.trim() }
      : {}),
    enableAutoInstrumentation: process.env.NODE_ENV !== 'test',
  });
}

import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

import { WorkerModule } from './worker.module.js';

/** Worker process: scales independently of the API (docs/ARCHITECTURE.md §4). */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks(); // SIGTERM: stop taking jobs, finish the current ones, close connections.

  const cleanup = () => {
    void shutdownTelemetry();
  };
  process.once('SIGTERM', cleanup);
  process.once('SIGINT', cleanup);
}

void bootstrap();
