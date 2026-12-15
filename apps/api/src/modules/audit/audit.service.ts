import { Injectable } from '@nestjs/common';
import { AuditRepository, canonicalJson, type AuditEvent } from '@m360/database';
import type { AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type { AuditChainStatusType, AuditEventFilter, AuditEventType } from './audit.types.js';

function toGraphqlAuditEvent(row: AuditEvent): AuditEventType {
  return {
    id: row.id,
    seq: row.seq,
    at: row.at,
    actor: row.actor,
    action: row.action,
    objectType: row.objectType,
    objectId: row.objectId,
    diffJson: row.diff !== null ? canonicalJson(row.diff) : null,
    correlationId: row.correlationId,
    prevHash: row.prevHash,
    hash: row.hash,
  };
}

@Injectable()
export class AuditService {
  private readonly repo = new AuditRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    first: number,
    after?: string | null,
    filter?: AuditEventFilter,
  ): Promise<Connection<AuditEventType>> {
    if (!ability.can('read', 'AuditEvent')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read audit events.');
    }

    let afterSeq: bigint | null = null;
    if (after) {
      const decoded = decodeCursor(after);
      if (!decoded || !/^\d+$/.test(decoded)) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterSeq = BigInt(decoded);
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.list(tx, {
        first,
        afterSeq,
        ...(filter?.action ? { action: filter.action } : {}),
        ...(filter?.objectType ? { objectType: filter.objectType } : {}),
        ...(filter?.actor ? { actor: filter.actor } : {}),
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.seq.toString()),
      node: toGraphqlAuditEvent(row),
    }));
    return {
      edges,
      pageInfo: {
        hasNextPage,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async verifyChain(tenant: ResolvedTenantContext, ability: AppAbility): Promise<AuditChainStatusType> {
    if (!ability.can('read', 'AuditEvent')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to verify the audit chain.');
    }
    return this.tenancy.runInTenant(tenant, (tx) => this.repo.verifyChain(tx));
  }
}
