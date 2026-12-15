import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

import { Inject, Injectable } from '@nestjs/common';
import {
  declarativeMappingConfigSchema,
  executeDeclarativeMapping,
  type Phase3CanonicalEntity,
} from '@m360/canonical-models';
import {
  AssetOperationalStatus,
  CanonicalDataRepository,
  CanonicalEntityType,
  CanonicalPriority,
  ConnectorRepository,
  DataMappingRepository,
  DataQualityRepository,
  IntegrationEventStatus,
  OutboxRepository,
  SchemaRegistryRepository,
  ServiceRequestStatus,
  SyncExecutionRepository,
  ValidationClassification,
  WorkOrderStatus,
  type TenantLookupSnapshot,
  type TenantPrisma,
  type TenantTx,
} from '@m360/database';
import {
  evaluateDataQualityBatch,
  sourceSchemaFieldsSchema,
  validatePayloadAgainstSchema,
  validationRuleDefinitionSchema,
  type FailureOutcome,
  type ValidationRuleSpec,
} from '@m360/data-validation';
import { DomainEvent } from '@m360/shared-types';
import type { TenantObjectStorage } from '@m360/storage';
import { withSpan } from '@m360/telemetry';
import { UnrecoverableError } from 'bullmq';
import { PinoLogger } from 'nestjs-pino';

import { WORKER_TENANT_STORAGE } from './research-export.service.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export interface ConnectSilverTransformOutcome {
  tenantId: string;
  connectorId: string;
  syncExecutionId: string;
  status: 'completed' | 'skipped_no_active_mapping' | 'skipped_empty_bronze';
  targetEntity: string;
  schemaVersionId: string | null;
  mappingVersionId: string | null;
  schemaDriftDetected: boolean;
  totalSourceRecords: number;
  canonicalUpserted: number;
  outOfOrderIgnored: number;
  reopeningsApplied: number;
  rejectedCount: number;
  quarantinedCount: number;
  validWithWarningsCount: number;
  qualityReportId: string | null;
  accuracyScore: string | null;
}

interface BronzeSourceRecord {
  externalId?: string;
  payload?: Record<string, unknown>;
  isSynthetic?: boolean;
}

interface BronzeBatchEnvelope {
  records?: BronzeSourceRecord[];
}

const VALID_PRIORITIES = new Set<string>(Object.values(CanonicalPriority));
const VALID_SR_STATUSES = new Set<string>(Object.values(ServiceRequestStatus));
const VALID_WO_STATUSES = new Set<string>(Object.values(WorkOrderStatus));
const VALID_ASSET_STATUSES = new Set<string>(Object.values(AssetOperationalStatus));

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function dateOrNull(v: unknown): Date | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function strArray(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  }
  if (typeof v === 'string' && v.trim().length > 0) return [v.trim()];
  return [];
}

function toFailureOutcome(c: ValidationClassification): FailureOutcome {
  if (
    c === ValidationClassification.valid_with_warnings ||
    c === ValidationClassification.rejected ||
    c === ValidationClassification.quarantined ||
    c === ValidationClassification.pending_verification
  ) {
    return c;
  }
  return 'quarantined';
}

function toCanonicalEntityType(raw: string): CanonicalEntityType | null {
  const norm = raw.trim().toLowerCase();
  if (norm === 'service_request') return CanonicalEntityType.service_request;
  if (norm === 'work_order') return CanonicalEntityType.work_order;
  if (norm === 'asset_reference') return CanonicalEntityType.asset_reference;
  return null;
}

