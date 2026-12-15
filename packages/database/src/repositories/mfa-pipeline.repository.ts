import { createHash } from 'node:crypto';

import type { PlatformClient } from '../client.js';
import type {
  MfaCube,
  MfaSnapshot,
  Prisma,
  PublicDqResult,
  PublicIngestBatch,
  PublicRawObject,
} from '../generated/prisma/client.js';
import {
  DqSeverity,
  MfaSchemaVersion,
  MunicipalCategory,
  PublicBatchStatus,
} from '../generated/prisma/enums.js';
import { canonicalJson } from './audit.repository.js';

export interface UpsertMfaCubeModelInput {
  name: string;
  label: string;
  schemaVersion: MfaSchemaVersion;
  updateCycle: string;
  lastUpdatedRaw: string | null;
  lastUpdatedAt: Date | null;
  modelJson: Record<string, unknown>;
  sourceUrl: string;
  modelBronzeUri?: string | null;
}

export interface UpsertMfaCubeResult {
  cube: MfaCube;
  snapshot: MfaSnapshot;
  isNewSnapshot: boolean;
  schemaDriftDetected: boolean;
  driftDetails: Record<string, unknown> | null;
}

export interface UpsertMunicipalityCatalogueRow {
  demarcationCode: string;
  name: string;
  longName: string;
  category: MunicipalCategory;
  miifCategory: string | null;
  provinceCode: string;
  provinceName: string;
  population: number | null;
  isDisestablished: boolean;
  sourceUrl: string;
  sourceRetrievedAt: Date;
}

export interface RecordPublicDqResultInput {
  batchId: string;
  cube: string;
  demarcationCode?: string | null;
  financialYearEnd?: number | null;
  checkCode: string;
  severity: DqSeverity;
  passed: boolean;
  metricValue?: string | null;
  summary: string;
  details?: Record<string, unknown> | null;
}

function extractModelSignature(model: Record<string, unknown>): {
  dimensions: string[];
  measures: string[];
} {
  const dimsObj =
    typeof model['dimensions'] === 'object' && model['dimensions'] !== null
      ? (model['dimensions'] as Record<string, unknown>)
      : {};
  const measObj =
    typeof model['measures'] === 'object' && model['measures'] !== null
      ? (model['measures'] as Record<string, unknown>)
      : {};
  return {
    dimensions: Object.keys(dimsObj).sort(),
    measures: Object.keys(measObj).sort(),
  };
}

/**
 * Control-and-reference repository managing public Municipal Finance API cube models,
 * snapshots, Bronze manifests, conformed dimensions, and DQ validation results in `m360_platform`.
 */
export class MfaPipelineRepository {
  constructor(private readonly db: PlatformClient) {}

