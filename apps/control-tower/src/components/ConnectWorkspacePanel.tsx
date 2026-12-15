'use client';

import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  BellRing,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Code2,
  Database,
  FileCode,
  FileSpreadsheet,
  FileUp,
  GitBranch,
  GitCompare,
  Layers,
  LayoutDashboard,
  Pause,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { ConnectCanonicalQualityPanel } from './ConnectCanonicalQualityPanel';
import { ConnectControlTowerReportsPanel } from './ConnectControlTowerReportsPanel';
import { ConnectReconciliationPanel } from './ConnectReconciliationPanel';
import { ConnectRulesExceptionsPanel } from './ConnectRulesExceptionsPanel';
import { ConnectSchemaMappingPanel } from './ConnectSchemaMappingPanel';
import { ConnectWorkflowSlaPanel } from './ConnectWorkflowSlaPanel';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ConnectConnectorsDocument,
  ConnectIntegrationEventsDocument,
  ConnectIntegrationHealthDocument,
  ConnectPauseSynchronizationDocument,
  ConnectRegisterConnectorDocument,
  ConnectRegisterSourceSystemDocument,
  ConnectResumeSynchronizationDocument,
  ConnectRetrySynchronizationDocument,
  ConnectSourceSystemsDocument,
  ConnectStartSynchronizationDocument,
  ConnectSyncExecutionsDocument,
  ConnectTestConnectorDocument,
  ConnectUpdateConnectorConfigurationDocument,
  type ConnectConnectorsQuery,
  type ConnectIntegrationEventsQuery,
  type ConnectIntegrationHealthQuery,
  type ConnectorAuthType,
  type ConnectorType,
  type ConnectSourceSystemsQuery,
  type ConnectSyncExecutionsQuery,
  type DataClassification,
  type SourceSystemCategory,
  type SourceSystemEnvironment,
  type SyncMode,
} from '@/lib/queries';

type HealthOverview = ConnectIntegrationHealthQuery['integrationHealth'];
type SourceSystemNode = ConnectSourceSystemsQuery['sourceSystems']['edges'][number]['node'];
type ConnectorNode = ConnectConnectorsQuery['connectors']['edges'][number]['node'];
type SyncExecutionNode = ConnectSyncExecutionsQuery['syncExecutions']['edges'][number]['node'];
type IntegrationEventNode = ConnectIntegrationEventsQuery['integrationEvents']['edges'][number]['node'];

const SOURCE_CATEGORIES: { value: SourceSystemCategory; label: string }[] = [
  { value: 'crm', label: 'CRM' },
  { value: 'field_service', label: 'Field Service Management' },
  { value: 'asset_management', label: 'Asset Management' },
  { value: 'billing', label: 'Billing' },
  { value: 'metering', label: 'Metering' },
  { value: 'erp', label: 'ERP' },
  { value: 'gis', label: 'GIS' },
  { value: 'fleet_management', label: 'Fleet Management' },
  { value: 'document_management', label: 'Document Management' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'financial_management', label: 'Financial Management' },
  { value: 'iot', label: 'IoT' },
  { value: 'external_public_data', label: 'External Public Data' },
];

const CONNECTOR_TYPES: { value: ConnectorType; label: string }[] = [
  { value: 'rest_api', label: 'REST API' },
  { value: 'webhook', label: 'Webhook Receiver' },
  { value: 'csv_file', label: 'CSV File Ingestion' },
  { value: 'json_file', label: 'JSON / NDJSON File Ingestion' },
  { value: 'simulated_crm', label: 'Simulated Municipal CRM' },
  { value: 'simulated_fsm', label: 'Simulated Municipal FSM' },
  { value: 'graphql', label: 'GraphQL API (Read-Only)' },
  { value: 'excel_file', label: 'Excel (.xlsx) File Ingestion' },
  { value: 'sftp', label: 'SFTP Batch Drop' },
];

function restBaseFromGraphql(apiUrl: string): string {
  return apiUrl.replace(/\/graphql\/?$/, '');
}

