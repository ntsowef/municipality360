import { createHash, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  DocumentRepository,
  OptimisticConcurrencyError,
  type Document,
  type DocumentCategory,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import type { TenantObjectStorage } from '@m360/storage';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TENANT_OBJECT_STORAGE } from '../../infrastructure/storage.module.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type { DeleteDocumentInput, DocumentRecordType, UploadDocumentBody } from './document.types.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB

const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

function sanitiseFilename(raw: string): string {
  const base = raw.trim().replace(/^.*[\\/]/, '');
  const safe = base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return safe || 'attachment.bin';
}

function toGraphqlDocument(row: Document): DocumentRecordType {
  return {
    id: row.id,
    category: row.category,
    filename: row.filename,
    contentType: row.contentType,
    byteSize: row.byteSize,
    sha256: row.sha256,
    entityType: row.entityType,
    entityId: row.entityId,
    uploadedBy: row.uploadedBy,
    isSynthetic: row.isSynthetic,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    version: row.version,
    downloadPath: `/api/v1/documents/${row.id}/download`,
  };
}

/**
 * Tenant-scoped document & attachment management service backed by `@m360/storage` (S3-compatible)
 * with forced RLS metadata, SHA-256 verification, controlled soft deletion, and authenticated streaming download.
 */
@Injectable()
export class DocumentService {
  private readonly repo = new DocumentRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(
    private readonly tenancy: TenantContextService,
    @Inject(TENANT_OBJECT_STORAGE) private readonly storage: TenantObjectStorage,
  ) {}

  async list(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    options: {
      category?: DocumentCategory | null;
      entityType?: string | null;
      entityId?: string | null;
      includeDeleted: boolean;
      first: number;
      after?: string | null;
    },
  ): Promise<Connection<DocumentRecordType>> {
    if (!ability.can('read', 'Document')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view documents.');
    }

    let afterCreatedAt: Date | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterCreatedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.list(tx, {
        category: options.category ?? null,
        entityType: options.entityType ?? null,
        entityId: options.entityId ?? null,
        includeDeleted: options.includeDeleted,
        first: options.first,
        afterCreatedAt,
      }),
    );

    const edges = items.map((d) => ({
      cursor: encodeCursor(d.createdAt.toISOString()),
      node: toGraphqlDocument(d),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async findById(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<DocumentRecordType | null> {
    if (!ability.can('read', 'Document')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view documents.');
    }
    const row = await this.tenancy.runInTenant(tenant, (tx) => this.repo.findById(tx, id));
    return row ? toGraphqlDocument(row) : null;
  }

  async upload(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    body: UploadDocumentBody,
    correlationId: string,
  ): Promise<DocumentRecordType> {
    if (!ability.can('create', 'Document')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to upload documents.');
    }
    const contentType = body.contentType.trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Unsupported document contentType "${contentType}". Allowed: ${[...ALLOWED_CONTENT_TYPES].join(', ')}.`,
      );
    }

    const bytes = Buffer.from(body.contentBase64, 'base64');
    if (bytes.byteLength === 0) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Uploaded document payload cannot be empty.');
    }
    if (bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        `Document exceeds maximum size of ${MAX_UPLOAD_BYTES} bytes.`,
      );
    }

    const safeName = sanitiseFilename(body.filename);
    const relativeKey = `${randomUUID()}-${safeName}`;

    await this.storage.ensureBucket();
    const receipt = await this.storage.putBytes(
      tenant.tenantId,
      'documents',
      relativeKey,
      bytes,
      contentType,
    );

    const created = await this.tenancy.runInTenant(tenant, async (tx) => {
      const row = await this.repo.create(tx, {
        category: body.category,
        filename: safeName,
        contentType,
        byteSize: receipt.bytes,
        sha256: receipt.sha256,
        storageKey: receipt.key,
        entityType: body.entityType?.trim() || null,
        entityId: body.entityId?.trim() || null,
        uploadedBy: principal.subject,
        isSynthetic: tenant.isDemo,
      });
      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'document.upload',
        objectType: 'Document',
        objectId: row.id,
        diff: {
          category: row.category,
          filename: row.filename,
          contentType: row.contentType,
          byteSize: row.byteSize,
          sha256: row.sha256,
        },
        correlationId,
      });
      return row;
    });

    return toGraphqlDocument(created);
  }

  async download(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    id: string,
  ): Promise<{ filename: string; contentType: string; sha256: string; bytes: Buffer }> {
    if (!ability.can('read', 'Document')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to download documents.');
    }

    const doc = await this.tenancy.runInTenant(tenant, (tx) => this.repo.findById(tx, id));
    if (!doc) {
      throw m360Error(M360ErrorCode.NotFound, 'Document not found.');
    }

    const bytes = await this.storage.getBytesByTenantKey(tenant.tenantId, doc.storageKey);
    if (!bytes) {
      throw m360Error(M360ErrorCode.NotFound, 'Document content is missing from object storage.');
    }

    const actualSha = createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== doc.sha256) {
      throw m360Error(M360ErrorCode.Internal, 'Document integrity checksum mismatch detected.');
    }

    return {
      filename: doc.filename,
      contentType: doc.contentType,
      sha256: doc.sha256,
      bytes,
    };
  }

  async softDelete(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: DeleteDocumentInput,
    correlationId: string,
  ): Promise<DocumentRecordType> {
    if (!ability.can('delete', 'Document')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to delete documents.');
    }
    try {
      const deleted = await this.tenancy.runInTenant(tenant, async (tx) => {
        const row = await this.repo.softDelete(tx, input.id, input.expectedVersion, principal.subject);
        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'document.delete',
          objectType: 'Document',
          objectId: row.id,
          diff: { filename: row.filename, deletedAt: row.deletedAt?.toISOString() ?? null },
          correlationId,
        });
        return row;
      });
      return toGraphqlDocument(deleted);
    } catch (err) {
      if (err instanceof OptimisticConcurrencyError) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }
}