  async upsertCubeAndDetectSnapshot(input: UpsertMfaCubeModelInput): Promise<UpsertMfaCubeResult> {
    const modelSha256 = createHash('sha256').update(canonicalJson(input.modelJson)).digest('hex');
    const existing = await this.db.mfaCube.findUnique({ where: { name: input.name } });

    let schemaDriftDetected = false;
    let driftDetails: Record<string, unknown> | null = null;
    if (existing && existing.modelSha256 !== modelSha256) {
      const prevSig = extractModelSignature(existing.modelJson as Record<string, unknown>);
      const nextSig = extractModelSignature(input.modelJson);
      const addedDims = nextSig.dimensions.filter((d) => !prevSig.dimensions.includes(d));
      const removedDims = prevSig.dimensions.filter((d) => !nextSig.dimensions.includes(d));
      const addedMeasures = nextSig.measures.filter((m) => !prevSig.measures.includes(m));
      const removedMeasures = prevSig.measures.filter((m) => !nextSig.measures.includes(m));
      if (addedDims.length || removedDims.length || addedMeasures.length || removedMeasures.length) {
        schemaDriftDetected = true;
        driftDetails = { addedDims, removedDims, addedMeasures, removedMeasures };
      }
    }

    const now = new Date();
    const cube = await this.db.mfaCube.upsert({
      where: { name: input.name },
      create: {
        name: input.name,
        label: input.label,
        schemaVersion: input.schemaVersion,
        updateCycle: input.updateCycle,
        lastUpdatedRaw: input.lastUpdatedRaw,
        lastUpdatedAt: input.lastUpdatedAt,
        lastUpdatedTzAssumed: true,
        modelJson: input.modelJson as Prisma.InputJsonValue,
        modelSha256,
        schemaDriftDetected,
        sourceUrl: input.sourceUrl,
        lastCheckedAt: now,
      },
      update: {
        label: input.label,
        schemaVersion: input.schemaVersion,
        updateCycle: input.updateCycle,
        lastUpdatedRaw: input.lastUpdatedRaw,
        lastUpdatedAt: input.lastUpdatedAt,
        modelJson: input.modelJson as Prisma.InputJsonValue,
        modelSha256,
        schemaDriftDetected: schemaDriftDetected || existing?.schemaDriftDetected || false,
        sourceUrl: input.sourceUrl,
        lastCheckedAt: now,
      },
    });

    const sourceLastUpdatedRaw = input.lastUpdatedRaw ?? 'unknown';
    const sourceLastUpdatedAt = input.lastUpdatedAt ?? now;
    const existingSnap = await this.db.mfaSnapshot.findUnique({
      where: {
        cube_sourceLastUpdatedRaw_modelSha256: {
          cube: input.name,
          sourceLastUpdatedRaw,
          modelSha256,
        },
      },
    });

    if (existingSnap) {
      return {
        cube,
        snapshot: existingSnap,
        isNewSnapshot: false,
        schemaDriftDetected,
        driftDetails,
      };
    }

    const snapshot = await this.db.mfaSnapshot.create({
      data: {
        cube: input.name,
        sourceLastUpdatedRaw,
        sourceLastUpdatedAt,
        modelSha256,
        modelBronzeUri: input.modelBronzeUri ?? null,
        ...(driftDetails ? { schemaDriftDetails: driftDetails as Prisma.InputJsonValue } : {}),
      },
    });

    return { cube, snapshot, isNewSnapshot: true, schemaDriftDetected, driftDetails };
  }

  async findOrCreateBatch(input: {
    snapshotId: string;
    cube: string;
    financialYearEnd?: number | null;
    demarcationCode?: string | null;
    idempotencyKey: string;
    correlationId: string;
  }): Promise<{ batch: PublicIngestBatch; created: boolean }> {
    const existing = await this.db.publicIngestBatch.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) return { batch: existing, created: false };

