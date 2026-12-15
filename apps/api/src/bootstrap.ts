import type { IncomingMessage, ServerResponse } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';

import { API_CONFIG, type ApiConfig } from './config/api-config.js';

export type RawBodyRequest = Request & { rawBody?: Buffer };

/** HTTP hardening shared by main.ts and the integration tests, so tests exercise the real configuration. */
export function configureHttp(app: NestExpressApplication): INestApplication {
  const config = app.get<ApiConfig>(API_CONFIG);
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.disable('x-powered-by');
  const jsonParserOptions = {
    limit: '5mb',
    verify: (req: IncomingMessage, _res: ServerResponse, buf: Buffer) => {
      (req as RawBodyRequest).rawBody = Buffer.from(buf);
    },
  };
  app.useBodyParser('json', jsonParserOptions);
  if (config.corsOrigins.length > 0) {
    app.enableCors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: [
        'content-type',
        'authorization',
        'x-m360-tenant',
        'x-correlation-id',
        'idempotency-key',
      ],
      exposedHeaders: ['x-correlation-id'],
      maxAge: 600,
    });
  }
  app.enableShutdownHooks();
  return app;
}
