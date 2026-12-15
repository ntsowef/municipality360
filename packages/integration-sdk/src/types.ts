import type { SecretResolver } from './secrets.js';

export interface HttpRequestOptions {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export interface HttpResponseResult {
  status: number;
  headers: Headers;
  bodyText: string;
  url: string;
  latencyMs: number;
  attempts: number;
}

export interface ConnectorHttpClient {
  assertUrlAllowed(rawUrl: string): Promise<URL>;
  request(rawUrl: string, options?: HttpRequestOptions): Promise<HttpResponseResult>;
}

export const CONNECTOR_TYPES = [
  'rest_api',
  'graphql',
  'webhook',
  'csv_file',
  'excel_file',
  'json_file',
  'sftp',
  'simulated_crm',
  'simulated_fsm',
  'simulated_billing',
  'simulated_metering',
  'soap',
  'xml_file',
  'sap_odata',
  'arcgis_rest',
  'ogc_wfs',
  'mqtt',
  'enterprise_messaging',
] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

export const DATA_FORMATS = ['json', 'csv', 'ndjson', 'xlsx', 'xml', 'geojson'] as const;
export type DataFormat = (typeof DATA_FORMATS)[number];

export const CONNECTOR_AUTH_TYPES = [
  'none',
  'api_key',
  'bearer_token',
  'basic',
  'oauth2_client_credentials',
  'custom_header',
  'hmac_webhook',
  'mtls',
  'sftp_key',
] as const;
export type ConnectorAuthType = (typeof CONNECTOR_AUTH_TYPES)[number];

export interface ConnectorCapabilities {
  supportsIncrementalSync: boolean;
  supportsSchemaDiscovery: boolean;
  supportsPagination: boolean;
  supportsReplay: boolean;
  supportsPushWebhook: boolean;
  readOnly: true;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface ConnectionResult {
  connected: boolean;
  status: 'healthy' | 'degraded' | 'failing';
  latencyMs: number;
  httpStatus?: number;
  message: string;
  checkedAt: string;
  details?: Record<string, unknown>;
}

export type InferredFieldType =
  'string' | 'number' | 'boolean' | 'datetime' | 'object' | 'array' | 'null' | 'mixed';

export interface SchemaFieldDefinition {
  name: string;
  type: InferredFieldType;
  required: boolean;
  nullable: boolean;
  sampleValues?: readonly (string | number | boolean)[];
}

export interface SourceSchema {
  entityName: string;
  schemaHash: string;
  discoveredAt: string;
  fields: SchemaFieldDefinition[];
  sampleRecordCount: number;
}

export interface SyncCheckpointState {
  cursor?: string | null;
  watermarkTimestamp?: string | null;
  etag?: string | null;
  lastPage?: number | null;
  lastSchemaHash?: string | null;
  lastBatchChecksum?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SourceRecord {
  externalId: string;
  entityType: string;
  sourceTimestamp?: string | null;
  payload: Record<string, unknown>;
  isSynthetic: boolean;
}

export interface SourceRecordBatch {
  batchIndex: number;
  deliveryId: string;
  records: SourceRecord[];
  checksumSha256: string;
  byteSize: number;
  schemaHash: string;
  checkpoint?: SyncCheckpointState;
  hasMore: boolean;
  metadata?: Record<string, unknown>;
}

export interface ConnectorContext<TConfig = Record<string, unknown>> {
  tenantId: string;
  municipalityCode?: string;
  connectorId: string;
  connectorCode: string;
  sourceSystemCode: string;
  correlationId: string;
  config: TConfig;
  secrets: SecretResolver;
  http: ConnectorHttpClient;
  signal?: AbortSignal;
}

/**
 * Standard read-only Municipal360 connector interface (Phase 3 M360 Connect, ADR-0023).
 * Adapters never write directly to PostgreSQL; orchestrators handle Bronze persistence,
 * checkpointing, RLS isolation, audit logging, and idempotency uniformly.
 */
export interface MunicipalConnector<TConfig = Record<string, unknown>> {
  readonly connectorType: ConnectorType;
  readonly supportedFormats: readonly DataFormat[];
  readonly capabilities: ConnectorCapabilities;

  validateConfiguration(context: ConnectorContext<TConfig>): Promise<ValidationResult>;

