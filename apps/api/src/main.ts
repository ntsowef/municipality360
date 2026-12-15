import 'reflect-metadata';

import { initTelemetry, shutdownTelemetry } from '@m360/telemetry';

// Initialise OpenTelemetry before NestJS modules load so HTTP/pg/GraphQL instrumentations hook cleanly.
if (process.env.OTEL_ENABLED?.toLowerCase() !== 'false') {
  initTelemetry({
    serviceName: 'm360-api',
    serviceVersion: process.env.M360_BUILD_VERSION ?? '0.3.0',
    environment: process.env.M360_ENVIRONMENT ?? 'local',
    ...(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
      ? { otlpTracesEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT.trim() }
      : {}),
    enableAutoInstrumentation: process.env.NODE_ENV !== 'test',
  });
}

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module.js';
import { configureHttp } from './bootstrap.js';
import { API_CONFIG, type ApiConfig } from './config/api-config.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  configureHttp(app);
  app.enableShutdownHooks();
  const config = app.get<ApiConfig>(API_CONFIG);
  await app.listen(config.port, '0.0.0.0');

  const cleanup = () => {
    void shutdownTelemetry();
  };
  process.once('SIGTERM', cleanup);
  process.once('SIGINT', cleanup);
}

void bootstrap();