function healthBadgeClass(status: string): string {
  switch (status) {
    case 'healthy':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'degraded':
    case 'late':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'failing':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'completed':
    case 'active':
    case 'landed':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'simulated':
    case 'configured':
    case 'queued':
    case 'running':
    case 'partial':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'paused':
    case 'duplicate_ignored':
    case 'maintenance':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'failed':
    case 'failing':
    case 'rejected':
    case 'retired':
      return 'bg-red-50 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function formatLag(seconds: number | null | undefined): string {
  if (seconds == null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export interface ConnectWorkspacePanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  licensedFeatures: readonly string[];
  fetchImpl?: typeof fetch;
}

export function ConnectWorkspacePanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  licensedFeatures,
  fetchImpl,
}: ConnectWorkspacePanelProps) {
  const [subTab, setSubTab] = useState<
    | 'health'
    | 'control_tower'
    | 'sources'
    | 'connectors'
    | 'history'
    | 'schemas'
    | 'mappings'
    | 'canonical'
    | 'quality'
    | 'reconciliation'
    | 'rules'
    | 'exceptions'
    | 'workflows'
    | 'sla'
    | 'escalations'
    | 'reports'
  >('health');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [health, setHealth] = useState<HealthOverview | null>(null);
  const [sourceSystems, setSourceSystems] = useState<SourceSystemNode[]>([]);
  const [connectors, setConnectors] = useState<ConnectorNode[]>([]);
  const [executions, setExecutions] = useState<SyncExecutionNode[]>([]);
  const [events, setEvents] = useState<IntegrationEventNode[]>([]);

  // Filters
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceCategoryFilter, setSourceCategoryFilter] = useState<SourceSystemCategory | ''>('');
  const [connectorSourceFilter, setConnectorSourceFilter] = useState<string>('');
  const [executionConnectorFilter, setExecutionConnectorFilter] = useState<string>('');

  // Register Source System form state
  const [showRegisterSource, setShowRegisterSource] = useState(false);
  const [srcCode, setSrcCode] = useState('');
  const [srcName, setSrcName] = useState('');
  const [srcCategory, setSrcCategory] = useState<SourceSystemCategory>('crm');
  const [srcVendor, setSrcVendor] = useState('Municipal360 Synthetic');
  const [srcDepartment, setSrcDepartment] = useState('Customer Care');
  const [srcEnvironment, setSrcEnvironment] = useState<SourceSystemEnvironment>('simulated');
  const [srcClassification, setSrcClassification] = useState<DataClassification>('internal');
  const [srcDomains, setSrcDomains] = useState('service_requests');
  const [srcMethods, setSrcMethods] = useState('rest_api,webhook');
  const [srcBusinessOwner, setSrcBusinessOwner] = useState('');
  const [srcTechnicalOwner, setSrcTechnicalOwner] = useState('');

  // Register Connector form state
  const [showRegisterConnector, setShowRegisterConnector] = useState(false);
  const [connSourceId, setConnSourceId] = useState('');
  const [connCode, setConnCode] = useState('');
  const [connName, setConnName] = useState('');
  const [connType, setConnType] = useState<ConnectorType>('simulated_crm');
  const [connTargetEntity, setConnTargetEntity] = useState('service_request');
  const [connFreshnessMin, setConnFreshnessMin] = useState(60);
  const [connAllowedHosts, setConnAllowedHosts] = useState('');
  const [connConfigJsonText, setConnConfigJsonText] = useState(
    '{\n  "metroCode": "NMA",\n  "recordCount": 25,\n  "batchSize": 25\n}',
  );
  const [connAuthType, setConnAuthType] = useState<ConnectorAuthType>('none');
  const [connSecretRef, setConnSecretRef] = useState('');
  const [connCron, setConnCron] = useState('0 */6 * * *');
  const [connScheduleEnabled, setConnScheduleEnabled] = useState(false);

  // Quick Config Update modal/inline state
  const [editingConnector, setEditingConnector] = useState<ConnectorNode | null>(null);
  const [editConfigJsonText, setEditConfigJsonText] = useState('');
  const [editAllowedHosts, setEditAllowedHosts] = useState('');
  const [editFreshnessMin, setEditFreshnessMin] = useState(60);

  // CSV / JSON / NDJSON File Ingestion form state
  const [ingestConnectorCode, setIngestConnectorCode] = useState('');
  const [ingestFormat, setIngestFormat] = useState<'csv' | 'json' | 'ndjson'>('csv');
  const [ingestFilename, setIngestFilename] = useState('synthetic-requests.csv');
  const [ingestContent, setIngestContent] = useState(
    'ticket_no,department,priority,created_on,is_synthetic\nSYN-UI-001,Water,HIGH,2026-12-14T08:00:00Z,true\nSYN-UI-002,Energy,MEDIUM,2026-12-14T08:15:00Z,true',
  );
  const [ingestIdempotencyKey, setIngestIdempotencyKey] = useState('');

  const hasHealthFeature = licensedFeatures.includes('connect.connector_health');
  const hasPipelineFeature = licensedFeatures.includes('connect.ingestion_pipelines');
  const canManage = permissions.includes('connect:manage') && hasPipelineFeature;
  const canSync = permissions.includes('connect:sync') && hasPipelineFeature;

  const loadAll = useCallback(
    async (preserveFeedback = false) => {
      setLoading(true);
      if (!preserveFeedback) setFeedback(null);
      try {
        const [healthRes, srcRes, connRes, execRes, evRes] = await Promise.all([
          hasHealthFeature
            ? graphqlRequest({
                apiUrl,
                document: ConnectIntegrationHealthDocument,
                accessToken,
                tenantSlug,
                fetchImpl,
              })
            : Promise.resolve(null),
          graphqlRequest({
            apiUrl,
            document: ConnectSourceSystemsDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectConnectorsDocument,
            variables: { first: 50 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectSyncExecutionsDocument,
            variables: { first: 30 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
          graphqlRequest({
            apiUrl,
            document: ConnectIntegrationEventsDocument,
            variables: { first: 30 },
            accessToken,
            tenantSlug,
            fetchImpl,
          }),
        ]);

        if (healthRes) setHealth(healthRes.integrationHealth);
        const srcList = srcRes.sourceSystems.edges.map((e) => e.node);
        const connList = connRes.connectors.edges.map((e) => e.node);
        setSourceSystems(srcList);
        setConnectors(connList);
        setExecutions(execRes.syncExecutions.edges.map((e) => e.node));
        setEvents(evRes.integrationEvents.edges.map((e) => e.node));

        setConnSourceId((prev) => prev || (srcList[0]?.id ?? ''));
        const firstFileConn = connList.find(
          (c) => c.connectorType === 'csv_file' || c.connectorType === 'json_file',
        );
        if (firstFileConn) {
          setIngestConnectorCode((prev) => prev || firstFileConn.code);
        }
      } catch (err) {
        setFeedback({
          kind: 'error',
          message:
            err instanceof GraphqlClientError
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : 'Failed to load M360 Connect workspace.',
        });
      } finally {
        setLoading(false);
      }
    },
    [apiUrl, accessToken, tenantSlug, fetchImpl, hasHealthFeature],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return sourceSystems.filter((s) => {
      if (sourceCategoryFilter && s.category !== sourceCategoryFilter) return false;
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.vendor.toLowerCase().includes(q) ||
        (s.department ?? '').toLowerCase().includes(q)
      );
    });
  }, [sourceSystems, sourceSearch, sourceCategoryFilter]);

  const filteredConnectors = useMemo(() => {
    if (!connectorSourceFilter) return connectors;
    return connectors.filter((c) => c.sourceSystemId === connectorSourceFilter);
  }, [connectors, connectorSourceFilter]);

  const filteredExecutions = useMemo(() => {
    if (!executionConnectorFilter) return executions;
    return executions.filter((e) => e.connectorId === executionConnectorFilter);
  }, [executions, executionConnectorFilter]);

  const fileConnectors = useMemo(
    () => connectors.filter((c) => c.connectorType === 'csv_file' || c.connectorType === 'json_file'),
    [connectors],
  );

  const connectorNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of connectors) map.set(c.id, `${c.name} (${c.code})`);
    return map;
  }, [connectors]);

  const handleTestConnector = async (connectorId: string, connectorCode: string) => {
    setBusyKey(`test:${connectorId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectTestConnectorDocument,
        variables: { connectorId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      const r = res.testConnector;
      setFeedback({
        kind: r.connected ? 'ok' : 'error',
        message: `Connection test [${connectorCode}]: ${r.status.toUpperCase()} (${r.latencyMs} ms) — ${r.message}`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Connection test failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleStartSync = async (
    connectorId: string,
    connectorCode: string,
    syncMode: SyncMode = 'incremental',
  ) => {
    setBusyKey(`sync:${connectorId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectStartSynchronizationDocument,
        variables: { input: { connectorId, syncMode } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued ${syncMode} synchronisation for "${connectorCode}" (Execution ${res.startSynchronization.id.slice(0, 8)}…).`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to start synchronisation.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePause = async (connectorId: string, connectorCode: string, isPaused: boolean) => {
    setBusyKey(`toggle:${connectorId}`);
    setFeedback(null);
    try {
      if (isPaused) {
        await graphqlRequest({
          apiUrl,
          document: ConnectResumeSynchronizationDocument,
          variables: { connectorId },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setFeedback({ kind: 'ok', message: `Resumed connector "${connectorCode}".` });
      } else {
        await graphqlRequest({
          apiUrl,
          document: ConnectPauseSynchronizationDocument,
          variables: { connectorId },
          accessToken,
          tenantSlug,
          fetchImpl,
        });
        setFeedback({ kind: 'ok', message: `Paused connector "${connectorCode}".` });
      }
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to update connector state.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRetryExecution = async (executionId: string) => {
    setBusyKey(`retry:${executionId}`);
    setFeedback(null);
    try {
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectRetrySynchronizationDocument,
        variables: { executionId },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Queued controlled replay execution ${res.retrySynchronization.id.slice(0, 8)}… (attempt #${res.retrySynchronization.attemptNumber}).`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to replay synchronisation.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegisterSource = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusyKey('register-source');
    setFeedback(null);
    try {
      const authoritativeDomains = srcDomains
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      const integrationMethods = srcMethods
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectRegisterSourceSystemDocument,
        variables: {
          input: {
            code: srcCode.trim(),
            name: srcName.trim(),
            category: srcCategory,
            vendor: srcVendor.trim(),
            department: srcDepartment.trim() || null,
            environment: srcEnvironment,
            dataClassification: srcClassification,
            operationalStatus: srcEnvironment === 'simulated' ? 'simulated' : 'onboarding',
            authoritativeDomains,
            integrationMethods,
            businessOwner: srcBusinessOwner.trim() || null,
            technicalOwner: srcTechnicalOwner.trim() || null,
            isSynthetic: srcEnvironment === 'simulated',
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Registered read-only source system "${res.registerSourceSystem.name}" (${res.registerSourceSystem.code}).`,
      });
      setSrcCode('');
      setSrcName('');
      setShowRegisterSource(false);
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to register source system.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegisterConnector = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setBusyKey('register-connector');
    setFeedback(null);
    try {
      const parsedConfig = JSON.parse(connConfigJsonText) as Record<string, unknown>;
      const allowedHosts = connAllowedHosts
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectRegisterConnectorDocument,
        variables: {
          input: {
            sourceSystemId: connSourceId,
            code: connCode.trim(),
            name: connName.trim(),
            connectorType: connType,
            status: connType.startsWith('simulated_') ? 'simulated' : 'configured',
            dataFormat: connType === 'csv_file' ? 'csv' : 'json',
            targetEntity: connTargetEntity.trim(),
            expectedFreshnessMinutes: connFreshnessMin,
            configJson: parsedConfig,
            allowedHosts,
            credential:
              connAuthType !== 'none' && connSecretRef.trim()
                ? { authType: connAuthType, secretRef: connSecretRef.trim() }
                : null,
            schedule: connCron.trim()
              ? {
                  cronExpression: connCron.trim(),
                  timezone: 'Africa/Johannesburg',
                  syncMode: 'incremental',
                  enabled: connScheduleEnabled,
                }
              : null,
            isSynthetic: connType.startsWith('simulated_'),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Registered connector "${res.registerConnector.name}" (${res.registerConnector.code}).`,
      });
      setConnCode('');
      setConnName('');
      setShowRegisterConnector(false);
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Invalid connector configuration.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateConfig = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!editingConnector) return;
    setBusyKey(`update:${editingConnector.id}`);
    setFeedback(null);
    try {
      const parsedConfig = JSON.parse(editConfigJsonText) as Record<string, unknown>;
      const allowedHosts = editAllowedHosts
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      const res = await graphqlRequest({
        apiUrl,
        document: ConnectUpdateConnectorConfigurationDocument,
        variables: {
          input: {
            connectorId: editingConnector.id,
            expectedVersion: editingConnector.version,
            expectedFreshnessMinutes: editFreshnessMin,
            configJson: parsedConfig,
            allowedHosts,
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({
        kind: 'ok',
        message: `Updated "${res.updateConnectorConfiguration.code}" to config v${res.updateConnectorConfiguration.activeConfiguration?.version ?? res.updateConnectorConfiguration.version}.`,
      });
      setEditingConnector(null);
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Failed to update connector configuration.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleFileIngest = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!ingestConnectorCode) {
      setFeedback({ kind: 'error', message: 'Select a CSV or JSON file connector first.' });
      return;
    }
    setBusyKey('file-ingest');
    setFeedback(null);
    try {
      const doFetch = fetchImpl ?? fetch;
      const base = restBaseFromGraphql(apiUrl);
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
        'x-m360-tenant': tenantSlug,
      };
      if (ingestIdempotencyKey.trim()) {
        headers['idempotency-key'] = ingestIdempotencyKey.trim();
      }
      const response = await doFetch(`${base}/api/v1/connect/ingest/file`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          connectorCode: ingestConnectorCode,
          format: ingestFormat,
          filename: ingestFilename.trim() || `upload.${ingestFormat}`,
          content: ingestContent,
        }),
      });
      const payload = (await response.json()) as {
        executionId?: string;
        status?: string;
        duplicate?: boolean;
        recordsReceived?: number;
        recordsStored?: number;
        schemaDriftDetected?: boolean;
        bronzeObjectKeys?: string[];
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? `File ingestion failed (HTTP ${response.status}).`);
      }
      setFeedback({
        kind: 'ok',
        message: payload.duplicate
          ? `Idempotent replay: file already ingested in execution ${payload.executionId?.slice(0, 8) ?? '—'} (0 duplicate rows stored).`
          : `Ingested ${payload.recordsReceived ?? 0} ${ingestFormat.toUpperCase()} record(s) into Bronze storage (${payload.bronzeObjectKeys?.length ?? 0} object(s))${payload.schemaDriftDetected ? ' — SCHEMA DRIFT DETECTED' : ''}.`,
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'File ingestion failed.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Plug className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h3 className="text-lg font-semibold text-slate-900">M360 Connect — Integration Foundation</h3>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800">
                Read-Only Assurance Mode
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Tenant-isolated municipal source system registry, reusable connector SDK (REST, Webhook,
              CSV/JSON, Simulated CRM &amp; FSM), Bronze ingestion manifests, and integration health
              monitoring. Raw secrets are never stored or displayed.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void loadAll();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh Connect
          </button>
        </div>

        <div
          role="tablist"
          aria-label="M360 Connect sections"
          className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4"
        >
          {(
            [
              { id: 'health', label: 'Health & Overview', icon: Activity },
              { id: 'control_tower', label: 'Control Tower', icon: LayoutDashboard },
              { id: 'sources', label: `Source Systems (${sourceSystems.length})`, icon: Server },
              { id: 'connectors', label: `Connectors & Config (${connectors.length})`, icon: Plug },
              { id: 'history', label: `Sync History & File Ingest (${executions.length})`, icon: Database },
              { id: 'schemas', label: 'Schema Registry', icon: FileCode },
              { id: 'mappings', label: 'Data Mapping & Preview', icon: Code2 },
              { id: 'canonical', label: 'Canonical Silver', icon: Layers },
              { id: 'quality', label: 'Data Quality & Rejects', icon: ShieldCheck },
              { id: 'reconciliation', label: 'Reconciliation', icon: GitCompare },
              { id: 'rules', label: 'Business Rules', icon: BookOpenCheck },
              { id: 'exceptions', label: 'Exceptions', icon: AlertOctagon },
              { id: 'workflows', label: 'Workflows', icon: GitBranch },
              { id: 'sla', label: 'SLA Monitoring', icon: Clock },
              { id: 'escalations', label: 'Escalations', icon: BellRing },
              { id: 'reports', label: 'Reports & Audit', icon: FileSpreadsheet },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={subTab === tab.id}
                onClick={() => {
                  setSubTab(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  subTab === tab.id
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-4 flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
              feedback.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {feedback.kind === 'error' ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
        ) : null}
      </section>

      {/* SUB-TAB 1: INTEGRATION HEALTH & OVERVIEW */}
      {subTab === 'health' ? (
        <section className="space-y-4">
          {health ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Source Systems / Connectors
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {health.totalSourceSystems} <span className="text-sm font-normal text-slate-500">/</span>{' '}
                    {health.totalConnectors}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {health.syntheticConnectors} synthetic · {health.liveConnectors} live ·{' '}
                    {health.activeConnectors} active
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Connector Health
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-emerald-700">
                    {health.healthyConnectors} healthy
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {health.degradedConnectors} degraded · {health.failingConnectors} failing ·{' '}
                    {health.lateConnectors} late · {health.pausedConnectors} paused
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Executions (Last 24h)
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">{health.executionsLast24h}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {health.failedExecutionsLast24h} failed in last 24 hours
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Records Ingested (24h)
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900">
                    {health.recordsReceivedLast24h.toLocaleString('en-ZA')}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {health.recordsRejectedLast24h.toLocaleString('en-ZA')} rejected
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">
                      Connector Health &amp; Freshness Matrix
                    </h4>
                    <p className="text-xs text-slate-500">
                      Methodology: Effective status is computed as <span className="font-mono">late</span>{' '}
                      when{' '}
                      <span className="font-mono">
                        now − lastSuccessfulSyncAt &gt; expectedFreshnessMinutes × 60
                      </span>
                      ; circuit breaker opens automatically after consecutive failures reach threshold.
                    </p>
                  </div>
                </div>

                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Connector</th>
                        <th className="py-2 pr-3">Source System</th>
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3">Health</th>
                        <th className="py-2 pr-3">Circuit</th>
                        <th className="py-2 pr-3">Freshness Lag</th>
                        <th className="py-2 pr-3">Last Success (SAST)</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {health.connectors.map((c) => {
                        const isPaused = c.connectorStatus === 'paused';
                        return (
                          <tr key={c.connectorId} className="align-top">
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-slate-900">{c.connectorName}</div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                <span className="font-mono">{c.connectorCode}</span>
                                {c.isSynthetic ? (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                                    Synthetic
                                  </span>
                                ) : (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-900">
                                    Live
                                  </span>
                                )}
                                {c.schemaDriftDetected ? (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                    Schema Drift
                                  </span>
                                ) : null}
                              </div>
                              {c.lastMessage ? (
                                <div
                                  className="mt-0.5 max-w-xs truncate text-[11px] text-slate-500"
                                  title={c.lastMessage}
                                >
                                  {c.lastMessage}
                                </div>
                              ) : null}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-700">
                              <div>{c.sourceSystemName}</div>
                              <div className="text-[11px] text-slate-500">
                                {c.department ?? c.sourceSystemCode}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                              {c.connectorType}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium capitalize ${healthBadgeClass(c.effectiveHealthStatus)}`}
                              >
                                {c.effectiveHealthStatus}
                              </span>
                              {c.consecutiveFailures > 0 ? (
                                <div className="mt-0.5 text-[10px] text-red-700">
                                  {c.consecutiveFailures} consecutive failure(s)
                                </div>
                              ) : null}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                              {c.circuitState}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-700">
                              {formatLag(c.freshnessLagSeconds)}
                              <div className="text-[10px] text-slate-400">
                                SLA {c.expectedFreshnessMinutes}m
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {formatJohannesburg(c.lastSuccessfulSyncAt)}
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="inline-flex flex-wrap justify-end gap-1.5">
                                {canSync ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busyKey === `test:${c.connectorId}`}
                                      onClick={() => {
                                        void handleTestConnector(c.connectorId, c.connectorCode);
                                      }}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                    >
                                      Test
                                    </button>
                                    {c.connectorType !== 'webhook' ? (
                                      <button
                                        type="button"
                                        disabled={busyKey === `sync:${c.connectorId}` || isPaused}
                                        onClick={() => {
                                          void handleStartSync(c.connectorId, c.connectorCode, 'incremental');
                                        }}
                                        className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                                      >
                                        <Play className="h-3 w-3" aria-hidden="true" />
                                        Sync
                                      </button>
                                    ) : null}
                                  </>
                                ) : null}
                                {canManage ? (
                                  <button
                                    type="button"
                                    disabled={busyKey === `toggle:${c.connectorId}`}
                                    onClick={() => {
                                      void handleTogglePause(c.connectorId, c.connectorCode, isPaused);
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                  >
                                    {isPaused ? (
                                      <>
                                        <Play className="h-3 w-3" aria-hidden="true" /> Resume
                                      </>
                                    ) : (
                                      <>
                                        <Pause className="h-3 w-3" aria-hidden="true" /> Pause
                                      </>
                                    )}
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {health.connectors.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-slate-500">
                            No connectors configured yet for this tenant.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-600">
              {hasHealthFeature
                ? 'Loading integration health overview…'
                : 'Connector Health feature (connect.connector_health) is not enabled for this tenant.'}
            </div>
          )}
        </section>
      ) : null}

      {/* SUB-TAB 2: SOURCE SYSTEMS REGISTRY */}
      {subTab === 'sources' ? (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={sourceSearch}
                  onChange={(e) => {
                    setSourceSearch(e.target.value);
                  }}
                  placeholder="Search source systems…"
                  aria-label="Search source systems"
                  className="rounded-md border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter by source system category"
                value={sourceCategoryFilter}
                onChange={(e) => {
                  setSourceCategoryFilter(e.target.value as SourceSystemCategory | '');
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
              >
                <option value="">All 13 Categories</option>
                {SOURCE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            {canManage ? (
              <button
                type="button"
                onClick={() => {
                  setShowRegisterSource((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showRegisterSource ? 'Close Form' : 'Register Source System'}
              </button>
            ) : null}
          </div>

          {showRegisterSource && canManage ? (
            <form
              onSubmit={(e) => {
                void handleRegisterSource(e);
              }}
              className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3"
            >
              <div className="sm:col-span-2 lg:col-span-3">
                <h5 className="font-semibold text-slate-900">Register Municipal Source System (Read-Only)</h5>
                <p className="text-[11px] text-slate-600">
                  Municipal360 remains authoritative for exceptions, reconciliation results, rules, workflows,
                  and audit trails.
                </p>
              </div>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">System Code *</span>
                <input
                  required
                  value={srcCode}
                  onChange={(e) => {
                    setSrcCode(e.target.value);
                  }}
                  placeholder="e.g. synth-billing-v1"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">System Name *</span>
                <input
                  required
                  value={srcName}
                  onChange={(e) => {
                    setSrcName(e.target.value);
                  }}
                  placeholder="Simulated Municipal Billing"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Category *</span>
                <select
                  value={srcCategory}
                  onChange={(e) => {
                    setSrcCategory(e.target.value as SourceSystemCategory);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {SOURCE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Vendor *</span>
                <input
                  required
                  value={srcVendor}
                  onChange={(e) => {
                    setSrcVendor(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Department</span>
                <input
                  value={srcDepartment}
                  onChange={(e) => {
                    setSrcDepartment(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Environment</span>
                <select
                  value={srcEnvironment}
                  onChange={(e) => {
                    setSrcEnvironment(e.target.value as SourceSystemEnvironment);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="simulated">Simulated (Default)</option>
                  <option value="development">Development</option>
                  <option value="test">Test</option>
                  <option value="staging">Staging</option>
                  <option value="production">Production (Requires Auth Ref)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Data Classification</span>
                <select
                  value={srcClassification}
                  onChange={(e) => {
                    setSrcClassification(e.target.value as DataClassification);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="public">Public</option>
                  <option value="internal">Internal</option>
                  <option value="confidential">Confidential</option>
                  <option value="restricted_pii">Restricted (POPIA / PII)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Authoritative Domains (comma-separated) *</span>
                <input
                  required
                  value={srcDomains}
                  onChange={(e) => {
                    setSrcDomains(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Integration Methods (comma-separated) *</span>
                <input
                  required
                  value={srcMethods}
                  onChange={(e) => {
                    setSrcMethods(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Business Owner</span>
                <input
                  value={srcBusinessOwner}
                  onChange={(e) => {
                    setSrcBusinessOwner(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Technical Owner</span>
                <input
                  value={srcTechnicalOwner}
                  onChange={(e) => {
                    setSrcTechnicalOwner(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busyKey === 'register-source'}
                  className="w-full rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {busyKey === 'register-source' ? 'Registering…' : 'Save Source System'}
                </button>
              </div>
            </form>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 pr-3">System</th>
                  <th className="py-2 pr-3">Category &amp; Vendor</th>
                  <th className="py-2 pr-3">Org / Owners</th>
                  <th className="py-2 pr-3">Authoritative Domains</th>
                  <th className="py-2 pr-3">Governance</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSources.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{s.name}</div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="font-mono">{s.code}</span>
                        <span>· v{s.version}</span>
                        {s.isSynthetic ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                            Synthetic
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">
                      <div className="font-mono text-[11px] uppercase">{s.category}</div>
                      <div className="text-[11px] text-slate-500">
                        {s.vendor} {s.systemVersion ? `(${s.systemVersion})` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">
                      <div>{s.department ?? s.municipalEntity ?? '—'}</div>
                      <div className="text-[11px] text-slate-500">
                        {s.businessOwner ? `Biz: ${s.businessOwner}` : ''}
                        {s.technicalOwner ? ` · Tech: ${s.technicalOwner}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap gap-1">
                        {s.authoritativeDomains.map((d) => (
                          <span
                            key={d}
                            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                          >
                            {d}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        {s.readOnlyMode ? 'READ-ONLY' : 'WRITE'}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        {s.environment} · {s.dataClassification}
                      </div>
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium capitalize ${statusBadgeClass(s.operationalStatus)}`}
                      >
                        {s.operationalStatus}
                      </span>
                    </td>
                  </tr>
                ))}
                {filteredSources.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No source systems match the current filter.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* SUB-TAB 3: CONNECTORS & CONFIGURATION */}
      {subTab === 'connectors' ? (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <select
              aria-label="Filter connectors by source system"
              value={connectorSourceFilter}
              onChange={(e) => {
                setConnectorSourceFilter(e.target.value);
              }}
              className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
            >
              <option value="">All Source Systems</option>
              {sourceSystems.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
            {canManage ? (
              <button
                type="button"
                onClick={() => {
                  setShowRegisterConnector((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {showRegisterConnector ? 'Close Form' : 'Register Connector'}
              </button>
            ) : null}
          </div>

          {showRegisterConnector && canManage ? (
            <form
              onSubmit={(e) => {
                void handleRegisterConnector(e);
              }}
              className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3"
            >
              <div className="sm:col-span-2 lg:col-span-3">
                <h5 className="font-semibold text-slate-900">Register Connector (Secret Reference Only)</h5>
                <p className="text-[11px] text-slate-600">
                  Credentials must use symbolic references (e.g.{' '}
                  <span className="font-mono">env:M360_...</span> or{' '}
                  <span className="font-mono">vault:...</span>). Inline secrets or URLs are rejected.
                </p>
              </div>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Source System *</span>
                <select
                  required
                  value={connSourceId}
                  onChange={(e) => {
                    setConnSourceId(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {sourceSystems.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Connector Code *</span>
                <input
                  required
                  value={connCode}
                  onChange={(e) => {
                    setConnCode(e.target.value);
                  }}
                  placeholder="e.g. synth-crm-poll-2"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Connector Name *</span>
                <input
                  required
                  value={connName}
                  onChange={(e) => {
                    setConnName(e.target.value);
                  }}
                  placeholder="Simulated CRM Poll Connector"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Connector Type *</span>
                <select
                  value={connType}
                  onChange={(e) => {
                    setConnType(e.target.value as ConnectorType);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  {CONNECTOR_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Target Entity *</span>
                <input
                  required
                  value={connTargetEntity}
                  onChange={(e) => {
                    setConnTargetEntity(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Expected Freshness (min)</span>
                <input
                  type="number"
                  min={1}
                  max={43200}
                  value={connFreshnessMin}
                  onChange={(e) => {
                    setConnFreshnessMin(Number(e.target.value));
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Allowed Hosts (SSRF Allowlist)</span>
                <input
                  value={connAllowedHosts}
                  onChange={(e) => {
                    setConnAllowedHosts(e.target.value);
                  }}
                  placeholder="api.example.gov.za"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Auth Type</span>
                <select
                  value={connAuthType}
                  onChange={(e) => {
                    setConnAuthType(e.target.value as ConnectorAuthType);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                >
                  <option value="none">None</option>
                  <option value="api_key">API Key</option>
                  <option value="bearer_token">Bearer Token</option>
                  <option value="oauth2_client_credentials">OAuth2 Client Credentials</option>
                  <option value="hmac_webhook">HMAC-SHA256 Webhook</option>
                  <option value="basic">Basic Auth</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Secret Reference (never raw secret)</span>
                <input
                  value={connSecretRef}
                  onChange={(e) => {
                    setConnSecretRef(e.target.value);
                  }}
                  placeholder="env:M360_CONNECTOR_KEY"
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Cron Schedule (Africa/Johannesburg)</span>
                <input
                  value={connCron}
                  onChange={(e) => {
                    setConnCron(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="flex items-center gap-2 self-end pb-1.5">
                <input
                  type="checkbox"
                  checked={connScheduleEnabled}
                  onChange={(e) => {
                    setConnScheduleEnabled(e.target.checked);
                  }}
                />
                <span className="text-slate-700">Enable schedule on creation</span>
              </label>
              <label className="space-y-1 sm:col-span-2 lg:col-span-3">
                <span className="font-medium text-slate-700">Connector Configuration JSON *</span>
                <textarea
                  rows={4}
                  required
                  value={connConfigJsonText}
                  onChange={(e) => {
                    setConnConfigJsonText(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white p-2 font-mono text-[11px]"
                />
              </label>
              <div className="sm:col-span-2 lg:col-span-3">
                <button
                  type="submit"
                  disabled={busyKey === 'register-connector'}
                  className="rounded-md bg-slate-900 px-4 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {busyKey === 'register-connector' ? 'Validating & Saving…' : 'Save Connector'}
                </button>
              </div>
            </form>
          ) : null}

          {editingConnector && canManage ? (
            <form
              onSubmit={(e) => {
                void handleUpdateConfig(e);
              }}
              className="space-y-3 rounded-lg border border-sky-200 bg-sky-50/50 p-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h5 className="font-semibold text-slate-900">
                  Update Configuration: {editingConnector.name} (v{editingConnector.version})
                </h5>
                <button
                  type="button"
                  onClick={() => {
                    setEditingConnector(null);
                  }}
                  className="text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Allowed Hosts (comma-separated)</span>
                  <input
                    value={editAllowedHosts}
                    onChange={(e) => {
                      setEditAllowedHosts(e.target.value);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Expected Freshness (min)</span>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={editFreshnessMin}
                    onChange={(e) => {
                      setEditFreshnessMin(Number(e.target.value));
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Configuration JSON</span>
                <textarea
                  rows={5}
                  value={editConfigJsonText}
                  onChange={(e) => {
                    setEditConfigJsonText(e.target.value);
                  }}
                  className="w-full rounded border border-slate-300 bg-white p-2 font-mono text-[11px]"
                />
              </label>
              <button
                type="submit"
                disabled={busyKey === `update:${editingConnector.id}`}
                className="rounded-md bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Create New Config Version
              </button>
            </form>
          ) : null}

          <div className="space-y-3">
            {filteredConnectors.map((c) => (
              <div key={c.id} className="rounded-lg border border-slate-200 p-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{c.name}</span>
                      <span className="font-mono text-[11px] text-slate-500">{c.code}</span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-medium uppercase ${statusBadgeClass(c.status)}`}
                      >
                        {c.status}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
                        {c.connectorType} → {c.targetEntity}
                      </span>
                      {c.isSynthetic ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                          Synthetic
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Source: {c.sourceSystemName} ({c.sourceSystemCode}) · Freshness SLA{' '}
                      {c.expectedFreshnessMinutes}m · Circuit:{' '}
                      <span className="font-mono">{c.circuitState}</span>
                    </p>
                  </div>

                  {canManage ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingConnector(c);
                        setEditConfigJsonText(
                          JSON.stringify(c.activeConfiguration?.configJson ?? {}, null, 2),
                        );
                        setEditAllowedHosts((c.activeConfiguration?.allowedHosts ?? []).join(', '));
                        setEditFreshnessMin(c.expectedFreshnessMinutes);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Wrench className="h-3 w-3" aria-hidden="true" />
                      Edit Config
                    </button>
                  ) : null}
                </div>

                <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
                  <div>
                    <div className="font-medium text-slate-700">Active Configuration</div>
                    {c.activeConfiguration ? (
                      <div className="mt-0.5 space-y-0.5 text-[11px] text-slate-600">
                        <div>
                          Version v{c.activeConfiguration.version} · SHA{' '}
                          <span className="font-mono">
                            {c.activeConfiguration.configSha256.slice(0, 12)}…
                          </span>
                        </div>
                        <div>
                          Timeout {c.activeConfiguration.timeoutMs}ms · Retries{' '}
                          {c.activeConfiguration.maxRetries} · Rate {c.activeConfiguration.rateLimitPerMinute}
                          /m · CB threshold {c.activeConfiguration.circuitBreakerThreshold}
                        </div>
                        <div>
                          Allowlist:{' '}
                          <span className="font-mono">
                            {c.activeConfiguration.allowedHosts.length > 0
                              ? c.activeConfiguration.allowedHosts.join(', ')
                              : 'local / non-HTTP'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">No active configuration</div>
                    )}
                  </div>

                  <div>
                    <div className="font-medium text-slate-700">Credential Reference (Vault / Env)</div>
                    {c.activeCredentialRef ? (
                      <div className="mt-0.5 space-y-0.5 text-[11px] text-slate-600">
                        <div>
                          Auth: <span className="font-mono">{c.activeCredentialRef.authType}</span>
                        </div>
                        <div>
                          Ref:{' '}
                          <span className="font-mono text-emerald-800">
                            {c.activeCredentialRef.secretRef}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Symbolic reference only — never raw secret
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">No external credential required</div>
                    )}
                  </div>

                  <div>
                    <div className="font-medium text-slate-700">Schedule &amp; Checkpoint</div>
                    <div className="mt-0.5 space-y-0.5 text-[11px] text-slate-600">
                      <div>
                        Schedule:{' '}
                        {c.schedule ? (
                          <span className="font-mono">
                            {c.schedule.cronExpression} ({c.schedule.syncMode},{' '}
                            {c.schedule.enabled ? 'enabled' : 'disabled'})
                          </span>
                        ) : (
                          'Manual / Push'
                        )}
                      </div>
                      <div>
                        Watermark:{' '}
                        {c.checkpoint?.watermarkAt
                          ? formatJohannesburg(c.checkpoint.watermarkAt)
                          : 'Not synced yet'}
                      </div>
                      {c.checkpoint?.lastSchemaHash ? (
                        <div>
                          Schema Hash:{' '}
                          <span className="font-mono">{c.checkpoint.lastSchemaHash.slice(0, 12)}…</span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* SUB-TAB 4: SYNCHRONISATION HISTORY, BRONZE EVENTS & FILE INGESTION */}
      {subTab === 'history' ? (
        <div className="space-y-6">
          {canSync ? (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-2">
                <FileUp className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-slate-900">
                  CSV / JSON / NDJSON File Ingestion (Bronze Landing)
                </h4>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Submits a bounded CSV, JSON, or NDJSON batch to{' '}
                <span className="font-mono">POST /api/v1/connect/ingest/file</span> with SHA-256
                deduplication, schema fingerprinting, and tenant-scoped Bronze S3 storage.
              </p>

              <form
                onSubmit={(e) => {
                  void handleFileIngest(e);
                }}
                className="mt-4 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4"
              >
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">File Connector *</span>
                  <select
                    value={ingestConnectorCode}
                    onChange={(e) => {
                      setIngestConnectorCode(e.target.value);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">Select connector…</option>
                    {fileConnectors.map((c) => (
                      <option key={c.id} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Format *</span>
                  <select
                    value={ingestFormat}
                    onChange={(e) => {
                      setIngestFormat(e.target.value as 'csv' | 'json' | 'ndjson');
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="csv">CSV</option>
                    <option value="json">JSON</option>
                    <option value="ndjson">NDJSON</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Filename *</span>
                  <input
                    required
                    value={ingestFilename}
                    onChange={(e) => {
                      setIngestFilename(e.target.value);
                    }}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Idempotency Key (optional)</span>
                  <input
                    value={ingestIdempotencyKey}
                    onChange={(e) => {
                      setIngestIdempotencyKey(e.target.value);
                    }}
                    placeholder="Defaults to payload SHA-256"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                  />
                </label>
                <label className="space-y-1 sm:col-span-2 lg:col-span-4">
                  <span className="font-medium text-slate-700">
                    Payload Content (Synthetic / Approved Extract) *
                  </span>
                  <textarea
                    rows={4}
                    required
                    value={ingestContent}
                    onChange={(e) => {
                      setIngestContent(e.target.value);
                    }}
                    className="w-full rounded border border-slate-300 bg-white p-2 font-mono text-[11px]"
                  />
                </label>
                <div>
                  <button
                    type="submit"
                    disabled={busyKey === 'file-ingest' || !ingestConnectorCode}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
                  >
                    <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                    {busyKey === 'file-ingest' ? 'Ingesting…' : 'Ingest to Bronze'}
                  </button>
                </div>
              </form>
            </section>
          ) : null}

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-900">Synchronisation Execution History</h4>
              <select
                aria-label="Filter executions by connector"
                value={executionConnectorFilter}
                onChange={(e) => {
                  setExecutionConnectorFilter(e.target.value);
                }}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="">All Connectors</option>
                {connectors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Connector / Trigger</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Started (SAST)</th>
                    <th className="py-2 pr-3">Duration</th>
                    <th className="py-2 pr-3">Records</th>
                    <th className="py-2 pr-3">Bronze / Schema</th>
                    <th className="py-2 text-right">Replay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredExecutions.map((ex) => (
                    <tr key={ex.id} className="align-top">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">
                          {connectorNameById.get(ex.connectorId) ?? ex.connectorId.slice(0, 8)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ex.triggerType} · attempt #{ex.attemptNumber} ·{' '}
                          <span className="font-mono">{ex.correlationId.slice(0, 16)}</span>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium capitalize ${statusBadgeClass(ex.status)}`}
                        >
                          {ex.status}
                        </span>
                        {ex.errorCategory ? (
                          <div className="mt-0.5 text-[10px] text-red-700" title={ex.errorSummary ?? ''}>
                            {ex.errorCategory}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{formatJohannesburg(ex.startedAt, true)}</td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        {ex.durationMs != null ? `${ex.durationMs} ms` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">
                        <div>
                          {ex.recordsReceived} rx / {ex.recordsStored} stored
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {ex.batchesProcessed} batch(es) · {ex.recordsRejected} rejected
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                        <div>{ex.bronzeObjectKeys.length} Bronze object(s)</div>
                        {ex.schemaDriftDetected ? (
                          <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            Drift
                          </span>
                        ) : ex.schemaHash ? (
                          <span className="font-mono text-[10px] text-slate-400">
                            {ex.schemaHash.slice(0, 12)}…
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 text-right">
                        {canSync ? (
                          <button
                            type="button"
                            disabled={busyKey === `retry:${ex.id}`}
                            onClick={() => {
                              void handleRetryExecution(ex.id);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Retry
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {filteredExecutions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No synchronisation executions recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h4 className="text-sm font-semibold text-slate-900">
              Recent Bronze Integration Events (Manifests)
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Event Type / Delivery ID</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Records / Size</th>
                    <th className="py-2 pr-3">SHA-256 / Bronze Key</th>
                    <th className="py-2">Ingested (SAST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {events.map((ev) => (
                    <tr key={ev.id} className="align-top">
                      <td className="py-2 pr-3">
                        <div className="font-medium text-slate-900">{ev.eventType}</div>
                        <div className="font-mono text-[10px] text-slate-500">{ev.externalDeliveryId}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[10px] font-medium ${statusBadgeClass(ev.processingStatus)}`}
                        >
                          {ev.processingStatus}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {ev.recordCount} rec · {ev.byteSize} B
                      </td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-600">
                        <div>{ev.payloadSha256.slice(0, 16)}…</div>
                        <div className="max-w-xs truncate text-slate-400" title={ev.bronzeStorageKey}>
                          {ev.bronzeStorageKey}
                        </div>
                      </td>
                      <td className="py-2 text-slate-600">{formatJohannesburg(ev.ingestedAt, true)}</td>
                    </tr>
                  ))}
                  {events.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-slate-500">
                        No Bronze integration events recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* SUB-TAB 5 & 6: SCHEMA REGISTRY & DECLARATIVE DATA MAPPING */}
      {subTab === 'schemas' || subTab === 'mappings' ? (
        <ConnectSchemaMappingPanel
          mode={subTab}
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canManage={canManage}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* SUB-TAB 7 & 8: CANONICAL SILVER DATA & 8-DIMENSION DATA QUALITY */}
      {subTab === 'canonical' || subTab === 'quality' ? (
        <ConnectCanonicalQualityPanel
          mode={subTab}
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canSync={canSync}
          canManage={canManage}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* SUB-TAB 9: ENTERPRISE RECONCILIATION ENGINE (PHASE 3 SPRINT 3) */}
      {subTab === 'reconciliation' ? (
        <ConnectReconciliationPanel
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          sourceSystems={sourceSystems.map((s) => ({ id: s.id, code: s.code, name: s.name }))}
          canSync={canSync}
          canManage={canManage}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* SUB-TAB 10 & 11: DECLARATIVE BUSINESS RULES & EXCEPTION MANAGEMENT (PHASE 3 SPRINT 4) */}
      {subTab === 'rules' || subTab === 'exceptions' ? (
        <ConnectRulesExceptionsPanel
          mode={subTab}
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canSync={canSync}
          canManage={canManage}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* SUB-TAB 12, 13 & 14: WORKFLOWS, SLA MONITORING & ESCALATIONS (PHASE 3 SPRINT 5) */}
      {subTab === 'workflows' || subTab === 'sla' || subTab === 'escalations' ? (
        <ConnectWorkflowSlaPanel
          mode={subTab}
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          canSync={canSync}
          canManage={canManage}
          fetchImpl={fetchImpl}
        />
      ) : null}

      {/* SUB-TAB 15 & 16: INTEGRATION CONTROL TOWER & OPERATIONAL REPORTS/AUDIT (PHASE 3 SPRINT 6) */}
      {subTab === 'control_tower' || subTab === 'reports' ? (
        <ConnectControlTowerReportsPanel
          mode={subTab}
          apiUrl={apiUrl}
          accessToken={accessToken}
          tenantSlug={tenantSlug}
          sourceSystems={sourceSystems.map((s) => ({ id: s.id, code: s.code, name: s.name }))}
          fetchImpl={fetchImpl}
        />
      ) : null}
    </div>
  );
}
