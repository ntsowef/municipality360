import { Controller, Get, Header, HttpCode, HttpStatus } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { renderPrometheusMetrics } from '@m360/telemetry';

import { Public } from '../identity/decorators.js';

/**
 * Prometheus exposition endpoint (`GET /metrics`, OBS-1, E1-5).
 * Unauthenticated on the internal application network; exposes operational counters/histograms only
 * (never tenant data, PII, or credentials).
 */
@Public()
@SkipThrottle()
@Controller('metrics')
export class MetricsController {
  @Get()
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(): Promise<string> {
    return renderPrometheusMetrics();
  }
}
