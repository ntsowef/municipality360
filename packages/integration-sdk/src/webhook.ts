import { createHmac, timingSafeEqual } from 'node:crypto';

import { ConnectorError } from './errors.js';

export const WEBHOOK_SIGNATURE_HEADER = 'x-m360-signature';
export const WEBHOOK_TIMESTAMP_HEADER = 'x-m360-timestamp';
export const WEBHOOK_DELIVERY_ID_HEADER = 'x-m360-delivery-id';

/**
 * Computes canonical HMAC-SHA256 webhook signature binding the Unix timestamp and raw request bytes.
 * Format: `sha256=<64-hex-chars>` over `${timestampSeconds}.${rawBody}`.
 */
export function computeWebhookSignature(
  secret: string,
  timestampSeconds: number | string,
  rawBody: Buffer | Uint8Array | string,
): string {
  const bodyBuf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : Buffer.from(rawBody);
  const prefixBuf = Buffer.from(`${String(timestampSeconds)}.`, 'utf8');
  const digest = createHmac('sha256', secret).update(prefixBuf).update(bodyBuf).digest('hex');
  return `sha256=${digest}`;
}

export interface VerifyWebhookOptions {
  secret: string;
  rawBody: Buffer | Uint8Array | string;
  signatureHeader?: string | null;
  timestampHeader?: string | null;
  deliveryIdHeader?: string | null;
  toleranceSeconds?: number;
  nowMs?: number;
}

export interface VerifiedWebhookResult {
  deliveryId: string;
  timestampSeconds: number;
  signatureVerified: true;
}

/**
 * Verifies inbound webhook authenticity (HMAC-SHA256 constant-time comparison), timestamp freshness,
 * and delivery-ID presence to defend against spoofing and replay attacks.
 */
export function verifyWebhookRequest(options: VerifyWebhookOptions): VerifiedWebhookResult {
  const signatureHeader = options.signatureHeader?.trim();
  const timestampHeader = options.timestampHeader?.trim();
  const deliveryIdHeader = options.deliveryIdHeader?.trim();

  if (!signatureHeader || !timestampHeader || !deliveryIdHeader) {
    throw new ConnectorError(
      'WEBHOOK_SIGNATURE_INVALID',
      'Missing required webhook authentication headers (x-m360-signature, x-m360-timestamp, x-m360-delivery-id).',
      { retryable: false, httpStatus: 401 },
    );
  }

  if (deliveryIdHeader.length < 4 || deliveryIdHeader.length > 160) {
    throw new ConnectorError(
      'WEBHOOK_SIGNATURE_INVALID',
      'Header x-m360-delivery-id must be between 4 and 160 characters.',
      { retryable: false, httpStatus: 400 },
    );
  }

  const timestampSeconds = Number(timestampHeader);
  if (!Number.isFinite(timestampSeconds) || !Number.isInteger(timestampSeconds) || timestampSeconds <= 0) {
    throw new ConnectorError(
      'WEBHOOK_TIMESTAMP_EXPIRED',
      'Invalid x-m360-timestamp header; expected Unix epoch seconds.',
      { retryable: false, httpStatus: 401 },
    );
  }

  const tolerance = Math.max(10, options.toleranceSeconds ?? 300);
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - timestampSeconds) > tolerance) {
    throw new ConnectorError(
      'WEBHOOK_TIMESTAMP_EXPIRED',
      `Webhook timestamp outside allowed tolerance window (±${tolerance}s).`,
      { retryable: false, httpStatus: 401 },
    );
  }

  const expected = computeWebhookSignature(options.secret, timestampSeconds, options.rawBody);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signatureHeader, 'utf8');

  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    throw new ConnectorError(
      'WEBHOOK_SIGNATURE_INVALID',
      'Webhook HMAC-SHA256 signature verification failed.',
      { retryable: false, httpStatus: 401 },
    );
  }

  return {
    deliveryId: deliveryIdHeader,
    timestampSeconds,
    signatureVerified: true,
  };
}
