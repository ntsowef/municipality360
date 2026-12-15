import type { Document, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import type { DocumentCategory } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { OptimisticConcurrencyError } from './config.repository.js';

export interface CreateDocumentData {
  category: DocumentCategory;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  storageKey: string;
  entityType?: string | null;
  entityId?: string | null;
  uploadedBy: string;
  isSynthetic?: boolean;
}

export interface ListDocumentsOptions {
  category?: DocumentCategory | null;
  entityType?: string | null;
  entityId?: string | null;
  includeDeleted?: boolean;
  first: number;
  afterCreatedAt?: Date | null;
}

/**
 * Tenant-scoped repository for document & attachment metadata (`tenant.document`, forced RLS).
 * Controlled deletion uses `deleted_at` / `deleted_by` so audit references remain intact.
 */
export class DocumentRepository {
  async create(tx: TenantTx, data: CreateDocumentData): Promise<Document> {
    return tx.db.document.create({
      data: {
        municipalityId: tx.tenantId,
        category: data.category,
        filename: data.filename,
        contentType: data.contentType,
        byteSize: data.byteSize,
        sha256: data.sha256,
        storageKey: data.storageKey,
        entityType: data.entityType ?? null,
        entityId: data.entityId ?? null,
        uploadedBy: data.uploadedBy,
        isSynthetic: data.isSynthetic ?? false,
      },
    });
  }

  async findById(tx: TenantTx, id: string, includeDeleted = false): Promise<Document | null> {
    return tx.db.document.findFirst({
      where: {
        id,
        municipalityId: tx.tenantId,
        ...(includeDeleted ? {} : { deletedAt: null }),
      },
    });
  }

  async list(
    tx: TenantTx,
    options: ListDocumentsOptions,
  ): Promise<{ items: Document[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.DocumentWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (!options.includeDeleted) andClauses.push({ deletedAt: null });
    if (options.category) andClauses.push({ category: options.category });
    if (options.entityType) andClauses.push({ entityType: options.entityType });
    if (options.entityId) andClauses.push({ entityId: options.entityId });
    if (options.afterCreatedAt) andClauses.push({ createdAt: { lt: options.afterCreatedAt } });

    const rows = await tx.db.document.findMany({
      where: { AND: andClauses },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async softDelete(tx: TenantTx, id: string, expectedVersion: number, deletedBy: string): Promise<Document> {
    const res = await tx.db.document.updateMany({
      where: { id, municipalityId: tx.tenantId, version: expectedVersion, deletedAt: null },
      data: { deletedAt: new Date(), deletedBy, version: { increment: 1 } },
    });
    if (res.count === 0) {
      throw new OptimisticConcurrencyError(
        `Document ${id} was not found, already deleted, or version ${expectedVersion} is stale.`,
      );
    }
    const updated = await this.findById(tx, id, true);
    if (!updated) {
      throw new OptimisticConcurrencyError(`Document ${id} disappeared after deletion.`);
    }
    return updated;
  }
}