/**
 * Bronze-to-Silver Operational Data Transformation Worker Service (Phase 3 Sprint 2).
 *
 * Pipeline stages (all tenant-isolated via `WorkerDatabaseService.runInActiveTenant` + forced RLS):
 * 1. Reads immutable gzipped Bronze S3 objects belonging strictly to `tenants/<tenantId>/bronze/...`.
 * 2. Validates source payloads against the active `SchemaVersion` (recording schema drift).
 * 3. Runs the active bounded declarative `MappingVersion` with live tenant OrgUnit/GeoArea/SR/Asset lookups.
 * 4. Runs the 8-dimension Data Quality Engine (`@m360/data-validation`) leaving `accuracyScore = NULL` when unverified.
 * 5. Upserts valid / valid-with-warnings Silver Canonical records enforcing out-of-order & reopening temporal guards
 *    plus `ExternalReference` and `SourceRecordVersion` lineage.
 * 6. Quarantines mapping or DQ failures into `TenantRejectedRecord` with full evidence (never silently discarded).
 * 7. Persists `ValidationResult` + `QualityReport` and emits `data.validation.failed` / `canonical.record.updated`.
 */
@Injectable()
export class ConnectSilverTransformService {
  private readonly connectorRepo = new ConnectorRepository();
  private readonly syncRepo = new SyncExecutionRepository();
  private readonly schemaRepo = new SchemaRegistryRepository();
  private readonly mappingRepo = new DataMappingRepository();
  private readonly canonicalRepo = new CanonicalDataRepository();
  private readonly dqRepo = new DataQualityRepository();
  private readonly outboxRepo = new OutboxRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(WORKER_TENANT_STORAGE) private readonly storage: TenantObjectStorage,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ConnectSilverTransformService.name);
  }

  async transformExecution(params: {
    tenantId: string;
    connectorId: string;
    syncExecutionId: string;
    mappingVersionId?: string;
    schemaVersionId?: string;
    correlationId: string;
  }): Promise<ConnectSilverTransformOutcome> {
    return withSpan(
      'm360-worker',
      'connect.transform_bronze_to_silver',
      { 'm360.sync_execution_id': params.syncExecutionId },
      async (span) => {
        // 1. Load execution, connector, Bronze manifests, active schema, active mapping, active DQ rules
        const loaded = await this.workerDb.runInActiveTenant(params.tenantId, async (tx) => {
          const execution = await this.syncRepo.findById(tx, params.syncExecutionId);
          const connector = await this.connectorRepo.findById(tx, params.connectorId);
          if (!execution || !connector) return null;

          const events = await this.syncRepo.findEventsForExecution(tx, execution.id);
          const targetEntity = toCanonicalEntityType(connector.targetEntity);
          if (!targetEntity) {
            return {
              execution,
              connector,
              events,
              targetEntity: null,
              mappingVersion: null,
              schemaVersion: null,
              rules: [],
            };
          }

          const mappingVersion = params.mappingVersionId
            ? await this.mappingRepo.findVersionById(tx, params.mappingVersionId)
            : await this.mappingRepo.findActiveVersionForSourceAndEntity(
                tx,
                connector.sourceSystemId,
                targetEntity,
              );

          const schemaVersion = params.schemaVersionId
            ? await this.schemaRepo.findVersionById(tx, params.schemaVersionId)
            : await this.schemaRepo.findActiveVersionForSourceEntity(
                tx,
                connector.sourceSystemId,
                targetEntity,
              );

          const rules = await this.dqRepo.listRules(tx, {
            targetEntity,
            isActive: true,
            limit: 200,
          });
          return { execution, connector, events, targetEntity, mappingVersion, schemaVersion, rules };
        });

        if (!loaded) {
          throw new UnrecoverableError(
            `SyncExecution ${params.syncExecutionId} or Connector ${params.connectorId} not found in tenant ${params.tenantId}.`,
          );
        }

        const { execution, connector, events, targetEntity, mappingVersion, schemaVersion, rules } = loaded;

        if (!targetEntity || !mappingVersion) {
          this.logger.info(
            {
              syncExecutionId: execution.id,
              connectorCode: connector.code,
              targetEntity: connector.targetEntity,
            },
            'Skipping Bronze-to-Silver transform: no active declarative mapping configured for source/entity',
          );
          return {
            tenantId: params.tenantId,
            connectorId: connector.id,
            syncExecutionId: execution.id,
            status: 'skipped_no_active_mapping',
            targetEntity: connector.targetEntity,
            schemaVersionId: schemaVersion?.id ?? null,
            mappingVersionId: null,
            schemaDriftDetected: false,
            totalSourceRecords: 0,
            canonicalUpserted: 0,
            outOfOrderIgnored: 0,
            reopeningsApplied: 0,
            rejectedCount: 0,
            quarantinedCount: 0,
            validWithWarningsCount: 0,
            qualityReportId: null,
            accuracyScore: null,
          };
        }

        const parsedMapping = declarativeMappingConfigSchema.safeParse(mappingVersion.configJson);
        if (!parsedMapping.success) {
          throw new UnrecoverableError(
            `Active MappingVersion ${mappingVersion.id} failed declarative schema validation.`,
          );
        }

        // Collect all Bronze S3 object keys (prefer IntegrationEvents, fallback to SyncExecution.bronzeObjectKeys)
        const bronzeSources: { key: string; integrationEventId: string | null }[] =
          events.length > 0
            ? events.map((ev) => ({ key: ev.bronzeStorageKey, integrationEventId: ev.id }))
            : execution.bronzeObjectKeys.map((key) => ({ key, integrationEventId: null }));

        const extractedRecords: {
          externalId: string;
          payload: Record<string, unknown>;
          bronzeStorageKey: string;
          integrationEventId: string | null;
          isSynthetic: boolean;
        }[] = [];

        for (const src of bronzeSources) {
          const rawBytes = await this.storage.getBytesByTenantKey(params.tenantId, src.key);
          if (!rawBytes || rawBytes.byteLength === 0) continue;
          const jsonText = src.key.endsWith('.gz')
            ? gunzipSync(rawBytes).toString('utf8')
            : rawBytes.toString('utf8');
          const parsed = JSON.parse(jsonText) as BronzeBatchEnvelope | BronzeSourceRecord[];
          const recs = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : [];

          for (let idx = 0; idx < recs.length; idx += 1) {
            const item = recs[idx];
            if (!item || typeof item !== 'object') continue;
            const payload =
              item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
                ? item.payload
                : (item as unknown as Record<string, unknown>);
            const extId =
              typeof item.externalId === 'string' && item.externalId.trim().length > 0
                ? item.externalId.trim()
                : `${execution.id.slice(0, 8)}-${idx}`;
            extractedRecords.push({
              externalId: extId,
              payload,
              bronzeStorageKey: src.key,
              integrationEventId: src.integrationEventId,
              isSynthetic: item.isSynthetic ?? connector.isSynthetic,
            });
          }
        }

        if (extractedRecords.length === 0) {
          return {
            tenantId: params.tenantId,
            connectorId: connector.id,
            syncExecutionId: execution.id,
            status: 'skipped_empty_bronze',
            targetEntity,
            schemaVersionId: schemaVersion?.id ?? null,
            mappingVersionId: mappingVersion.id,
            schemaDriftDetected: false,
            totalSourceRecords: 0,
            canonicalUpserted: 0,
            outOfOrderIgnored: 0,
            reopeningsApplied: 0,
            rejectedCount: 0,
            quarantinedCount: 0,
            validWithWarningsCount: 0,
            qualityReportId: null,
            accuracyScore: null,
          };
        }

        // 2. Schema Registry drift check against active SchemaVersion
        let schemaDriftDetected = execution.schemaDriftDetected;
        if (schemaVersion) {
          const parsedFields = sourceSchemaFieldsSchema.safeParse(schemaVersion.fieldsJson);
          if (parsedFields.success) {
            for (const rec of extractedRecords) {
              const check = validatePayloadAgainstSchema(parsedFields.data, rec.payload);
              if (check.unexpectedFields.length > 0 || !check.valid) {
                schemaDriftDetected = true;
                break;
              }
            }
          }
        }

        // 3. Execute Mapping + 8-Dimension Data Quality + Transactional Silver Persistence inside forced RLS
        const outcome = await this.workerDb.runInActiveTenant(params.tenantId, async (tx) => {
          const lookups = await this.canonicalRepo.loadLookupSnapshot(tx);
          const mappingBatch = executeDeclarativeMapping(
            parsedMapping.data,
            extractedRecords.map((r) => r.payload),
            {
              orgUnitsByKey: lookups.orgUnitsByKey,
              geoAreasByKey: lookups.geoAreasByKey,
              externalRefsByKey: {
                ...lookups.serviceRequestIdsByRef,
                ...lookups.assetIdsByRef,
              },
            },
          );

          const rejectedQueue: {
            syncExecutionId: string;
            integrationEventId: string | null;
            connectorId: string;
            sourceSystemId: string;
            targetEntity: CanonicalEntityType;
            sourceRecordRef: string;
            classification: ValidationClassification;
            reasonCodes: string[];
            validationEvidenceJson: TenantPrisma.InputJsonValue;
            rawPayloadJson: TenantPrisma.InputJsonValue;
            bronzeStorageKey: string;
            isSynthetic: boolean;
          }[] = [];

          const mappedForDq: {
            sourceIndex: number;
            sourceRecordRef: string;
            record: Record<string, unknown>;
          }[] = [];

          for (const mappedRow of mappingBatch.results) {
            const src = extractedRecords[mappedRow.recordIndex];
            if (!src) continue;
            if (!mappedRow.success) {
              const mapErrors = mappedRow.issues.filter((i) => i.severity === 'error');
              const mapWarnings = mappedRow.issues.filter((i) => i.severity === 'warning');
              rejectedQueue.push({
                syncExecutionId: execution.id,
                integrationEventId: src.integrationEventId,
                connectorId: connector.id,
                sourceSystemId: connector.sourceSystemId,
                targetEntity,
                sourceRecordRef: src.externalId,
                classification: ValidationClassification.rejected,
                reasonCodes: mapErrors.map((e) => e.code),
                validationEvidenceJson: {
                  stage: 'mapping',
                  mappingVersionId: mappingVersion.id,
                  errors: mapErrors,
                  warnings: mapWarnings,
                } as unknown as TenantPrisma.InputJsonValue,
                rawPayloadJson: src.payload as TenantPrisma.InputJsonValue,
                bronzeStorageKey: src.bronzeStorageKey,
                isSynthetic: src.isSynthetic,
              });
            } else {
              mappedForDq.push({
                sourceIndex: mappedRow.recordIndex,
                sourceRecordRef: src.externalId,
                record: mappedRow.mapped,
              });
            }
          }

          const ruleSpecs: ValidationRuleSpec[] = [];
          for (const r of rules) {
            const v = r.versions[0];
            if (!v) continue;
            const def = validationRuleDefinitionSchema.safeParse(v.definitionJson);
            if (!def.success) continue;
            ruleSpecs.push({
              code: r.code,
              name: r.name,
              ruleVersionId: v.id,
              targetEntity: r.targetEntity as Phase3CanonicalEntity,
              dimension: r.dimension,
              severity: r.severity,
              failureOutcome: toFailureOutcome(r.failureOutcome),
              definition: def.data,
            });
          }

          const dqBatch = evaluateDataQualityBatch(
            mappedForDq.map((m) => ({ sourceRecordRef: m.sourceRecordRef, payload: m.record })),
            ruleSpecs,
            {
              serviceRequests: new Set(Object.keys(lookups.serviceRequestIdsByRef)),
              assets: new Set(Object.keys(lookups.assetIdsByRef)),
              orgUnits: new Set(Object.values(lookups.orgUnitsByKey)),
              geoAreas: new Set(Object.values(lookups.geoAreasByKey)),
            },
          );

          // Persist detailed ValidationResults (bounded to keep large runs fast)
          const validationRows: {
            syncExecutionId: string;
            validationRuleVersionId: string | null;
            targetEntity: CanonicalEntityType;
            sourceRecordRef: string;
            dimension: (typeof ruleSpecs)[number]['dimension'];
            classification: ValidationClassification;
            passed: boolean;
            ruleCode: string;
            message: string;
            evidenceJson: TenantPrisma.InputJsonValue;
            isSynthetic: boolean;
          }[] = [];

          let canonicalUpserted = 0;
          let outOfOrderIgnored = 0;
          let reopeningsApplied = 0;

          for (let i = 0; i < dqBatch.records.length; i += 1) {
            const evalRec = dqBatch.records[i];
            const mappedEntry = mappedForDq[i];
            if (!evalRec || !mappedEntry) continue;
            const src = extractedRecords[mappedEntry.sourceIndex];
            if (!src) continue;

            for (const ev of evalRec.ruleEvaluations) {
              if (!ev.passed || validationRows.length < 500) {
                validationRows.push({
                  syncExecutionId: execution.id,
                  validationRuleVersionId: ev.ruleVersionId ?? null,
                  targetEntity,
                  sourceRecordRef: src.externalId,
                  dimension: ev.dimension,
                  classification: ev.passed ? ValidationClassification.valid : evalRec.classification,
                  passed: ev.passed,
                  ruleCode: ev.ruleCode,
                  message: ev.message,
                  evidenceJson: ev.evidence as TenantPrisma.InputJsonValue,
                  isSynthetic: src.isSynthetic,
                });
              }
            }

            if (evalRec.shouldPersistToCanonical) {
              const upsertRes = await this.upsertCanonicalInTx(tx, {
                targetEntity,
                sourceSystemId: connector.sourceSystemId,
                mapped: mappedEntry.record,
                rawPayload: src.payload,
                lineageBatchId: execution.id,
                sourceRecordRef: src.externalId,
                bronzeStorageKey: src.bronzeStorageKey,
                schemaVersionId: schemaVersion?.id ?? null,
                mappingVersionId: mappingVersion.id,
                lookups,
                isSynthetic: src.isSynthetic,
              });
              canonicalUpserted += 1;
              if (upsertRes.outOfOrderIgnored) outOfOrderIgnored += 1;
              if (upsertRes.isReopening) reopeningsApplied += 1;
            } else {
              const failures = evalRec.ruleEvaluations.filter((e) => !e.passed);
              rejectedQueue.push({
                syncExecutionId: execution.id,
                integrationEventId: src.integrationEventId,
                connectorId: connector.id,
                sourceSystemId: connector.sourceSystemId,
                targetEntity,
                sourceRecordRef: src.externalId,
                classification: evalRec.classification,
                reasonCodes: failures.map((f) => f.ruleCode),
                validationEvidenceJson: {
                  stage: 'data_quality',
                  classification: evalRec.classification,
                  failures,
                } as unknown as TenantPrisma.InputJsonValue,
                rawPayloadJson: src.payload as TenantPrisma.InputJsonValue,
                bronzeStorageKey: src.bronzeStorageKey,
                isSynthetic: src.isSynthetic,
              });
            }
          }

          await this.dqRepo.recordValidationResultsBatch(tx, validationRows);
          await this.dqRepo.createRejectedRecordsBatch(tx, rejectedQueue);

          const mappingRejectedCount = mappingBatch.failedCount;
          const totalRejected = mappingRejectedCount + dqBatch.rejectedCount;
          const totalQuarantined = dqBatch.quarantinedCount;

          const report = await this.dqRepo.createQualityReport(tx, {
            syncExecutionId: execution.id,
            connectorId: connector.id,
            targetEntity,
            totalRecords: extractedRecords.length,
            validCount: dqBatch.validCount,
            validWithWarningsCount: dqBatch.validWithWarningsCount,
            rejectedCount: totalRejected,
            quarantinedCount: totalQuarantined,
            pendingVerificationCount: dqBatch.pendingVerificationCount,
            completenessScore: dqBatch.dimensionScores.completeness.scorePct,
            validityScore: dqBatch.dimensionScores.validity.scorePct,
            consistencyScore: dqBatch.dimensionScores.consistency.scorePct,
            uniquenessScore: dqBatch.dimensionScores.uniqueness.scorePct,
            timelinessScore: dqBatch.dimensionScores.timeliness.scorePct,
            referentialIntegrityScore: dqBatch.dimensionScores.referential_integrity.scorePct,
            geographicValidityScore: dqBatch.dimensionScores.geographic_validity.scorePct,
            accuracyScore: dqBatch.dimensionScores.accuracy.scorePct,
            dimensionBreakdownJson: {
              schemaVersionId: schemaVersion?.id ?? null,
              mappingVersionId: mappingVersion.id,
              mappingFailedCount: mappingRejectedCount,
              outOfOrderIgnored,
              reopeningsApplied,
              accuracyVerified: dqBatch.dimensionScores.accuracy.scorePct !== null,
              dimensions: dqBatch.dimensionScores,
            } as unknown as TenantPrisma.InputJsonValue,
            isSynthetic: connector.isSynthetic,
          });

          // Mark Bronze manifests processed and update SyncExecution lineage
          for (const ev of events) {
            await this.syncRepo.markIntegrationEventProcessed(tx, ev.id, {
              processingStatus: IntegrationEventStatus.processed,
              schemaVersionId: schemaVersion?.id ?? null,
            });
          }

          await this.syncRepo.updateSilverLineage(tx, execution.id, {
            schemaVersionId: schemaVersion?.id ?? null,
            mappingVersionId: mappingVersion.id,
            schemaDriftDetected,
            recordsStored: canonicalUpserted,
            recordsRejected: totalRejected + totalQuarantined + dqBatch.pendingVerificationCount,
          });

          if (rejectedQueue.length > 0) {
            await this.outboxRepo.publish(tx, {
              topic: DomainEvent.DATA_VALIDATION_FAILED,
              correlationId: params.correlationId,
              payload: {
                eventVersion: 1,
                syncExecutionId: execution.id,
                connectorId: connector.id,
                targetEntity,
                qualityReportId: report.id,
                rejectedCount: totalRejected,
                quarantinedCount: totalQuarantined,
                isSynthetic: connector.isSynthetic,
              },
            });
          }

          if (canonicalUpserted > 0) {
            await this.outboxRepo.publish(tx, {
              topic: DomainEvent.CANONICAL_RECORD_UPDATED,
              correlationId: params.correlationId,
              payload: {
                eventVersion: 1,
                syncExecutionId: execution.id,
                connectorId: connector.id,
                targetEntity,
                canonicalUpserted,
                outOfOrderIgnored,
                reopeningsApplied,
                qualityReportId: report.id,
                isSynthetic: connector.isSynthetic,
              },
            });
          }

          return {
            canonicalUpserted,
            outOfOrderIgnored,
            reopeningsApplied,
            rejectedCount: totalRejected,
            quarantinedCount: totalQuarantined,
            validWithWarningsCount: dqBatch.validWithWarningsCount,
            qualityReportId: report.id,
            accuracyScore: dqBatch.dimensionScores.accuracy.scorePct,
          };
        });

        span.setAttributes({
          'm360.silver.total_source_records': extractedRecords.length,
          'm360.silver.canonical_upserted': outcome.canonicalUpserted,
          'm360.silver.rejected': outcome.rejectedCount,
          'm360.silver.quarantined': outcome.quarantinedCount,
        });

        return {
          tenantId: params.tenantId,
          connectorId: connector.id,
          syncExecutionId: execution.id,
          status: 'completed',
          targetEntity,
          schemaVersionId: schemaVersion?.id ?? null,
          mappingVersionId: mappingVersion.id,
          schemaDriftDetected,
          totalSourceRecords: extractedRecords.length,
          ...outcome,
        };
      },
    );
  }

  private async upsertCanonicalInTx(
    tx: TenantTx,
    params: {
      targetEntity: CanonicalEntityType;
      sourceSystemId: string;
      mapped: Record<string, unknown>;
      rawPayload: Record<string, unknown>;
      lineageBatchId: string;
      sourceRecordRef: string;
      bronzeStorageKey: string;
      schemaVersionId: string | null;
      mappingVersionId: string | null;
      lookups: TenantLookupSnapshot;
      isSynthetic: boolean;
    },
  ): Promise<{ canonicalEntityId: string; outOfOrderIgnored: boolean; isReopening: boolean }> {
    const payloadSha256 = createHash('sha256').update(JSON.stringify(params.rawPayload)).digest('hex');
    const m = params.mapped;
    const priorityStr = typeof m['priority'] === 'string' ? m['priority'].toLowerCase() : '';
    const priority = VALID_PRIORITIES.has(priorityStr)
      ? (priorityStr as CanonicalPriority)
      : CanonicalPriority.medium;

    if (params.targetEntity === CanonicalEntityType.service_request) {
      const extRef = strOrNull(m['externalReference']) ?? params.sourceRecordRef;
      const statusStr = typeof m['normalisedStatus'] === 'string' ? m['normalisedStatus'].toLowerCase() : '';
      const normalisedStatus = VALID_SR_STATUSES.has(statusStr)
        ? (statusStr as ServiceRequestStatus)
        : ServiceRequestStatus.open;
      const assetRefKey = strOrNull(m['assetReferenceRef']);
      const assetReferenceId =
        strOrNull(m['assetReferenceId']) ??
        (assetRefKey ? (params.lookups.assetIdsByRef[assetRefKey] ?? null) : null);

      const res = await this.canonicalRepo.upsertServiceRequestWithLineage(tx, {
        sourceSystemId: params.sourceSystemId,
        orgUnitId: strOrNull(m['orgUnitId']),
        municipalEntity: strOrNull(m['municipalEntity']),
        department: strOrNull(m['department']),
        externalReference: extRef,
        serviceCategory: strOrNull(m['serviceCategory']) ?? 'general',
        serviceSubcategory: strOrNull(m['serviceSubcategory']),
        description: strOrNull(m['description']),
        priority,
        normalisedStatus,
        originalSourceStatus: strOrNull(m['originalSourceStatus']),
        reportedAt: dateOrNull(m['reportedAt']) ?? new Date(),
        sourceUpdatedAt: dateOrNull(m['sourceUpdatedAt']),
        resolvedAt: dateOrNull(m['resolvedAt']),
        latitude: numOrNull(m['latitude']),
        longitude: numOrNull(m['longitude']),
        ward: strOrNull(m['ward']),
        region: strOrNull(m['region']),
        geoAreaId: strOrNull(m['geoAreaId']),
        assetReferenceId,
        approvalRef: strOrNull(m['approvalRef']),
        explicitReversal: m['explicitReversal'] === true,
        lineageBatchId: params.lineageBatchId,
        schemaVersionId: params.schemaVersionId,
        mappingVersionId: params.mappingVersionId,
        sourceRecordRef: params.sourceRecordRef,
        payloadSha256,
        bronzeStorageKey: params.bronzeStorageKey,
        isSynthetic: params.isSynthetic,
      });
      // Update in-memory lookup map so subsequent WOs in same batch can link if needed
      params.lookups.serviceRequestIdsByRef[extRef] = res.record.id;
      return {
        canonicalEntityId: res.record.id,
        outOfOrderIgnored: res.outOfOrderIgnored,
        isReopening: res.isReopening,
      };
    }

    if (params.targetEntity === CanonicalEntityType.work_order) {
      const extRef = strOrNull(m['externalWorkOrderRef']) ?? params.sourceRecordRef;
      const statusStr = typeof m['normalisedStatus'] === 'string' ? m['normalisedStatus'].toLowerCase() : '';
      const normalisedStatus = VALID_WO_STATUSES.has(statusStr)
        ? (statusStr as WorkOrderStatus)
        : WorkOrderStatus.created;
      const relatedRefs = strArray(m['relatedServiceRequestRefs']);
      const primarySrRef = strOrNull(m['relatedServiceRequestRef']) ?? relatedRefs[0] ?? null;
      const allRelated =
        primarySrRef && !relatedRefs.includes(primarySrRef) ? [primarySrRef, ...relatedRefs] : relatedRefs;
      const serviceRequestId =
        strOrNull(m['serviceRequestId']) ??
        (primarySrRef ? (params.lookups.serviceRequestIdsByRef[primarySrRef] ?? null) : null);
      const assetRefKey = strOrNull(m['assetReferenceRef']);
      const assetReferenceId =
        strOrNull(m['assetReferenceId']) ??
        (assetRefKey ? (params.lookups.assetIdsByRef[assetRefKey] ?? null) : null);

      const res = await this.canonicalRepo.upsertWorkOrderWithLineage(tx, {
        sourceSystemId: params.sourceSystemId,
        externalWorkOrderRef: extRef,
        serviceRequestId,
        relatedServiceRequestRefs: allRelated,
        assetReferenceId,
        orgUnitId: strOrNull(m['orgUnitId']),
        responsibleDepartment: strOrNull(m['responsibleDepartment']),
        assignedTeamRef: strOrNull(m['assignedTeamRef']),
        workCategory: strOrNull(m['workCategory']) ?? 'general',
        priority,
        normalisedStatus,
        originalSourceStatus: strOrNull(m['originalSourceStatus']),
        scheduledAt: dateOrNull(m['scheduledAt']),
        startedAt: dateOrNull(m['startedAt']),
        completedAt: dateOrNull(m['completedAt']),
        sourceUpdatedAt: dateOrNull(m['sourceUpdatedAt']),
        resolutionSummary: strOrNull(m['resolutionSummary']),
        completionEvidenceRefs: strArray(m['completionEvidenceRefs']),
        approvalRef: strOrNull(m['approvalRef']),
        explicitReversal: m['explicitReversal'] === true,
        lineageBatchId: params.lineageBatchId,
        schemaVersionId: params.schemaVersionId,
        mappingVersionId: params.mappingVersionId,
        sourceRecordRef: params.sourceRecordRef,
        payloadSha256,
        bronzeStorageKey: params.bronzeStorageKey,
        isSynthetic: params.isSynthetic,
      });
      return {
        canonicalEntityId: res.record.id,
        outOfOrderIgnored: res.outOfOrderIgnored,
        isReopening: res.isReopening,
      };
    }

    const extAssetRef = strOrNull(m['externalAssetRef']) ?? params.sourceRecordRef;
    const statusStr = typeof m['operationalStatus'] === 'string' ? m['operationalStatus'].toLowerCase() : '';
    const operationalStatus = VALID_ASSET_STATUSES.has(statusStr)
      ? (statusStr as AssetOperationalStatus)
      : AssetOperationalStatus.active;
    const res = await this.canonicalRepo.upsertAssetReferenceWithLineage(tx, {
      sourceSystemId: params.sourceSystemId,
      externalAssetRef: extAssetRef,
      assetCategory: strOrNull(m['assetCategory']) ?? 'general',
      assetName: strOrNull(m['assetName']) ?? extAssetRef,
      locationDescription: strOrNull(m['locationDescription']),
      latitude: numOrNull(m['latitude']),
      longitude: numOrNull(m['longitude']),
      ward: strOrNull(m['ward']),
      region: strOrNull(m['region']),
      geoAreaId: strOrNull(m['geoAreaId']),
      orgUnitId: strOrNull(m['orgUnitId']),
      responsibleDepartment: strOrNull(m['responsibleDepartment']),
      operationalStatus,
      sourceUpdatedAt: dateOrNull(m['sourceUpdatedAt']),
      lineageBatchId: params.lineageBatchId,
      schemaVersionId: params.schemaVersionId,
      mappingVersionId: params.mappingVersionId,
      sourceRecordRef: params.sourceRecordRef,
      payloadSha256,
      bronzeStorageKey: params.bronzeStorageKey,
      isSynthetic: params.isSynthetic,
    });
    params.lookups.assetIdsByRef[extAssetRef] = res.record.id;
    return {
      canonicalEntityId: res.record.id,
      outOfOrderIgnored: res.outOfOrderIgnored,
      isReopening: res.isReopening,
    };
  }
}
