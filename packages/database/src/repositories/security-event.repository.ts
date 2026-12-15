import type { Prisma as TenantPrisma, SecurityEvent } from '../generated/tenant-prisma/client.js';
import type {
  SecurityEventCategory,
  SecurityEventOutcome,
  SecurityEventSeverity,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface RecordSecurityEventInput {
  severity: SecurityEventSeverity;
  category: SecurityEventCategory;
  eventType: string;
  actor: string;
  outcome: SecurityEventOutcome;
  resource?: string | null;
  correlationId: string;
  /** Structured metadata; must never include credentials or raw PII (AGENTS.md C8). */
  details?: Record<string, unknown> | null;
}

export interface ListSecurityEventsOptions {
  category?: SecurityEventCategory | null;
  severity?: SecurityEventSeverity | null;
  outcome?: SecurityEventOutcome | null;
  first: number;
  afterAt?: Date | null;
}

/**
 * Append-only repository for `tenant.security_event` (forced RLS, UPDATE/DELETE blocked in DB).
 */
export class SecurityEventRepository {
  async record(tx: TenantTx, input: RecordSecurityEventInput): Promise<SecurityEvent> {
    return tx.db.securityEvent.create({
      data: {
        municipalityId: tx.tenantId,
        severity: input.severity,
        category: input.category,
        eventType: input.eventType,
        actor: input.actor,
        outcome: input.outcome,
        resource: input.resource ?? null,
        correlationId: input.correlationId,
        details: (input.details ?? undefined) as TenantPrisma.InputJsonValue | undefined,
      },
    });
  }

  async list(
    tx: TenantTx,
    options: ListSecurityEventsOptions,
  ): Promise<{ items: SecurityEvent[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.SecurityEventWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.category) andClauses.push({ category: options.category });
    if (options.severity) andClauses.push({ severity: options.severity });
    if (options.outcome) andClauses.push({ outcome: options.outcome });
    if (options.afterAt) andClauses.push({ at: { lt: options.afterAt } });

    const rows = await tx.db.securityEvent.findMany({
      where: { AND: andClauses },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }
}