    const batch = await this.db.publicIngestBatch.create({
      data: {
        snapshotId: input.snapshotId,
        cube: input.cube,
        financialYearEnd: input.financialYearEnd ?? null,
        demarcationCode: input.demarcationCode ?? null,
        idempotencyKey: input.idempotencyKey,
        status: PublicBatchStatus.requested,
        correlationId: input.correlationId,
      },
    });
    return { batch, created: true };
  }

  async recordRawObject(input: {
    batchId: string;
    pageNumber: number;
    uri: string;
    sourceUrl: string;
    httpStatus: number;
    sha256: string;
    bytes: number;
    recordCount: number;
  }): Promise<PublicRawObject> {
    return this.db.publicRawObject.upsert({
      where: { batchId_pageNumber: { batchId: input.batchId, pageNumber: input.pageNumber } },
      create: {
        batchId: input.batchId,
        pageNumber: input.pageNumber,
        uri: input.uri,
        sourceUrl: input.sourceUrl,
        httpStatus: input.httpStatus,
        sha256: input.sha256,
        bytes: BigInt(input.bytes),
        recordCount: input.recordCount,
      },
      update: {
        uri: input.uri,
        sourceUrl: input.sourceUrl,
        httpStatus: input.httpStatus,
        sha256: input.sha256,
        bytes: BigInt(input.bytes),
        recordCount: input.recordCount,
      },
    });
  }

  async markBatchStatus(
    batchId: string,
    status: PublicBatchStatus,
    counts?: {
      rowsExtracted?: number;
      rowsLoaded?: number;
      rowsSuperseded?: number;
      rowsQuarantined?: number;
      errorSummary?: string | null;
    },
  ): Promise<PublicIngestBatch> {
    const isTerminal =
      status === PublicBatchStatus.loaded ||
      status === PublicBatchStatus.failed ||
      status === PublicBatchStatus.superseded;
    return this.db.publicIngestBatch.update({
      where: { id: batchId },
      data: {
        status,
        ...(counts?.rowsExtracted !== undefined ? { rowsExtracted: counts.rowsExtracted } : {}),
        ...(counts?.rowsLoaded !== undefined ? { rowsLoaded: counts.rowsLoaded } : {}),
        ...(counts?.rowsSuperseded !== undefined ? { rowsSuperseded: counts.rowsSuperseded } : {}),
        ...(counts?.rowsQuarantined !== undefined ? { rowsQuarantined: counts.rowsQuarantined } : {}),
        ...(counts?.errorSummary !== undefined ? { errorSummary: counts.errorSummary } : {}),
        ...(isTerminal ? { finishedAt: new Date() } : {}),
      },
    });
  }

  async getBatchWithRawObjects(
    batchId: string,
  ): Promise<(PublicIngestBatch & { rawObjects: PublicRawObject[]; snapshot: MfaSnapshot }) | null> {
    return this.db.publicIngestBatch.findUnique({
      where: { id: batchId },
      include: {
        rawObjects: { orderBy: { pageNumber: 'asc' } },
        snapshot: true,
      },
    });
  }

  async upsertMunicipalitiesBatch(rows: readonly UpsertMunicipalityCatalogueRow[]): Promise<number> {
    let upserted = 0;
    for (const row of rows) {
      await this.db.municipality.upsert({
        where: { demarcationCode: row.demarcationCode },
        create: {
          demarcationCode: row.demarcationCode,
          name: row.name,
          longName: row.longName,
          category: row.category,
          miifCategory: row.miifCategory,
          provinceCode: row.provinceCode,
          provinceName: row.provinceName,
          population: row.population,
          isDisestablished: row.isDisestablished,
          sourceUrl: row.sourceUrl,
          sourceRetrievedAt: row.sourceRetrievedAt,
        },
        update: {
          name: row.name,
          longName: row.longName,
          category: row.category,
          miifCategory: row.miifCategory,
          provinceCode: row.provinceCode,
          provinceName: row.provinceName,
          population: row.population,
          isDisestablished: row.isDisestablished,
          sourceUrl: row.sourceUrl,
          sourceRetrievedAt: row.sourceRetrievedAt,
          version: { increment: 1 },
        },
      });
      upserted += 1;
    }
    return upserted;
  }

  async upsertItems(
    items: readonly {
      cube: string;
      code: string;
      label: string;
      positionInReturnForm?: number | null;
      returnFormStructure: string;
      composition?: string;
    }[],
  ): Promise<void> {
    for (const item of items) {
      await this.db.mfaItem.upsert({
        where: { cube_code: { cube: item.cube, code: item.code } },
        create: {
          cube: item.cube,
          code: item.code,
          label: item.label,
          positionInReturnForm: item.positionInReturnForm ?? null,
          returnFormStructure: item.returnFormStructure,
          composition: item.composition ?? '',
        },
        update: {
          label: item.label,
          positionInReturnForm: item.positionInReturnForm ?? null,
          returnFormStructure: item.returnFormStructure,
          composition: item.composition ?? '',
        },
      });
    }
  }

  async upsertFunctions(
    functions: readonly {
      cube: string;
      code: string;
      label: string;
      categoryLabel?: string | null;
      subcategoryLabel?: string | null;
    }[],
  ): Promise<void> {
    for (const fn of functions) {
      await this.db.mfaFunction.upsert({
        where: { cube_code: { cube: fn.cube, code: fn.code } },
        create: {
          cube: fn.cube,
          code: fn.code,
          label: fn.label,
          categoryLabel: fn.categoryLabel ?? null,
          subcategoryLabel: fn.subcategoryLabel ?? null,
        },
        update: {
          label: fn.label,
          categoryLabel: fn.categoryLabel ?? null,
          subcategoryLabel: fn.subcategoryLabel ?? null,
        },
      });
    }
  }

  async upsertDemarcationChanges(
    changes: readonly {
      oldDemarcationCode: string;
      newDemarcationCode: string;
      oldCodeTransition?: string | null;
      newCodeTransition?: string | null;
      effectiveDate?: Date | null;
    }[],
  ): Promise<number> {
    let count = 0;
    for (const c of changes) {
      await this.db.demarcationChange.upsert({
        where: {
          oldDemarcationCode_newDemarcationCode: {
            oldDemarcationCode: c.oldDemarcationCode,
            newDemarcationCode: c.newDemarcationCode,
          },
        },
        create: {
          oldDemarcationCode: c.oldDemarcationCode,
          newDemarcationCode: c.newDemarcationCode,
          oldCodeTransition: c.oldCodeTransition ?? null,
          newCodeTransition: c.newCodeTransition ?? null,
          effectiveDate: c.effectiveDate ?? null,
        },
        update: {
          oldCodeTransition: c.oldCodeTransition ?? null,
          newCodeTransition: c.newCodeTransition ?? null,
          effectiveDate: c.effectiveDate ?? null,
        },
      });
      count += 1;
    }
    return count;
  }

  async upsertAuditOpinions(
    opinions: readonly {
      demarcationCode: string;
      financialYearEnd: number;
      opinionCode: string;
      opinionLabel: string;
      reportUrl?: string | null;
      lineageBatchId: string;
      sourceRetrievedAt: Date;
    }[],
  ): Promise<number> {
    let count = 0;
    for (const op of opinions) {
      await this.db.mfaAuditOpinion.upsert({
        where: {
          demarcationCode_financialYearEnd: {
            demarcationCode: op.demarcationCode,
            financialYearEnd: op.financialYearEnd,
          },
        },
        create: {
          demarcationCode: op.demarcationCode,
          financialYearEnd: op.financialYearEnd,
          opinionCode: op.opinionCode,
          opinionLabel: op.opinionLabel,
          reportUrl: op.reportUrl ?? null,
          lineageBatchId: op.lineageBatchId,
          sourceRetrievedAt: op.sourceRetrievedAt,
        },
        update: {
          opinionCode: op.opinionCode,
          opinionLabel: op.opinionLabel,
          reportUrl: op.reportUrl ?? null,
          lineageBatchId: op.lineageBatchId,
          sourceRetrievedAt: op.sourceRetrievedAt,
        },
      });
      count += 1;
    }
    return count;
  }

  async replaceDqResultsForBatch(
    batchId: string,
    results: readonly RecordPublicDqResultInput[],
  ): Promise<PublicDqResult[]> {
    await this.db.publicDqResult.deleteMany({ where: { batchId } });
    const created: PublicDqResult[] = [];
    for (const r of results) {
      const row = await this.db.publicDqResult.create({
        data: {
          batchId: r.batchId,
          cube: r.cube,
          demarcationCode: r.demarcationCode ?? null,
          financialYearEnd: r.financialYearEnd ?? null,
          checkCode: r.checkCode,
          severity: r.severity,
          passed: r.passed,
          metricValue: r.metricValue ?? null,
          summary: r.summary,
          ...(r.details ? { details: r.details as Prisma.InputJsonValue } : {}),
        },
      });
      created.push(row);
    }
    return created;
  }
}
