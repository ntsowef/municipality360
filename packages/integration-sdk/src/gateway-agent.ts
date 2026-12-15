import { createHmac } from 'node:crypto';

import { z } from 'zod';

import { computeSha256Hex } from './resilience.js';
import { validateSecretReference, type SecretResolver } from './secrets.js';
import type { SourceRecord } from './types.js';

export const GATEWAY_TRANSPORT_MODES = ['mtls', 'ipsec_vpn', 'wireguard_vpn'] as const;
export type GatewayTransportMode = (typeof GATEWAY_TRANSPORT_MODES)[number];

export const gatewayConfigSchema = z
  .object({
    gatewayId: z
      .string()
      .min(3)
      .max(80)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
    tenantSlug: z.string().min(2).max(60),
    outboundEndpointUrl: z.url().refine((u) => u.startsWith('https://'), {
      error: 'Gateway outboundEndpointUrl MUST use HTTPS (TLS 1.3 / mTLS).',
    }),
    transportMode: z.enum(GATEWAY_TRANSPORT_MODES).default('mtls'),
    allowedSourceHosts: z.array(z.string().min(1).max(255)).min(1).max(50),
    allowedDestinationHosts: z.array(z.string().min(1).max(255)).min(1).max(10),
    signingSecretRef: z.string().min(3).max(120),
    clientCertSecretRef: z.string().min(3).max(120).optional(),
    readOnlyMode: z.literal(true, {
      error: 'Integration Gateway MUST operate strictly in read-only mode (AGENTS.md C3, Phase 3 §9).',
    }),
    maxBufferBatches: z.number().int().min(1).max(10_000).default(500),
    maxBufferBytes: z
      .number()
      .int()
      .min(4096)
      .max(512 * 1024 * 1024)
      .default(64 * 1024 * 1024),
  })
  .superRefine((val, ctx) => {
    const destHost = new URL(val.outboundEndpointUrl).hostname.toLowerCase();
    const allowedDest = new Set(val.allowedDestinationHosts.map((h) => h.toLowerCase()));
    if (!allowedDest.has(destHost)) {
      ctx.addIssue({
        code: 'custom',
        path: ['outboundEndpointUrl'],
        message: `Destination host '${destHost}' is not in allowedDestinationHosts.`,
      });
    }
    const signingCheck = validateSecretReference(val.signingSecretRef);
    if (!signingCheck.valid) {
      ctx.addIssue({
        code: 'custom',
        path: ['signingSecretRef'],
        message: signingCheck.reason ?? 'Invalid signingSecretRef',
      });
    }
    if (val.clientCertSecretRef) {
      const certCheck = validateSecretReference(val.clientCertSecretRef);
      if (!certCheck.valid) {
        ctx.addIssue({
          code: 'custom',
          path: ['clientCertSecretRef'],
          message: certCheck.reason ?? 'Invalid clientCertSecretRef',
        });
      }
    }
  });

export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;

export interface GatewayEnvelope {
  deliveryId: string;
  gatewayId: string;
  tenantSlug: string;
  connectorCode: string;
  sourceHost: string;
  recordCount: number;
  payloadSha256: string;
  timestampIso: string;
  signatureHmacSha256: string;
  payloadJson: string;
  byteSize: number;
}

export interface GatewayTransmitResult {
  accepted: boolean;
  statusCode: number;
  message?: string;
}

export type GatewayTransmitterFn = (envelope: GatewayEnvelope) => Promise<GatewayTransmitResult>;

export interface GatewayHealthReport {
  gatewayId: string;
  tenantSlug: string;
  transportMode: GatewayTransportMode;
  readOnlyMode: true;
  status: 'healthy' | 'degraded_buffering' | 'recovering';
  bufferedBatches: number;
  bufferedBytes: number;
  totalForwardedBatches: number;
  totalReplayedBatches: number;
  lastSuccessfulForwardAt: string | null;
  lastErrorMessage: string | null;
}

/**
 * Optional Municipal360 Private-Network Integration Gateway Agent (Phase 3 §9):
 * - Outbound-only HTTPS/mTLS/VPN forwarding (never exposes municipal ERP/CRM to public internet)
 * - Enforces strict read-only mode, source/destination host allowlists, and secret-reference signing
 * - Buffers batches with SHA-256 checksums during WAN outages and replays deterministically on recovery
 */
export class IntegrationGatewayAgent {
  private readonly config: GatewayConfig;
  private readonly allowedSources: Set<string>;
  private readonly buffer: GatewayEnvelope[] = [];
  private bufferedBytes = 0;
  private totalForwardedBatches = 0;
  private totalReplayedBatches = 0;
  private lastSuccessfulForwardAt: string | null = null;
  private lastErrorMessage: string | null = null;

  constructor(
    rawConfig: GatewayConfig,
    private readonly secretResolver: SecretResolver,
    private readonly transmit: GatewayTransmitterFn,
  ) {
    this.config = gatewayConfigSchema.parse(rawConfig);
    this.allowedSources = new Set(this.config.allowedSourceHosts.map((h) => h.toLowerCase()));
  }

