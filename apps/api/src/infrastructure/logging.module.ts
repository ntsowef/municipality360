import { randomUUID } from 'node:crypto';

import { Module } from '@nestjs/common';
import { createLoggerOptions } from '@m360/logger';
import { getActiveTraceLogContext } from '@m360/telemetry';
import { LoggerModule } from 'nestjs-pino';

import { API_CONFIG, type ApiConfig } from '../config/api-config.js';

export const CORRELATION_HEADER = 'x-correlation-id';
const SAFE_ID = /^[A-Za-z0-9._-]{8,100}$/;

/** Reuses a well-formed incoming correlation id, otherwise generates one. Never trusts arbitrary header content. */
export function resolveCorrelationId(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value && SAFE_ID.test(value) ? value : randomUUID();
}

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => ({
        pinoHttp: {
          ...createLoggerOptions({
            service: 'm360-api',
            level: config.logLevel,
            environment: config.environment,
            mixin: () => getActiveTraceLogContext(),
          }),
          genReqId: (req, res) => {
            const id = resolveCorrelationId(req.headers[CORRELATION_HEADER]);
            res.setHeader(CORRELATION_HEADER, id);
            return id;
          },
          customProps: (req) => ({ correlationId: req.id }),
          // Health probes and Prometheus scrapes are frequent and carry no business audit context.
          autoLogging: {
            ignore: (req) =>
              (req.url?.startsWith('/health') ?? false) || (req.url?.startsWith('/metrics') ?? false),
          },
          serializers: {
            req: (req: { id: string; method: string; url: string }) => ({
              id: req.id,
              method: req.method,
              url: req.url,
            }),
          },
        },
      }),
    }),
  ],
})
export class LoggingModule {}
