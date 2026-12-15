import { InjectQueue } from '@nestjs/bullmq';
import { Controller, Get, HttpCode, HttpStatus, Inject, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { PlatformClient } from '@m360/database';
import { QueueName } from '@m360/shared-types';
import type { Queue } from 'bullmq';
import type { Response } from 'express';

import { PLATFORM_DB } from '../../infrastructure/database.module.js';
import { Public } from '../identity/decorators.js';

type CheckState = 'up' | 'down';

/**
 * Liveness and readiness probes (REST, docs/REST_API.md §3). Unauthenticated by design; they reveal no data,
 * versions or error details.
 */
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(PLATFORM_DB) private readonly db: PlatformClient,
    @InjectQueue(QueueName.Platform) private readonly platformQueue: Queue,
  ) {}

  /** The process is running. Never checks dependencies, so a database outage does not restart the API. */
  @Get('live')
  @HttpCode(HttpStatus.OK)
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** The process can serve traffic: database and queue reachable within a short timeout. */
  @Get('ready')
  async ready(
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ status: 'ok' | 'unavailable'; checks: Record<string, CheckState> }> {
    const [database, queue] = await Promise.all([
      this.check(async () => {
        await this.db.$queryRaw`SELECT 1`;
      }),
      this.check(async () => {
        // BullMQ 6: the raw client sits behind the backend. INFO is a real round trip to Valkey.
        const client = await this.platformQueue.getBackend().client;
        await client.info();
      }),
    ]);
    const ok = database === 'up' && queue === 'up';
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ok ? 'ok' : 'unavailable', checks: { database, queue } };
  }

  private async check(probe: () => Promise<void>, timeoutMs = 2_000): Promise<CheckState> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        probe(),
        new Promise(
          (_, reject) =>
            (timer = setTimeout(() => {
              reject(new Error('timeout'));
            }, timeoutMs)),
        ),
      ]);
      return 'up';
    } catch {
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
