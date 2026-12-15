import { Inject, Injectable } from '@nestjs/common';
import { DataSourceRepository, ProcurementRepository, type UpsertOcdsReleaseInput } from '@m360/database';
import { recordIngestionBatch, withSpan } from '@m360/telemetry';

import {
  OCDS_PROCUREMENT_CLIENT,
  OcdsProcurementClient,
  parseOcdsRelease,
  type OcdsReleasePackageRaw,
} from '../adapters/ocds-procurement.client.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export interface ProcurementSyncResult {
  pagesFetched: number;
  releasesProcessed: number;
  tendersUpserted: number;
  awardsUpserted: number;
  contractsUpserted: number;
  suppliersUpserted: number;
  ictMatches: number;
}

/**
 * Synchronises South African public procurement disclosures from the National Treasury OCDS 1.1 API
 * or authorised OCDS release-package JSON files (Phase 2 Sprint 4).
 */
@Injectable()
export class ProcurementSyncService {
  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(OCDS_PROCUREMENT_CLIENT) private readonly ocdsClient: OcdsProcurementClient,
  ) {}

  async syncFromOcdsApi(options: {
    dataSourceCode?: string;
    dateFrom: string;
    dateTo: string;
    pageSize?: number;
    maxPages?: number;
  }): Promise<ProcurementSyncResult> {
    const db = this.workerDb.getPlatformClient();
    const dsRepo = new DataSourceRepository(db);
    const sourceCode = options.dataSourceCode ?? 'nt_procurement_ocds';
    const source = await dsRepo.findDataSourceByCode(sourceCode);
    const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 100);
    const maxPages = Math.min(Math.max(options.maxPages ?? 5, 1), 20);

    return withSpan(
      'm360-worker',
      'research.procurement.sync_ocds',
      { 'm360.ocds.date_from': options.dateFrom, 'm360.ocds.date_to': options.dateTo },
      async () => {
        const totals: ProcurementSyncResult = {
          pagesFetched: 0,
          releasesProcessed: 0,
          tendersUpserted: 0,
          awardsUpserted: 0,
          contractsUpserted: 0,
          suppliersUpserted: 0,
          ictMatches: 0,
        };

        try {
          if (source) await dsRepo.recordSourceAttempt(source.id);
          for (let page = 1; page <= maxPages; page += 1) {
            const { url, pkg } = await this.ocdsClient.fetchReleasesPage({
              pageNumber: page,
              pageSize,
              dateFrom: options.dateFrom,
              dateTo: options.dateTo,
            });
            totals.pagesFetched += 1;

            const releases = pkg.releases ?? [];
            if (releases.length === 0) break;

            const pageRes = await this.ingestReleasePackage(pkg, {
              sourceUrl: url,
              dataSourceId: source?.id ?? null,
              isSynthetic: Boolean(pkg.isSynthetic),
            });
            totals.releasesProcessed += pageRes.releasesProcessed;
            totals.tendersUpserted += pageRes.tendersUpserted;
            totals.awardsUpserted += pageRes.awardsUpserted;
            totals.contractsUpserted += pageRes.contractsUpserted;
            totals.suppliersUpserted += pageRes.suppliersUpserted;
            totals.ictMatches += pageRes.ictMatches;

            if (releases.length < pageSize && !pkg.links?.next) break;
          }

          if (source) {
            await dsRepo.recordSourceSuccess(source.id, {
              lastAvailablePeriod: `${options.dateFrom}..${options.dateTo}`,
            });
          }
          return totals;
        } catch (err) {
          if (source) {
            await dsRepo.recordSourceFailure(
              source.id,
              err instanceof Error ? err.message : 'OCDS sync failed',
            );
          }
          throw err;
        }
      },
    );
  }

  async ingestReleasePackage(
    pkg: OcdsReleasePackageRaw,
    options: {
      sourceUrl: string;
      dataSourceId?: string | null;
      isSynthetic?: boolean;
    },
  ): Promise<ProcurementSyncResult> {
    const db = this.workerDb.getPlatformClient();
    const procRepo = new ProcurementRepository(db);
    const municipalities = await db.municipality.findMany({
      where: { isDisestablished: false },
      select: { demarcationCode: true, name: true },
    });

    const totals: ProcurementSyncResult = {
      pagesFetched: 1,
      releasesProcessed: 0,
      tendersUpserted: 0,
      awardsUpserted: 0,
      contractsUpserted: 0,
      suppliersUpserted: 0,
      ictMatches: 0,
    };

    const startedAt = performance.now();
    for (const rel of pkg.releases ?? []) {
      const mapped: UpsertOcdsReleaseInput | null = parseOcdsRelease(rel, {
        sourceUrl: pkg.uri ?? options.sourceUrl,
        dataSourceId: options.dataSourceId ?? null,
        municipalities,
        isSynthetic: options.isSynthetic ?? Boolean(pkg.isSynthetic),
      });
      if (!mapped) continue;

      const res = await procRepo.upsertOcdsRelease(mapped);
      totals.releasesProcessed += 1;
      totals.tendersUpserted += res.tendersUpserted;
      totals.awardsUpserted += res.awardsUpserted;
      totals.contractsUpserted += res.contractsUpserted;
      totals.suppliersUpserted += res.suppliersUpserted;
      if (mapped.isIctRelated) totals.ictMatches += 1;
    }

    if (totals.releasesProcessed > 0) {
      recordIngestionBatch({
        source: 'nt_procurement_ocds',
        dataset: 'ocds_releases',
        importMode: 'paginated_json',
        recordsImported: totals.releasesProcessed,
        recordsRejected: 0,
        durationMs: performance.now() - startedAt,
      });
    }

    return totals;
  }
}
