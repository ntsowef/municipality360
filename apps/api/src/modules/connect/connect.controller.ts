import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '@m360/integration-sdk';
import type { AppAbility } from '@m360/permissions';
import type { Response } from 'express';

import type { RawBodyRequest } from '../../bootstrap.js';
import { M360ErrorCode } from '../../common/graphql/error-codes.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, Public, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { ConnectControlTowerService } from './connect-control-tower.service.js';
import { ConnectIngestionService } from './connect-ingestion.service.js';
import { IngestFileBody, type FileIngestionResult, type WebhookReceiptResult } from './connect.types.js';

function mapGraphqlErrorToHttp(err: unknown): never {
  if (err && typeof err === 'object' && 'extensions' in err) {
    const ext = (err as { message?: string; extensions?: { code?: string } }).extensions;
    const msg = (err as { message?: string }).message ?? 'Request failed.';
    if (ext?.code === M360ErrorCode.NotFound) throw new NotFoundException(msg);
    if (ext?.code === M360ErrorCode.BadUserInput) throw new BadRequestException(msg);
    if (ext?.code === M360ErrorCode.Conflict) throw new ConflictException(msg);
    if (ext?.code === M360ErrorCode.Forbidden) throw new HttpException(msg, HttpStatus.FORBIDDEN);
  }
  throw err;
}

/**
 * REST endpoints for M360 Connect under `/api/v1/connect`:
 * - `POST /api/v1/connect/hooks/:tenantSlug/:connectorCode` — HMAC-SHA256 authenticated webhook receiver
 *   with timestamp tolerance and delivery-ID replay protection.
 * - `POST /api/v1/connect/ingest/file` — OIDC + Entitlement + CASL protected CSV/JSON/NDJSON ingestion.
 * - `GET /api/v1/connect/reports/:id/download` — Authenticated Connect operational report download (CSV/XLSX).
 * - `GET /api/v1/connect/events/stream` — Authenticated tenant-scoped real-time operational SSE stream.
 */
@Controller('api/v1/connect')
export class ConnectController {
  constructor(
    private readonly ingestion: ConnectIngestionService,
    private readonly controlTower: ConnectControlTowerService,
  ) {}

  @Public()
  @Post('hooks/:tenantSlug/:connectorCode')
  @HttpCode(HttpStatus.ACCEPTED)
  async receiveWebhook(
    @Param('tenantSlug') tenantSlug: string,
    @Param('connectorCode') connectorCode: string,
    @Req() req: RawBodyRequest,
    @Headers(WEBHOOK_SIGNATURE_HEADER) signature: string | undefined,
    @Headers(WEBHOOK_TIMESTAMP_HEADER) timestamp: string | undefined,
    @Headers(WEBHOOK_DELIVERY_ID_HEADER) deliveryId: string | undefined,
    @Headers('x-m360-event-type') eventType: string | undefined,
    @CorrelationId() correlationId: string,
  ): Promise<WebhookReceiptResult> {
    const rawBody =
      req.rawBody ??
      (typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf8')
        : Buffer.from(JSON.stringify(req.body ?? {}), 'utf8'));

    return this.ingestion.receiveWebhook(
      tenantSlug,
      connectorCode,
      rawBody,
      {
        signature: signature ?? null,
        timestamp: timestamp ?? null,
        deliveryId: deliveryId ?? null,
        eventType: eventType ?? null,
      },
      correlationId,
    );
  }

  @RequireTenant()
  @RequireModule('connect')
  @RequireFeature('connect.ingestion_pipelines')
  @CheckPolicies((ability) => ability.can('create', 'SyncExecution'))
  @Post('ingest/file')
  async ingestFile(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Body() body: IngestFileBody,
  ): Promise<FileIngestionResult> {
    try {
      return await this.ingestion.ingestOperationalFile(
        tenant,
        principal,
        ability,
        body,
        idempotencyKey,
        correlationId,
      );
    } catch (err) {
      mapGraphqlErrorToHttp(err);
    }
  }

  /**
   * Authenticated M360 Connect operational report download (`GET /api/v1/connect/reports/:id/download`).
   * Gated strictly by `connect` module entitlement (never requires `research`), verifying tenant ownership
   * and SHA-256 object integrity before streaming bytes.
   */
  @RequireTenant()
  @RequireModule('connect')
  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Get('reports/:id/download')
  async downloadReport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const file = await this.controlTower.downloadConnectReport(tenant, ability, id);
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-M360-Sha256', file.sha256);
      res.status(200).send(file.bytes);
    } catch (err) {
      mapGraphqlErrorToHttp(err);
    }
  }

  /**
   * Authenticated tenant-scoped real-time Server-Sent Events stream (`GET /api/v1/connect/events/stream`)
   * for integration status changes, import progress, new exceptions, exception status changes,
   * and critical operational alerts (Phase 3 §23). Zero PII; strictly tenant-scoped via `TenantTx`.
   * Pass `?once=true` to receive the initial snapshot frame and close cleanly.
   */
  @RequireTenant()
  @RequireModule('connect')
  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Get('events/stream')
  async streamOperationalEvents(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Query('once') once: string | undefined,
    @Query('afterSeq') afterSeqRaw: string | undefined,
    @Req() req: RawBodyRequest,
    @Res() res: Response,
  ): Promise<void> {
    try {
      let lastSeq: bigint | null = null;
      if (afterSeqRaw && /^\d+$/.test(afterSeqRaw)) {
        lastSeq = BigInt(afterSeqRaw);
      }

      const initialEvents = await this.controlTower.listLiveStreamEvents(tenant, ability, lastSeq, 25);

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.status(200);

      res.write(
        `event: connected\ndata: ${JSON.stringify({
          tenantSlug: tenant.slug,
          stream: 'm360.connect.events',
          connectedAt: new Date().toISOString(),
        })}\n\n`,
      );

      for (const ev of initialEvents) {
        res.write(`id: ${ev.seq}\nevent: connect_event\ndata: ${JSON.stringify(ev)}\n\n`);
        lastSeq = BigInt(ev.seq);
      }

      if (once === 'true' || once === '1') {
        res.end();
        return;
      }

      const timer = setInterval(() => {
        void this.controlTower
          .listLiveStreamEvents(tenant, ability, lastSeq, 20)
          .then((batch) => {
            if (res.writableEnded) return;
            if (batch.length === 0) {
              res.write(`: heartbeat ${new Date().toISOString()}\n\n`);
              return;
            }
            for (const ev of batch) {
              res.write(`id: ${ev.seq}\nevent: connect_event\ndata: ${JSON.stringify(ev)}\n\n`);
              lastSeq = BigInt(ev.seq);
            }
          })
          .catch(() => {
            if (!res.writableEnded) {
              res.write(`: poll-retry\n\n`);
            }
          });
      }, 5000);

      req.on('close', () => {
        clearInterval(timer);
        if (!res.writableEnded) {
          res.end();
        }
      });
    } catch (err) {
      mapGraphqlErrorToHttp(err);
    }
  }
}