  /** Verifies a municipal source host is explicitly allowlisted before polling (anti-SSRF). */
  assertAllowedSourceHost(host: string): void {
    const clean = host.trim().toLowerCase();
    if (!this.allowedSources.has(clean)) {
      throw new Error(`Source host '${host}' is blocked by Integration Gateway allowlist (Phase 3 §9).`);
    }
  }

  /**
   * Signs and forwards a batch outbound to Municipal360. If the outbound link is temporarily down,
   * the signed batch is safely spooled in the bounded buffer for deterministic replay.
   */
  async forwardOrBufferBatch(params: {
    deliveryId: string;
    connectorCode: string;
    sourceHost: string;
    records: readonly SourceRecord[];
    now?: Date;
  }): Promise<{ delivered: boolean; buffered: boolean; envelope: GatewayEnvelope }> {
    this.assertAllowedSourceHost(params.sourceHost);

    const secret = await this.secretResolver.resolve(this.config.signingSecretRef);
    if (!secret) {
      throw new Error(
        `Gateway signing secret reference '${this.config.signingSecretRef}' could not be resolved.`,
      );
    }
    const timestampIso = (params.now ?? new Date()).toISOString();
    const payloadJson = JSON.stringify({
      gatewayId: this.config.gatewayId,
      connectorCode: params.connectorCode,
      records: params.records,
    });
    const byteSize = Buffer.byteLength(payloadJson, 'utf8');
    const payloadSha256 = computeSha256Hex(payloadJson);
    const signatureHmacSha256 = createHmac('sha256', secret)
      .update(`${timestampIso}.${payloadJson}`)
      .digest('hex');

    const envelope: GatewayEnvelope = {
      deliveryId: params.deliveryId,
      gatewayId: this.config.gatewayId,
      tenantSlug: this.config.tenantSlug,
      connectorCode: params.connectorCode,
      sourceHost: params.sourceHost.toLowerCase(),
      recordCount: params.records.length,
      payloadSha256,
      timestampIso,
      signatureHmacSha256,
      payloadJson,
      byteSize,
    };

    try {
      const res = await this.transmit(envelope);
      if (res.accepted) {
        this.totalForwardedBatches += 1;
        this.lastSuccessfulForwardAt = timestampIso;
        this.lastErrorMessage = null;
        return { delivered: true, buffered: false, envelope };
      }
      this.lastErrorMessage = res.message ?? `Outbound HTTP ${res.statusCode}`;
    } catch (err) {
      this.lastErrorMessage = err instanceof Error ? err.message : String(err);
    }

    this.enqueueBuffer(envelope);
    return { delivered: false, buffered: true, envelope };
  }

  private enqueueBuffer(envelope: GatewayEnvelope): void {
    // Idempotency: do not duplicate the same deliveryId in the spool
    if (this.buffer.some((b) => b.deliveryId === envelope.deliveryId)) {
      return;
    }
    if (
      this.buffer.length + 1 > this.config.maxBufferBatches ||
      this.bufferedBytes + envelope.byteSize > this.config.maxBufferBytes
    ) {
      throw new Error(
        `Integration Gateway buffer capacity exceeded (${this.buffer.length} batches / ${this.bufferedBytes} bytes).`,
      );
    }
    this.buffer.push(envelope);
    this.bufferedBytes += envelope.byteSize;
  }

  /**
   * Replays buffered batches in FIFO order once WAN connectivity recovers, verifying SHA-256
   * integrity before retransmission. Stops cleanly at the first transient failure.
   */
  async replayBufferedBatches(): Promise<{ replayed: number; remaining: number }> {
    let replayed = 0;
    while (this.buffer.length > 0) {
      const next = this.buffer[0];
      if (!next) break;

      const recomputed = computeSha256Hex(next.payloadJson);
      if (recomputed !== next.payloadSha256) {
        throw new Error(`Corrupted gateway buffer entry detected for delivery '${next.deliveryId}'.`);
      }

      try {
        const res = await this.transmit(next);
        if (!res.accepted) {
          this.lastErrorMessage = res.message ?? `Replay HTTP ${res.statusCode}`;
          break;
        }
        this.buffer.shift();
        this.bufferedBytes = Math.max(0, this.bufferedBytes - next.byteSize);
        this.totalForwardedBatches += 1;
        this.totalReplayedBatches += 1;
        this.lastSuccessfulForwardAt = new Date().toISOString();
        this.lastErrorMessage = null;
        replayed += 1;
      } catch (err) {
        this.lastErrorMessage = err instanceof Error ? err.message : String(err);
        break;
      }
    }
    return { replayed, remaining: this.buffer.length };
  }

  getHealth(): GatewayHealthReport {
    return {
      gatewayId: this.config.gatewayId,
      tenantSlug: this.config.tenantSlug,
      transportMode: this.config.transportMode,
      readOnlyMode: true,
      status:
        this.buffer.length === 0 ? 'healthy' : this.lastErrorMessage ? 'degraded_buffering' : 'recovering',
      bufferedBatches: this.buffer.length,
      bufferedBytes: this.bufferedBytes,
      totalForwardedBatches: this.totalForwardedBatches,
      totalReplayedBatches: this.totalReplayedBatches,
      lastSuccessfulForwardAt: this.lastSuccessfulForwardAt,
      lastErrorMessage: this.lastErrorMessage,
    };
  }
}
