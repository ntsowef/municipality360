import type { ExportJob, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import { ExportFormat, ExportJobStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface CreateExportJobData {
  requestedBy: string;
  dataset: string;
  format: ExportFormat;
  filterJson: Record<string, unknown>;
  correlationId: string;
}

export interface ListExportJobsOptions {
  requestedBy?: string | null;
  status?: ExportJobStatus | null;
  datasetPrefix?: string | null;
  first: number;
  afterCreatedAt?: Date | null;
}

/**
 * Tenant-scoped repository for asynchronous CSV/XLSX exports (`tenant.export_job`, forced RLS).
 */
export class ExportJobRepository {
  async create(tx: TenantTx, data: CreateExportJobData): Promise<ExportJob> {
    return tx.db.exportJob.create({
      data: {
        municipalityId: tx.tenantId,
        requestedBy: data.requestedBy,
        dataset: data.dataset,
        format: data.format,
        filterJson: data.filterJson as TenantPrisma.InputJsonValue,
        status: ExportJobStatus.queued,
        correlationId: data.correlationId,
      },
    });
  }

  async findById(tx: TenantTx, id: string): Promise<ExportJob | null> {
    return tx.db.exportJob.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
    });
  }

  async list(
    tx: TenantTx,
    options: ListExportJobsOptions,
  ): Promise<{ items: ExportJob[]; hasNextPage: boolean }> {
    const take = options.first + 1;
    const rows = await tx.db.exportJob.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.requestedBy ? { requestedBy: options.requestedBy } : {}),
        ...(options.status ? { status: options.status } : {}),
        ...(options.datasetPrefix ? { dataset: { startsWith: options.datasetPrefix } } : {}),
        ...(options.afterCreatedAt ? { createdAt: { lt: options.afterCreatedAt } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async markProcessing(tx: TenantTx, id: string): Promise<ExportJob> {
    return tx.db.exportJob.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      data: { status: ExportJobStatus.processing, version: { increment: 1 } },
    });
  }

  async markCompleted(
    tx: TenantTx,
    id: string,
    result: { documentId: string; rowCount: number },
  ): Promise<ExportJob> {
    return tx.db.exportJob.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      data: {
        status: ExportJobStatus.completed,
        documentId: result.documentId,
        rowCount: result.rowCount,
        completedAt: new Date(),
        version: { increment: 1 },
      },
    });
  }

  async markFailed(tx: TenantTx, id: string, errorSummary: string): Promise<ExportJob> {
    return tx.db.exportJob.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      data: {
        status: ExportJobStatus.failed,
        errorSummary: errorSummary.slice(0, 1000),
        completedAt: new Date(),
        version: { increment: 1 },
      },
    });
  }
}