  testConnection(context: ConnectorContext<TConfig>): Promise<ConnectionResult>;

  discoverSchema(context: ConnectorContext<TConfig>): Promise<SourceSchema>;

  fetchRecords(
    context: ConnectorContext<TConfig>,
    checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch>;
}

// ---------------------------------------------------------------------------
// Typed Extension Interfaces for Sprint 2+ & Specialised Enterprise Protocols
// ---------------------------------------------------------------------------

export interface GraphQlConnectorConfig {
  endpointUrl: string;
  allowedHosts: string[];
  persistedQueryDocument: string;
  variables?: Record<string, unknown>;
  recordsPath: string;
  cursorPath?: string;
  pageSize?: number;
  authType?: ConnectorAuthType;
  secretRef?: string;
}
export type GraphQlConnectorInterface = MunicipalConnector<GraphQlConnectorConfig>;

export interface ExcelConnectorConfig {
  sheetName?: string;
  headerRow?: number;
  range?: string;
  idField: string;
  updatedAtField?: string;
  batchSize?: number;
  contentBase64?: string;
}
export type ExcelConnectorInterface = MunicipalConnector<ExcelConnectorConfig>;

export interface SftpConnectorConfig {
  host: string;
  port: number;
  username: string;
  allowedHosts: string[];
  remoteDirectory: string;
  filePattern: string;
  secretRef: string;
  format: 'csv' | 'json' | 'xml';
  archiveDirectory?: string;
  acknowledgeOnSuccess?: boolean;
}
export interface SftpConnectorInterface extends MunicipalConnector<SftpConnectorConfig> {
  acknowledgeFile?(context: ConnectorContext<SftpConnectorConfig>, remotePath: string): Promise<void>;
}

export interface SoapConnectorConfig {
  wsdlUrl: string;
  endpointUrl: string;
  allowedHosts: string[];
  operationName: string;
  soapVersion: '1.1' | '1.2';
  secretRef?: string;
}
export type SoapConnectorInterface = MunicipalConnector<SoapConnectorConfig>;

export interface XmlConnectorConfig {
  recordElementPath: string;
  idField: string;
  /** External XML entities (XXE) must remain disabled at all times. */
  disableExternalEntities: true;
  batchSize?: number;
  content?: string;
}
export type XmlConnectorInterface = MunicipalConnector<XmlConnectorConfig>;

export interface SapOdataConnectorConfig {
  serviceRootUrl: string;
  entitySet: string;
  allowedHosts: string[];
  odataVersion: 'v2' | 'v4';
  selectFields?: string[];
  filterExpression?: string;
  authType: 'oauth2_client_credentials' | 'basic' | 'mtls';
  secretRef: string;
  readOnly: true;
}
export type SapOdataConnectorInterface = MunicipalConnector<SapOdataConnectorConfig>;

export interface ArcGisRestConnectorConfig {
  featureLayerUrl: string;
  allowedHosts: string[];
  outFields?: string[];
  whereClause?: string;
  outSr?: number;
  secretRef?: string;
}
export type ArcGisRestConnectorInterface = MunicipalConnector<ArcGisRestConnectorConfig>;

export interface OgcServiceConnectorConfig {
  serviceUrl: string;
  allowedHosts: string[];
  serviceType: 'WFS' | 'WMS';
  typeName: string;
  outputFormat?: string;
  srsName?: string;
}
export type OgcServiceConnectorInterface = MunicipalConnector<OgcServiceConnectorConfig>;

export interface MqttConnectorConfig {
  brokerUrl: string;
  allowedHosts: string[];
  topics: string[];
  qos: 0 | 1;
  secretRef?: string;
  readOnlySubscription: true;
}
export type MqttConnectorInterface = MunicipalConnector<MqttConnectorConfig>;

export interface EnterpriseMessagingConnectorConfig {
  protocol: 'amqp' | 'stomp' | 'vendor_esb';
  brokerUrl: string;
  allowedHosts: string[];
  queueOrTopic: string;
  secretRef: string;
  readOnlyConsumer: true;
}
export type EnterpriseMessagingConnectorInterface = MunicipalConnector<EnterpriseMessagingConnectorConfig>;
