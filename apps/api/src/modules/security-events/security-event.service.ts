import { Injectable } from '@nestjs/common';
import {
  SecurityEventRepository,
  type RecordSecurityEventInput,
  type SecurityEventCategory,
  type SecurityEventOutcome,
  type SecurityEventSeverity,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type { SecurityEventType } from './security-event.types.js';

const FORBIDDEN_DETAIL_KEYS = new Set([
  'password',
  'secret',
  'token',
  'authorization',
  'cookie',
  'email',
  'idnumber',
  'phone',
]);

function scrubDetails(details?: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!details) return null;
  const safe: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(details)) {
    if (FORBIDDEN_DETAIL_KEYS.has(key.toLowerCase())) continue;
    safe[key] = val;
  }
  return safe;
}

/**
 * Dedicated append-only tenant security event logging service.
 * Scrubs credential/PII fields and never throws on best-effort denial logging.
 */
@Injectable()
export class SecurityEventService {
  private readonly repo = new SecurityEventRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async recordBestEffort(tenant: ResolvedTenantContext, input: RecordSecurityEventInput): Promise<void> {
    try {
      await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.record(tx, {
          ...input,
          details: scrubDetails(input.details),
        }),
      );
    } catch {
      // Never mask the underlying auth/RBAC error if security-event persistence encounters a transient DB issue.
    }
  }

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    options: {
      category?: SecurityEventCategory | null;
      severity?: SecurityEventSeverity | null;
      outcome?: SecurityEventOutcome | null;
      first: number;
      after?: string | null;
    },
  ): Promise<Connection<SecurityEventType>> {
    if (!ability.can('read', 'SecurityEvent')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read security events.');
    }

    let afterAt: Date | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.list(tx, {
        category: options.category ?? null,
        severity: options.severity ?? null,
        outcome: options.outcome ?? null,
        first: options.first,
        afterAt,
      }),
    );

    const edges = items.map((ev) => ({
      cursor: encodeCursor(ev.at.toISOString()),
      node: {
        id: ev.id,
        at: ev.at,
        severity: ev.severity,
        category: ev.category,
        eventType: ev.eventType,
        actor: ev.actor,
        outcome: ev.outcome,
        resource: ev.resource,
        correlationId: ev.correlationId,
        details: ev.details ?? null,
      },
    }));

    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }
}
