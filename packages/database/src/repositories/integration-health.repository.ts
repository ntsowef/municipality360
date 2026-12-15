import type { IntegrationHealthCheck, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import type {
  CircuitBreakerState,
  ConnectorStatus,
  ConnectorType,
  IntegrationHealthStatus,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface RecordHealthCheckData {
  connectorId: string;
  status: IntegrationHealthStatus;
  latencyMs: number;
  httpStatus?: number | null;
  circuitState: CircuitBreakerState;
  freshnessLagSeconds?: number | null;
  consecutiveFailures: number;
  message: string;
  detailsJson?: TenantPrisma.InputJsonValue | null;
}

export interface ConnectorHealthSnapshot {
  connectorId: string;
  connectorCode: string;
  connectorName: string;
  connectorType: ConnectorType;
  connectorStatus: ConnectorStatus;
  sourceSystemId: string;
  sourceSystemCode: string;
  sourceSystemName: string;
  department: string | null;
  effectiveHealthStatus: IntegrationHealthStatus;
  circuitState: CircuitBreakerState;
  consecutiveFailures: number;
  expectedFreshnessMinutes: number;
  freshnessLagSeconds: number | null;
  lastSyncedAt: Date | null;
  lastSuccessfulSyncAt: Date | null;
  lastHealthCheckAt: Date | null;
  lastLatencyMs: number | null;
  lastMessage: string | null;
  schemaDriftDetected: boolean;
  isSynthetic: boolean;
}

export interface IntegrationHealthOverview {
  totalSourceSystems: number;
  totalConnectors: number;
  activeConnectors: number;
  healthyConnectors: number;
  degradedConnectors: number;
  failingConnectors: number;
  lateConnectors: number;
  pausedConnectors: number;
  executionsLast24h: number;
  failedExecutionsLast24h: number;
  recordsReceivedLast24h: number;
  recordsRejectedLast24h: number;
  syntheticConnectors: number;
  liveConnectors: number;
  connectors: ConnectorHealthSnapshot[];
}

export type ControlTowerDataOriginFilter = 'all' | 'live_only' | 'synthetic_only';

export interface ControlTowerFilterOptions {
  municipalEntity?: string | null;
  department?: string | null;
  sourceSystemId?: string | null;
  businessDomain?: string | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  dataOrigin?: ControlTowerDataOriginFilter;
  sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
}

export interface ControlTowerMetricMethodology {
  metricCode: string;
  label: string;
  formula: string;
  sourceTables: string[];
  caveat: string;
}

export interface ControlTowerDashboardView {
  generatedAt: Date;
  dataOriginFilter: ControlTowerDataOriginFilter;
  containsSyntheticData: boolean;
  containsLiveData: boolean;
  registeredSourceSystems: number;
  activeConnectors: number;
  healthyConnectors: number;
  degradedConnectors: number;
  failedConnectors: number;
  lateConnectors: number;
  pausedConnectors: number;
  lastSuccessfulSyncAt: Date | null;
  maxFreshnessLagSeconds: number | null;
  transactionsReceived: number;
  transactionsProcessed: number;
  rejectedRecords: number;
  pendingTransactions: number;
  reconciliationRatePct: number | null;
  matchedTransactions: number;
  missingTransactions: number;
  potentialDuplicates: number;
  staleTransactions: number;
  statusMismatches: number;
  pendingSynchronisation: number;
  insufficientDataCount: number;
  openExceptions: number;
  criticalExceptions: number;
  overdueExceptions: number;
  awaitingVerificationExceptions: number;
  slaTotalClocks: number;
  slaMetOrOnTrackClocks: number;
  slaBreachedClocks: number;
  slaCompliancePct: number | null;
  activeEscalations: number;
  floodSuppressedEscalations: number;
  syntheticConnectorCount: number;
  liveConnectorCount: number;
  connectors: ConnectorHealthSnapshot[];
  methodology: ControlTowerMetricMethodology[];
}

/**
 * Tenant-scoped repository for `tenant.integration_health_check` and aggregated
 * Integration Health / Control Tower KPIs (forced RLS).
 */
export class IntegrationHealthRepository {
  async recordCheck(tx: TenantTx, data: RecordHealthCheckData): Promise<IntegrationHealthCheck> {
    return tx.db.integrationHealthCheck.create({
      data: {
        municipalityId: tx.tenantId,
        connectorId: data.connectorId,
        status: data.status,
        latencyMs: Math.max(0, Math.round(data.latencyMs)),
        httpStatus: data.httpStatus ?? null,
        circuitState: data.circuitState,
        freshnessLagSeconds: data.freshnessLagSeconds ?? null,
        consecutiveFailures: Math.max(0, data.consecutiveFailures),
        message: data.message.slice(0, 2000),
        ...(data.detailsJson !== undefined && data.detailsJson !== null
          ? { detailsJson: data.detailsJson }
          : {}),
      },
    });
  }

  async listChecks(tx: TenantTx, connectorId: string, first: number): Promise<IntegrationHealthCheck[]> {
    return tx.db.integrationHealthCheck.findMany({
      where: { municipalityId: tx.tenantId, connectorId },
      orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
      take: first,
    });
  }

  async getOverview(
    tx: TenantTx,
    options?: {
      sourceSystemId?: string | null;
      department?: string | null;
      sourceSystemScopeWhere?: TenantPrisma.SourceSystemWhereInput;
    },
  ): Promise<IntegrationHealthOverview> {
    const ssAnd: TenantPrisma.SourceSystemWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options?.sourceSystemId) ssAnd.push({ id: options.sourceSystemId });
    if (options?.department) ssAnd.push({ department: options.department });
    if (options?.sourceSystemScopeWhere) ssAnd.push(options.sourceSystemScopeWhere);

    const totalSourceSystems = await tx.db.sourceSystem.count({ where: { AND: ssAnd } });

    const connectorWhere: TenantPrisma.ConnectorWhereInput = {
      municipalityId: tx.tenantId,
      sourceSystem: { AND: ssAnd },
    };

    const connectors = await tx.db.connector.findMany({
      where: connectorWhere,
      include: {
        sourceSystem: true,
        healthChecks: { orderBy: { checkedAt: 'desc' }, take: 1 },
        executions: { orderBy: { startedAt: 'desc' }, take: 1 },
      },
      orderBy: { code: 'asc' },
    });

    const nowMs = Date.now();
    const since24h = new Date(nowMs - 24 * 60 * 60 * 1000);
    const connectorIds = connectors.map((c) => c.id);

    const recentExecs =
      connectorIds.length > 0
        ? await tx.db.syncExecution.findMany({
            where: {
              municipalityId: tx.tenantId,
              connectorId: { in: connectorIds },
              startedAt: { gte: since24h },
            },
            select: {
              status: true,
              recordsReceived: true,
              recordsRejected: true,
            },
          })
        : [];

    let activeConnectors = 0;
    let healthyConnectors = 0;
    let degradedConnectors = 0;
    let failingConnectors = 0;
    let lateConnectors = 0;
    let pausedConnectors = 0;
    let syntheticConnectors = 0;
    let liveConnectors = 0;

    const snapshots: ConnectorHealthSnapshot[] = connectors.map((c) => {
      const latestCheck = c.healthChecks[0];
      const latestExec = c.executions[0];
      const freshnessLagSeconds = c.lastSuccessfulSyncAt
        ? Math.max(0, Math.floor((nowMs - c.lastSuccessfulSyncAt.getTime()) / 1000))
        : null;

      let effectiveHealthStatus: IntegrationHealthStatus = c.lastHealthStatus;
      if (c.circuitState === 'open' || c.status === 'failing') {
        effectiveHealthStatus = 'failing';
      } else if (
        c.status !== 'paused' &&
        c.status !== 'disabled' &&
        freshnessLagSeconds !== null &&
        freshnessLagSeconds > c.expectedFreshnessMinutes * 60 &&
        effectiveHealthStatus === 'healthy'
      ) {
        effectiveHealthStatus = 'late';
      }

      if (c.status === 'active' || c.status === 'simulated' || c.status === 'configured') {
        activeConnectors += 1;
      }
      if (c.status === 'paused' || c.status === 'disabled') {
        pausedConnectors += 1;
      }
      if (effectiveHealthStatus === 'healthy') healthyConnectors += 1;
      else if (effectiveHealthStatus === 'degraded') degradedConnectors += 1;
      else if (effectiveHealthStatus === 'failing') failingConnectors += 1;
      else if (effectiveHealthStatus === 'late') lateConnectors += 1;

      if (c.isSynthetic || c.sourceSystem.isSynthetic) syntheticConnectors += 1;
      else liveConnectors += 1;

      return {
        connectorId: c.id,
        connectorCode: c.code,
        connectorName: c.name,
        connectorType: c.connectorType,
        connectorStatus: c.status,
        sourceSystemId: c.sourceSystemId,
        sourceSystemCode: c.sourceSystem.code,
        sourceSystemName: c.sourceSystem.name,
        department: c.sourceSystem.department,
        effectiveHealthStatus,
        circuitState: c.circuitState,
        consecutiveFailures: c.consecutiveFailures,
        expectedFreshnessMinutes: c.expectedFreshnessMinutes,
        freshnessLagSeconds,
        lastSyncedAt: c.lastSyncedAt,
        lastSuccessfulSyncAt: c.lastSuccessfulSyncAt,
        lastHealthCheckAt: c.lastHealthCheckAt,
        lastLatencyMs: latestCheck?.latencyMs ?? null,
        lastMessage: latestCheck?.message ?? null,
        schemaDriftDetected: latestExec?.schemaDriftDetected ?? false,
        isSynthetic: c.isSynthetic || c.sourceSystem.isSynthetic,
      };
    });

    const executionsLast24h = recentExecs.length;
    const failedExecutionsLast24h = recentExecs.filter((e) => e.status === 'failed').length;
    const recordsReceivedLast24h = recentExecs.reduce((sum, e) => sum + e.recordsReceived, 0);
    const recordsRejectedLast24h = recentExecs.reduce((sum, e) => sum + e.recordsRejected, 0);

    return {
      totalSourceSystems,
      totalConnectors: connectors.length,
      activeConnectors,
      healthyConnectors,
      degradedConnectors,
      failingConnectors,
      lateConnectors,
      pausedConnectors,
      executionsLast24h,
      failedExecutionsLast24h,
      recordsReceivedLast24h,
      recordsRejectedLast24h,
      syntheticConnectors,
      liveConnectors,
      connectors: snapshots,
    };
  }

  /**
   * Computes the unified Phase 3 §25 Integration Control Tower executive dashboard across
   * Source Systems, Connectors, Syncs, Silver Rejects, Reconciliation Results, Exceptions,
   * SLA Clocks, and Escalations — with explicit calculation methodology and synthetic vs live tagging.
   */
  async getControlTowerDashboard(
    tx: TenantTx,
    options?: ControlTowerFilterOptions,
  ): Promise<ControlTowerDashboardView> {
    const dataOrigin: ControlTowerDataOriginFilter = options?.dataOrigin ?? 'all';
    const syntheticFilter =
      dataOrigin === 'live_only' ? false : dataOrigin === 'synthetic_only' ? true : null;

    const ssAnd: TenantPrisma.SourceSystemWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options?.sourceSystemId) ssAnd.push({ id: options.sourceSystemId });
    if (options?.department) ssAnd.push({ department: options.department });
    if (options?.municipalEntity) ssAnd.push({ municipalEntity: options.municipalEntity });
    if (options?.businessDomain) ssAnd.push({ authoritativeDomains: { has: options.businessDomain } });
    if (syntheticFilter !== null) ssAnd.push({ isSynthetic: syntheticFilter });
    if (options?.sourceSystemScopeWhere) ssAnd.push(options.sourceSystemScopeWhere);

    // 1. Enforce Layer-3 CASL + filter scoping via lightweight index-only ID fetch
    const scopedSystems = await tx.db.sourceSystem.findMany({
      where: { AND: ssAnd },
      select: { id: true },
    });
    const registeredSourceSystems = scopedSystems.length;
    const scopedSystemIds = scopedSystems.map((s) => s.id);

    const now = new Date();
    const nowMs = now.getTime();

    // 2. Single LATERAL SQL query for connector snapshots (eliminates Prisma include fan-out & pg@9 concurrency warning)
    interface ConnectorRow {
      connector_id: string;
      connector_code: string;
      connector_name: string;
      connector_type: ConnectorType;
      connector_status: ConnectorStatus;
      source_system_id: string;
      source_system_code: string;
      source_system_name: string;
      department: string | null;
      last_health_status: IntegrationHealthStatus;
      circuit_state: CircuitBreakerState;
      consecutive_failures: number;
      expected_freshness_minutes: number;
      last_synced_at: Date | null;
      last_successful_sync_at: Date | null;
      last_health_check_at: Date | null;
      last_latency_ms: number | null;
      last_message: string | null;
      schema_drift_detected: boolean;
      is_synthetic: boolean;
    }

    const connectorRows: ConnectorRow[] =
      scopedSystemIds.length > 0
        ? await tx.db.$queryRaw<ConnectorRow[]>`
            SELECT
              c.id AS connector_id,
              c.code AS connector_code,
              c.name AS connector_name,
              c.connector_type,
              c.status AS connector_status,
              c.source_system_id,
              ss.code AS source_system_code,
              ss.name AS source_system_name,
              ss.department,
              c.last_health_status,
              c.circuit_state,
              c.consecutive_failures,
              c.expected_freshness_minutes,
              c.last_synced_at,
              c.last_successful_sync_at,
              c.last_health_check_at,
              hc.latency_ms AS last_latency_ms,
              hc.message AS last_message,
              COALESCE(se.schema_drift_detected, false) AS schema_drift_detected,
              (c.is_synthetic OR ss.is_synthetic) AS is_synthetic
            FROM tenant.connector c
            INNER JOIN tenant.source_system ss
              ON ss.municipality_id = c.municipality_id AND ss.id = c.source_system_id
            LEFT JOIN LATERAL (
              SELECT latency_ms, message
              FROM tenant.integration_health_check ihc
              WHERE ihc.municipality_id = c.municipality_id AND ihc.connector_id = c.id
              ORDER BY ihc.checked_at DESC
              LIMIT 1
            ) hc ON true
            LEFT JOIN LATERAL (
              SELECT schema_drift_detected
              FROM tenant.sync_execution sx
              WHERE sx.municipality_id = c.municipality_id AND sx.connector_id = c.id
              ORDER BY sx.started_at DESC
              LIMIT 1
            ) se ON true
            WHERE c.municipality_id = ${tx.tenantId}::uuid
              AND c.source_system_id = ANY(${scopedSystemIds}::uuid[])
              AND (${syntheticFilter}::boolean IS NULL OR c.is_synthetic = ${syntheticFilter}::boolean)
            ORDER BY c.code ASC
          `
        : [];

    const connectorIds = connectorRows.map((c) => c.connector_id);
    const filterByConnectorIds = Boolean(options?.sourceSystemId || options?.department);

    let activeConnectors = 0;
    let healthyConnectors = 0;
    let degradedConnectors = 0;
    let failedConnectors = 0;
    let lateConnectors = 0;
    let pausedConnectors = 0;
    let syntheticConnectorCount = 0;
    let liveConnectorCount = 0;
    let lastSuccessfulSyncAt: Date | null = null;
    let maxFreshnessLagSeconds: number | null = null;

    const snapshots: ConnectorHealthSnapshot[] = connectorRows.map((c) => {
      const freshnessLagSeconds = c.last_successful_sync_at
        ? Math.max(0, Math.floor((nowMs - c.last_successful_sync_at.getTime()) / 1000))
        : null;

      if (
        c.last_successful_sync_at &&
        (!lastSuccessfulSyncAt || c.last_successful_sync_at > lastSuccessfulSyncAt)
      ) {
        lastSuccessfulSyncAt = c.last_successful_sync_at;
      }
      if (
        freshnessLagSeconds !== null &&
        (maxFreshnessLagSeconds === null || freshnessLagSeconds > maxFreshnessLagSeconds)
      ) {
        maxFreshnessLagSeconds = freshnessLagSeconds;
      }

      let effectiveHealthStatus: IntegrationHealthStatus = c.last_health_status;
      if (c.circuit_state === 'open' || c.connector_status === 'failing') {
        effectiveHealthStatus = 'failing';
      } else if (
        c.connector_status !== 'paused' &&
        c.connector_status !== 'disabled' &&
        freshnessLagSeconds !== null &&
        freshnessLagSeconds > c.expected_freshness_minutes * 60 &&
        effectiveHealthStatus === 'healthy'
      ) {
        effectiveHealthStatus = 'late';
      }

      if (
        c.connector_status === 'active' ||
        c.connector_status === 'simulated' ||
        c.connector_status === 'configured'
      ) {
        activeConnectors += 1;
      }
      if (c.connector_status === 'paused' || c.connector_status === 'disabled') {
        pausedConnectors += 1;
      }
      if (effectiveHealthStatus === 'healthy') healthyConnectors += 1;
      else if (effectiveHealthStatus === 'degraded') degradedConnectors += 1;
      else if (effectiveHealthStatus === 'failing') failedConnectors += 1;
      else if (effectiveHealthStatus === 'late') lateConnectors += 1;

      if (c.is_synthetic) syntheticConnectorCount += 1;
      else liveConnectorCount += 1;

      return {
        connectorId: c.connector_id,
        connectorCode: c.connector_code,
        connectorName: c.connector_name,
        connectorType: c.connector_type,
        connectorStatus: c.connector_status,
        sourceSystemId: c.source_system_id,
        sourceSystemCode: c.source_system_code,
        sourceSystemName: c.source_system_name,
        department: c.department,
        effectiveHealthStatus,
        circuitState: c.circuit_state,
        consecutiveFailures: c.consecutive_failures,
        expectedFreshnessMinutes: c.expected_freshness_minutes,
        freshnessLagSeconds,
        lastSyncedAt: c.last_synced_at,
        lastSuccessfulSyncAt: c.last_successful_sync_at,
        lastHealthCheckAt: c.last_health_check_at,
        lastLatencyMs: c.last_latency_ms,
        lastMessage: c.last_message,
        schemaDriftDetected: c.schema_drift_detected,
        isSynthetic: c.is_synthetic,
      };
    });

    // 3. Single parameterised PostgreSQL CTE aggregating all §25 KPIs in-database (O(1) wire payload)
    interface KpiAggregateRow {
      tx_received: bigint;
      tx_processed: bigint;
      tx_pending: bigint;
      open_rejected: bigint;
      recon_matched: bigint;
      recon_missing: bigint;
      recon_duplicates: bigint;
      recon_stale: bigint;
      recon_status_mismatch: bigint;
      recon_pending_sync: bigint;
      recon_insufficient: bigint;
      exc_open: bigint;
      exc_critical: bigint;
      exc_overdue: bigint;
      exc_awaiting_verif: bigint;
      exc_has_synthetic: boolean;
      exc_has_live: boolean;
      sla_total: bigint;
      sla_breached: bigint;
      sla_has_synthetic: boolean;
      sla_has_live: boolean;
      esc_active: bigint;
      esc_flood_suppressed: bigint;
    }

    const periodStart = options?.periodStart ?? null;
    const periodEnd = options?.periodEnd ?? null;
    const deptFilter = options?.department ?? null;
    const entityFilter = options?.municipalEntity ?? null;
    const domainFilter = options?.businessDomain ?? null;
    const hasConnectorIds = connectorIds.length > 0;

    const kpiRows = await tx.db.$queryRaw<KpiAggregateRow[]>`
      WITH sync_agg AS (
        SELECT
          COALESCE(SUM(records_received), 0)::bigint AS tx_received,
          COALESCE(SUM(records_stored), 0)::bigint AS tx_processed,
          COALESCE(SUM(
            CASE WHEN status IN ('queued', 'running')
              THEN GREATEST(1, records_received - records_stored)
              ELSE 0
            END
          ), 0)::bigint AS tx_pending
        FROM tenant.sync_execution
        WHERE municipality_id = ${tx.tenantId}::uuid
          AND (${hasConnectorIds}::boolean AND connector_id = ANY(${connectorIds}::uuid[]))
          AND (${periodStart}::timestamptz IS NULL OR started_at >= ${periodStart}::timestamptz)
          AND (${periodEnd}::timestamptz IS NULL OR started_at <= ${periodEnd}::timestamptz)
          AND (${syntheticFilter}::boolean IS NULL OR is_synthetic = ${syntheticFilter}::boolean)
      ),
      rej_agg AS (
        SELECT COUNT(*)::bigint AS open_rejected
        FROM tenant.rejected_record
        WHERE municipality_id = ${tx.tenantId}::uuid
          AND status = 'open'
          AND (NOT ${filterByConnectorIds}::boolean OR (${hasConnectorIds}::boolean AND connector_id = ANY(${connectorIds}::uuid[])))
          AND (${periodStart}::timestamptz IS NULL OR created_at >= ${periodStart}::timestamptz)
          AND (${periodEnd}::timestamptz IS NULL OR created_at <= ${periodEnd}::timestamptz)
          AND (${syntheticFilter}::boolean IS NULL OR is_synthetic = ${syntheticFilter}::boolean)
      ),
      recon_agg AS (
        SELECT
          COUNT(*) FILTER (WHERE rr.classification IN ('matched', 'partially_matched'))::bigint AS recon_matched,
          COUNT(*) FILTER (WHERE rr.classification = 'unmatched')::bigint AS recon_missing,
          COUNT(*) FILTER (WHERE rr.classification IN ('potential_duplicate', 'confirmed_duplicate'))::bigint AS recon_duplicates,
          COUNT(*) FILTER (WHERE rr.classification = 'stale_transaction')::bigint AS recon_stale,
          COUNT(*) FILTER (WHERE rr.classification = 'status_mismatch')::bigint AS recon_status_mismatch,
          COUNT(*) FILTER (WHERE rr.classification = 'pending_synchronisation')::bigint AS recon_pending_sync,
          COUNT(*) FILTER (WHERE rr.classification = 'insufficient_data')::bigint AS recon_insufficient
        FROM tenant.reconciliation_result rr
        LEFT JOIN tenant.reconciliation_definition rd
          ON rd.municipality_id = rr.municipality_id AND rd.id = rr.reconciliation_definition_id
        WHERE rr.municipality_id = ${tx.tenantId}::uuid
          AND (${domainFilter}::text IS NULL OR rd.business_domain = ${domainFilter}::text)
          AND (${periodStart}::timestamptz IS NULL OR rr.reconciled_at >= ${periodStart}::timestamptz)
          AND (${periodEnd}::timestamptz IS NULL OR rr.reconciled_at <= ${periodEnd}::timestamptz)
          AND (${syntheticFilter}::boolean IS NULL OR rr.is_synthetic = ${syntheticFilter}::boolean)
      ),
      exc_agg AS (
        SELECT
          COUNT(*) FILTER (WHERE status NOT IN ('closed', 'false_positive', 'dismissed'))::bigint AS exc_open,
          COUNT(*) FILTER (WHERE status NOT IN ('closed', 'false_positive', 'dismissed') AND severity = 'critical')::bigint AS exc_critical,
          COUNT(*) FILTER (WHERE status NOT IN ('closed', 'false_positive', 'dismissed') AND investigation_deadline_at < ${now}::timestamptz)::bigint AS exc_overdue,
          COUNT(*) FILTER (WHERE status = 'resolved' AND verification_status = 'pending')::bigint AS exc_awaiting_verif,
          COALESCE(BOOL_OR(is_synthetic), false) AS exc_has_synthetic,
          COALESCE(BOOL_OR(NOT is_synthetic), false) AS exc_has_live
        FROM tenant.exception
        WHERE municipality_id = ${tx.tenantId}::uuid
          AND (${deptFilter}::text IS NULL OR department = ${deptFilter}::text)
          AND (${entityFilter}::text IS NULL OR municipal_entity = ${entityFilter}::text)
          AND (${periodStart}::timestamptz IS NULL OR detected_at >= ${periodStart}::timestamptz)
          AND (${periodEnd}::timestamptz IS NULL OR detected_at <= ${periodEnd}::timestamptz)
          AND (${syntheticFilter}::boolean IS NULL OR is_synthetic = ${syntheticFilter}::boolean)
      ),
      sla_agg AS (
        SELECT
          COUNT(*)::bigint AS sla_total,
          COUNT(*) FILTER (WHERE status = 'breached')::bigint AS sla_breached,
          COALESCE(BOOL_OR(is_synthetic), false) AS sla_has_synthetic,
          COALESCE(BOOL_OR(NOT is_synthetic), false) AS sla_has_live
        FROM tenant.sla_clock
        WHERE municipality_id = ${tx.tenantId}::uuid
          AND (${periodStart}::timestamptz IS NULL OR started_at >= ${periodStart}::timestamptz)
          AND (${periodEnd}::timestamptz IS NULL OR started_at <= ${periodEnd}::timestamptz)
          AND (${syntheticFilter}::boolean IS NULL OR is_synthetic = ${syntheticFilter}::boolean)
      ),
      esc_agg AS (
        SELECT
          COUNT(*) FILTER (WHERE status = 'triggered')::bigint AS esc_active,
          COUNT(*) FILTER (WHERE status = 'suppressed_outage_flood')::bigint AS esc_flood_suppressed
        FROM tenant.escalation
        WHERE municipality_id = ${tx.tenantId}::uuid
          AND (${periodStart}::timestamptz IS NULL OR triggered_at >= ${periodStart}::timestamptz)
          AND (${periodEnd}::timestamptz IS NULL OR triggered_at <= ${periodEnd}::timestamptz)
          AND (${syntheticFilter}::boolean IS NULL OR is_synthetic = ${syntheticFilter}::boolean)
      )
      SELECT *
      FROM sync_agg, rej_agg, recon_agg, exc_agg, sla_agg, esc_agg
    `;

    const kpi = kpiRows[0];
    const transactionsReceived = Number(kpi?.tx_received ?? 0n);
    const transactionsProcessed = Number(kpi?.tx_processed ?? 0n);
    const pendingTransactions = Number(kpi?.tx_pending ?? 0n);
    const rejectedRecords = Number(kpi?.open_rejected ?? 0n);

    const matchedTransactions = Number(kpi?.recon_matched ?? 0n);
    const missingTransactions = Number(kpi?.recon_missing ?? 0n);
    const potentialDuplicates = Number(kpi?.recon_duplicates ?? 0n);
    const staleTransactions = Number(kpi?.recon_stale ?? 0n);
    const statusMismatches = Number(kpi?.recon_status_mismatch ?? 0n);
    const pendingSynchronisation = Number(kpi?.recon_pending_sync ?? 0n);
    const insufficientDataCount = Number(kpi?.recon_insufficient ?? 0n);

    const reconDenominator =
      matchedTransactions + missingTransactions + potentialDuplicates + staleTransactions + statusMismatches;
    const reconciliationRatePct =
      reconDenominator > 0 ? Math.round((matchedTransactions / reconDenominator) * 10000) / 100 : null;

    const openExceptions = Number(kpi?.exc_open ?? 0n);
    const criticalExceptions = Number(kpi?.exc_critical ?? 0n);
    const overdueExceptions = Number(kpi?.exc_overdue ?? 0n);
    const awaitingVerificationExceptions = Number(kpi?.exc_awaiting_verif ?? 0n);

    const slaTotalClocks = Number(kpi?.sla_total ?? 0n);
    const slaBreachedClocks = Number(kpi?.sla_breached ?? 0n);
    const slaMetOrOnTrackClocks = Math.max(0, slaTotalClocks - slaBreachedClocks);
    const slaCompliancePct =
      slaTotalClocks > 0 ? Math.round((slaMetOrOnTrackClocks / slaTotalClocks) * 10000) / 100 : null;

    const activeEscalations = Number(kpi?.esc_active ?? 0n);
    const floodSuppressedEscalations = Number(kpi?.esc_flood_suppressed ?? 0n);

    const anySynthetic =
      syntheticConnectorCount > 0 || Boolean(kpi?.exc_has_synthetic) || Boolean(kpi?.sla_has_synthetic);
    const anyLive = liveConnectorCount > 0 || Boolean(kpi?.exc_has_live) || Boolean(kpi?.sla_has_live);

    const methodology: ControlTowerMetricMethodology[] = [
      {
        metricCode: 'connector_health',
        label: 'Connector Availability & Freshness',
        formula:
          'Effective health = failing if circuit_state=open or status=failing; late if freshness_lag_seconds > expected_freshness_minutes*60; else latest check status.',
        sourceTables: ['tenant.source_system', 'tenant.connector', 'tenant.integration_health_check'],
        caveat: 'Scoped strictly to authorised municipality connectors via Layer-3 CASL & forced RLS.',
      },
      {
        metricCode: 'ingestion_throughput_and_rejects',
        label: 'Transaction Pipeline & Silver Rejects',
        formula:
          'Received = SUM(records_received); Processed = SUM(records_stored); Pending = SUM(GREATEST(1, records_received - records_stored)) for queued/running executions; Rejected = COUNT(tenant.rejected_record WHERE status=open).',
        sourceTables: ['tenant.sync_execution', 'tenant.rejected_record'],
        caveat:
          'Rejected records remain quarantined for authorised correction and controlled reprocessing; invalid records are never silently discarded (Phase 3 §14).',
      },
      {
        metricCode: 'reconciliation_rate_pct',
        label: 'Reconciliation Match Rate (%)',
        formula:
          '((matched + partially_matched) / (matched + partially_matched + unmatched + duplicates + stale + status_mismatch)) * 100; excludes pending_synchronisation and insufficient_data.',
        sourceTables: ['tenant.reconciliation_run', 'tenant.reconciliation_result'],
        caveat:
          'Returns null when zero final reconciled comparisons exist; in-flight grace-window records are never counted as missing.',
      },
      {
        metricCode: 'exception_backlog',
        label: 'Open, Critical & Overdue Exceptions',
        formula:
          'Open = count(status NOT IN (closed, false_positive, dismissed)); Overdue = open where investigation_deadline_at < NOW(); Awaiting Verification = resolved & verification_status=pending.',
        sourceTables: ['tenant.exception'],
        caveat:
          'Exceptions are operational indicators for review, never automated adverse actions (AGENTS.md C4).',
      },
      {
        metricCode: 'sla_compliance_pct',
        label: 'SLA Compliance (%)',
        formula:
          '(count(status <> breached) / total_clocks) * 100 across integration_processing, exception_resolution, and service_delivery clocks.',
        sourceTables: ['tenant.sla_clock', 'tenant.escalation'],
        caveat:
          'Seeded SLA policies are explicitly flagged is_demonstration_target=true until replaced by approved municipal service charters (AGENTS.md C9).',
      },
      {
        metricCode: 'escalation_flood_suppression',
        label: 'Active & Flood-Suppressed Escalations',
        formula:
          'Active = COUNT(status=triggered); Flood-Suppressed = COUNT(status=suppressed_outage_flood) consolidated when clustered alerts reach outage_cluster_threshold within outage_suppression_window_minutes.',
        sourceTables: ['tenant.escalation', 'tenant.escalation_policy'],
        caveat:
          'Prevents notification flooding during major municipal source outages while preserving full audit visibility (Phase 3 §20).',
      },
    ];

    return {
      generatedAt: now,
      dataOriginFilter: dataOrigin,
      containsSyntheticData: anySynthetic,
      containsLiveData: anyLive,
      registeredSourceSystems,
      activeConnectors,
      healthyConnectors,
      degradedConnectors,
      failedConnectors,
      lateConnectors,
      pausedConnectors,
      lastSuccessfulSyncAt,
      maxFreshnessLagSeconds,
      transactionsReceived,
      transactionsProcessed,
      rejectedRecords,
      pendingTransactions,
      reconciliationRatePct,
      matchedTransactions,
      missingTransactions,
      potentialDuplicates,
      staleTransactions,
      statusMismatches,
      pendingSynchronisation,
      insufficientDataCount,
      openExceptions,
      criticalExceptions,
      overdueExceptions,
      awaitingVerificationExceptions,
      slaTotalClocks,
      slaMetOrOnTrackClocks,
      slaBreachedClocks,
      slaCompliancePct,
      activeEscalations,
      floodSuppressedEscalations,
      syntheticConnectorCount,
      liveConnectorCount,
      connectors: snapshots,
      methodology,
    };
  }
}
