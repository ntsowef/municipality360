import { Injectable } from '@nestjs/common';
import {
  ExceptionRepository,
  IntegrationHealthRepository,
  SlaEscalationRepository,
  type ControlTowerDataOriginFilter,
} from '@m360/database';

import type { ExportCellValue, ExportSheetSection } from './export-types.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export const CONNECT_OPERATIONAL_ATTRIBUTION =
  'Source: Municipal360 M360 Connect Operational Assurance Platform (read-only municipal source system integration — AGENTS.md C3). Findings, reconciliation classifications, and exceptions are analytical indicators for authorised human review and never authorise automated adverse actions (AGENTS.md C4). Municipal360 is not endorsed or certified by National Treasury, AGSA, or any government body (AGENTS.md C10).';

function parseDataOrigin(raw: unknown): ControlTowerDataOriginFilter {
  if (raw === 'live_only' || raw === 'synthetic_only') return raw;
  return 'all';
}

function strOpt(filter: Record<string, unknown>, key: string): string | null {
  const val = filter[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

/**
 * Builds tenant-scoped, OWASP-sanitised multi-sheet M360 Connect operational assurance report packs
 * (Phase 3 §24 & §25, Sprint 6) via `TenantTx` forced RLS:
 * - `connect_control_tower_executive` (5 worksheets: Executive KPIs, Calculation Methodology,
 *   Connector Health, Exceptions Summary, SLA & Escalations — plus Attribution & Provenance tab)
 * - `connect_exception_register` (detailed exception register with fingerprint, rule code, & deadlines)
 * - `connect_sla_compliance` (3-category SLA clock & escalation compliance pack preserving `isDemonstrationTarget`)
 */
@Injectable()
export class ConnectReportService {
  private readonly healthRepo = new IntegrationHealthRepository();
  private readonly exceptionRepo = new ExceptionRepository();
  private readonly slaRepo = new SlaEscalationRepository();

  constructor(private readonly workerDb: WorkerDatabaseService) {}

  async buildSections(
    tenantId: string,
    dataset: string,
    filter: Record<string, unknown>,
  ): Promise<{ sections: ExportSheetSection[]; containsSynthetic: boolean }> {
    return this.workerDb.runInActiveTenant(tenantId, async (tx) => {
      const dataOrigin = parseDataOrigin(filter['dataOrigin']);
      const department = strOpt(filter, 'department');
      const municipalEntity = strOpt(filter, 'municipalEntity');
      const sourceSystemId = strOpt(filter, 'sourceSystemId');
      const businessDomain = strOpt(filter, 'businessDomain');

      if (dataset === 'connect_control_tower_executive') {
        const [dash, exceptions, clocks, escalations] = await Promise.all([
          this.healthRepo.getControlTowerDashboard(tx, {
            dataOrigin,
            department,
            municipalEntity,
            sourceSystemId,
            businessDomain,
          }),
          this.exceptionRepo.listExceptions(tx, { limit: 250 }),
          this.slaRepo.listClocks(tx, { limit: 250 }),
          this.slaRepo.listEscalations(tx, { limit: 250 }),
        ]);

        const kpiRows: ExportCellValue[][] = [
          ['Data Origin Filter', dash.dataOriginFilter, 'all / live_only / synthetic_only'],
          [
            'Contains Synthetic Demonstration Data (C7)',
            dash.containsSyntheticData ? 'YES — SYNTHETIC DATA INCLUDED' : 'NO — LIVE DATA ONLY',
            'Never present synthetic data as actual municipal performance',
          ],
          ['Registered Source Systems', dash.registeredSourceSystems, 'Authoritative municipal registry'],
          ['Active Connectors', dash.activeConnectors, 'active / configured / simulated'],
          ['Healthy Connectors', dash.healthyConnectors, 'Within freshness window & closed circuit'],
          ['Degraded Connectors', dash.degradedConnectors, 'Partial errors or elevated latency'],
          ['Failed Connectors', dash.failedConnectors, 'Failing or circuit-breaker open'],
          ['Late Connectors', dash.lateConnectors, 'Exceeded expectedFreshnessMinutes'],
          ['Paused / Disabled Connectors', dash.pausedConnectors, 'Administratively paused or disabled'],
          [
            'Last Successful Synchronisation (UTC)',
            dash.lastSuccessfulSyncAt?.toISOString() ?? '',
            'Latest completed connector sync timestamp',
          ],
          [
            'Max Data Freshness Lag (seconds)',
            dash.maxFreshnessLagSeconds ?? '',
            'Maximum lag across active connectors',
          ],
          ['Transactions Received', dash.transactionsReceived, 'Bronze records received in period'],
          ['Transactions Processed', dash.transactionsProcessed, 'Bronze records stored/processed'],
          ['Rejected Records (Open/Quarantined)', dash.rejectedRecords, 'Silver DQ open rejections'],
          ['Pending Transactions', dash.pendingTransactions, 'Queued or in-progress executions'],
          [
            'Reconciliation Rate (%)',
            dash.reconciliationRatePct !== null ? dash.reconciliationRatePct.toFixed(2) : '',
            'matched / (matched + partial + unmatched + stale + status_mismatch + amount_mismatch)',
          ],
          ['Matched Transactions', dash.matchedTransactions, 'Reconciled cleanly'],
          ['Missing Destination Transactions', dash.missingTransactions, 'Unmatched after grace period'],
          ['Potential / Confirmed Duplicates', dash.potentialDuplicates, 'Duplicate candidates / confirmed'],
          ['Stale Transactions', dash.staleTransactions, 'Exceeded staleness threshold'],
          ['Status Mismatches', dash.statusMismatches, 'Cross-system conflicting status'],
          ['Pending Synchronisation', dash.pendingSynchronisation, 'Within grace period — not missing'],
          ['Insufficient Data', dash.insufficientDataCount, 'Deferred pending destination completeness'],
          ['Open Exceptions', dash.openExceptions, 'Unclosed operational assurance indicators'],
          ['Critical Exceptions', dash.criticalExceptions, 'Open exceptions at critical severity'],
          ['Overdue Exceptions', dash.overdueExceptions, 'Open exceptions past investigation deadline'],
          [
            'Awaiting Verification',
            dash.awaitingVerificationExceptions,
            'Resolved pending independent SoD sign-off',
          ],
          ['SLA Total Clocks', dash.slaTotalClocks, 'Integration + Exception + Service Delivery'],
          ['SLA Met / On-Track Clocks', dash.slaMetOrOnTrackClocks, 'Non-breached clocks'],
          ['SLA Breached Clocks', dash.slaBreachedClocks, 'Breached response or resolution deadline'],
          [
            'SLA Compliance (%)',
            dash.slaCompliancePct !== null ? dash.slaCompliancePct.toFixed(2) : '',
            'Includes demonstration targets where flagged',
          ],
          ['Active Escalations', dash.activeEscalations, 'Unacknowledged escalations'],
          [
            'Flood-Suppressed Escalations',
            dash.floodSuppressedEscalations,
            'Suppressed during source outages',
          ],
        ];

        const methodologyRows: ExportCellValue[][] = dash.methodology.map((m) => [
          m.metricCode,
          m.label,
          m.formula,
          m.sourceTables.join(', '),
          m.caveat,
        ]);

        const connectorRows: ExportCellValue[][] = dash.connectors.map((c) => [
          c.connectorCode,
          c.connectorName,
          c.sourceSystemCode,
          c.department ?? '',
          c.connectorType,
          c.effectiveHealthStatus,
          c.circuitState,
          c.consecutiveFailures,
          c.freshnessLagSeconds ?? '',
          c.lastSuccessfulSyncAt?.toISOString() ?? '',
          c.schemaDriftDetected ? 'YES' : 'NO',
          c.isSynthetic ? 'SYNTHETIC' : 'LIVE',
        ]);

        const exceptionRows: ExportCellValue[][] = exceptions.items.map((e) => [
          e.exceptionRef,
          e.title,
          e.category,
          e.severity,
          e.priority,
          e.status,
          e.department ?? '',
          e.assignedTo ?? '',
          e.ruleCode,
          e.ruleVersionId,
          e.recurrenceCount,
          e.detectedAt.toISOString(),
          e.investigationDeadlineAt?.toISOString() ?? '',
          e.isSynthetic ? 'SYNTHETIC' : 'LIVE',
        ]);

        const slaRows: ExportCellValue[][] = clocks.items.map((c) => {
          const escCount = escalations.items.filter((e) => e.slaClockId === c.id).length;
          return [
            c.id,
            c.slaCategory,
            c.entityType,
            c.entityRef,
            c.severityOrPriority,
            c.status,
            c.policyVersion.clockMode,
            c.responseDueAt.toISOString(),
            c.resolutionDueAt.toISOString(),
            c.breachedAt?.toISOString() ?? '',
            escCount,
            c.isDemonstrationTarget ? 'DEMO TARGET' : 'APPROVED POLICY',
            c.isSynthetic ? 'SYNTHETIC' : 'LIVE',
          ];
        });

        return {
          containsSynthetic: dash.containsSyntheticData,
          sections: [
            {
              sheet: 'Executive KPIs',
              headers: ['Metric', 'Value', 'Definition / Governance Note'],
              rows: kpiRows,
            },
            {
              sheet: 'Calculation Methodology',
              headers: ['Metric Code', 'Label', 'Formula', 'Source Tables', 'Caveat'],
              rows: methodologyRows,
            },
            {
              sheet: 'Connector Health',
              headers: [
                'Connector Code',
                'Connector Name',
                'Source System',
                'Department',
                'Type',
                'Health Status',
                'Circuit State',
                'Consecutive Failures',
                'Freshness Lag (s)',
                'Last Successful Sync (UTC)',
                'Schema Drift',
                'Data Origin',
              ],
              rows: connectorRows,
            },
            {
              sheet: 'Exceptions Summary',
              headers: [
                'Exception Ref',
                'Title',
                'Category',
                'Severity',
                'Priority',
                'Status',
                'Department',
                'Assigned To',
                'Rule Code',
                'Rule Version ID',
                'Recurrences',
                'Detected At (UTC)',
                'Investigation Deadline (UTC)',
                'Data Origin',
              ],
              rows: exceptionRows,
            },
            {
              sheet: 'SLA & Escalations',
              headers: [
                'SLA Clock ID',
                'Category',
                'Entity Type',
                'Entity Ref',
                'Severity / Priority',
                'Status',
                'Clock Mode',
                'Response Due (UTC)',
                'Resolution Due (UTC)',
                'Breached At (UTC)',
                'Escalation Count',
                'Target Governance',
                'Data Origin',
              ],
              rows: slaRows,
            },
          ],
        };
      }

      if (dataset === 'connect_exception_register') {
        const { items } = await this.exceptionRepo.listExceptions(tx, {
          ...(department ? { department } : {}),
          limit: 500,
        });
        const containsSynthetic = items.some((e) => e.isSynthetic);
        return {
          containsSynthetic,
          sections: [
            {
              sheet: 'Exception Register',
              headers: [
                'Exception Ref',
                'Fingerprint SHA-256',
                'Title',
                'Category',
                'Severity',
                'Priority',
                'Status',
                'Department',
                'Assigned To',
                'Rule Code',
                'Rule Version ID',
                'Recurrences',
                'Detected At (UTC)',
                'Investigation Deadline (UTC)',
                'Resolved At (UTC)',
                'Verified At (UTC)',
                'Closed At (UTC)',
                'Data Origin',
              ],
              rows: items.map((e) => [
                e.exceptionRef,
                e.fingerprintSha256,
                e.title,
                e.category,
                e.severity,
                e.priority,
                e.status,
                e.department ?? '',
                e.assignedTo ?? '',
                e.ruleCode,
                e.ruleVersionId,
                e.recurrenceCount,
                e.detectedAt.toISOString(),
                e.investigationDeadlineAt?.toISOString() ?? '',
                e.resolvedAt?.toISOString() ?? '',
                e.verifiedAt?.toISOString() ?? '',
                e.closedAt?.toISOString() ?? '',
                e.isSynthetic ? 'SYNTHETIC' : 'LIVE',
              ]),
            },
          ],
        };
      }

      if (dataset === 'connect_sla_compliance') {
        const [policies, clocks, escalations] = await Promise.all([
          this.slaRepo.listSlaPolicies(tx, { limit: 100 }),
          this.slaRepo.listClocks(tx, { limit: 500 }),
          this.slaRepo.listEscalations(tx, { limit: 500 }),
        ]);
        const containsSynthetic =
          clocks.items.some((c) => c.isSynthetic) || policies.items.some((p) => p.isSynthetic);
        return {
          containsSynthetic,
          sections: [
            {
              sheet: 'SLA Clocks',
              headers: [
                'Clock ID',
                'Policy Code',
                'Demonstration Target',
                'Category',
                'Entity Type',
                'Entity Ref',
                'Severity / Priority',
                'Status',
                'Clock Mode',
                'Started At (UTC)',
                'Response Due (UTC)',
                'Resolution Due (UTC)',
                'Paused Minutes',
                'Breached At (UTC)',
                'Data Origin',
              ],
              rows: clocks.items.map((c) => [
                c.id,
                c.policy.code,
                c.isDemonstrationTarget ? 'YES (DEMO TARGET)' : 'APPROVED POLICY',
                c.slaCategory,
                c.entityType,
                c.entityRef,
                c.severityOrPriority,
                c.status,
                c.policyVersion.clockMode,
                c.startedAt.toISOString(),
                c.responseDueAt.toISOString(),
                c.resolutionDueAt.toISOString(),
                c.totalPausedMinutes,
                c.breachedAt?.toISOString() ?? '',
                c.isSynthetic ? 'SYNTHETIC' : 'LIVE',
              ]),
            },
            {
              sheet: 'Escalation History',
              headers: [
                'Escalation ID',
                'SLA Clock ID',
                'Level',
                'Status',
                'Target Group',
                'Outage Group Key',
                'Triggered At (UTC)',
                'Summary',
                'Acknowledged By',
                'Acknowledged At (UTC)',
                'Data Origin',
              ],
              rows: escalations.items.map((e) => [
                e.id,
                e.slaClockId ?? '',
                e.level,
                e.status,
                e.targetGroup,
                e.outageGroupKey,
                e.triggeredAt.toISOString(),
                e.summary,
                e.acknowledgedBy ?? '',
                e.acknowledgedAt?.toISOString() ?? '',
                e.isSynthetic ? 'SYNTHETIC' : 'LIVE',
              ]),
            },
          ],
        };
      }

      throw new Error(`Unsupported M360 Connect report dataset "${dataset}".`);
    });
  }
}
