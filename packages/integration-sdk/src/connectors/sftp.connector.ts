import { isBlockedIpOrHost, isHostAllowed } from '@m360/shared-types';
import { z } from 'zod';

import { ConnectorError } from '../errors.js';
import { computeSchemaHash, inferSchemaFromRecords } from '../resilience.js';
import { validateSecretReference } from '../secrets.js';
import type {
  ConnectionResult,
  ConnectorCapabilities,
  ConnectorContext,
  DataFormat,
  SftpConnectorConfig,
  SftpConnectorInterface,
  SourceRecordBatch,
  SourceSchema,
  SyncCheckpointState,
  ValidationResult,
} from '../types.js';
import { CsvFileConnector } from './csv-file.connector.js';
import { JsonFileConnector } from './json-file.connector.js';
import {
  Ssh2SftpTransport,
  type SftpRemoteFileEntry,
  type SftpTransport,
  type SftpTransportFactory,
} from './sftp-ssh2.transport.js';

export type { SftpRemoteFileEntry, SftpTransport, SftpTransportFactory };

function isSafeChrootPath(path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (path.includes('..') || path.includes('\\') || path.includes('\0')) return false;
  return /^\/[A-Za-z0-9._/-]*$/.test(path);
}

export const sftpConnectorConfigSchema = z.object({
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65_535).default(22),
  username: z.string().min(1).max(120),
  allowedHosts: z.array(z.string().min(1)).min(1),
  remoteDirectory: z
    .string()
    .min(1)
    .max(255)
    .refine(isSafeChrootPath, 'remoteDirectory must be an absolute chrooted path without traversal (..).'),
  filePattern: z.string().min(1).max(120).default('*.csv'),
  secretRef: z.string().min(2).max(200),
  format: z.enum(['csv', 'json', 'xml']).default('csv'),
  archiveDirectory: z
    .string()
    .min(1)
    .max(255)
    .refine(isSafeChrootPath, 'archiveDirectory must be an absolute path without traversal.')
    .optional(),
  acknowledgeOnSuccess: z.boolean().default(false),
  idField: z.string().min(1).max(80).default('id'),
  entityType: z.string().min(1).max(80).default('record'),
  batchSize: z.number().int().min(1).max(5_000).default(500),
  allowLocalHostForTests: z.boolean().default(false),
  isSynthetic: z.boolean().default(false),
});

function matchesGlob(filename: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(filename);
}

function joinRemotePath(dir: string, filename: string): string {
  const cleanDir = dir.endsWith('/') ? dir.slice(0, -1) : dir;
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    throw new ConnectorError('SSRF_BLOCKED', `Unsafe remote filename rejected: "${filename}".`, {
      retryable: false,
    });
  }
  return `${cleanDir}/${filename}`;
}

/**
 * Hardened SFTP Connector (Phase 3 Sprint 2) enforcing host allowlists, private-IP blocking,
 * strict chrooted remote directories, secret-reference-only credentials, and streaming CSV/JSON parsing.
 */
export class SftpConnector implements SftpConnectorInterface {
  readonly connectorType = 'sftp' as const;
  readonly supportedFormats: readonly DataFormat[] = ['csv', 'json', 'xml'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: true,
    supportsSchemaDiscovery: true,
    supportsPagination: false,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  private readonly csvConnector = new CsvFileConnector();
  private readonly jsonConnector = new JsonFileConnector();

  constructor(private readonly transportFactory: SftpTransportFactory = () => new Ssh2SftpTransport()) {}

  validateConfiguration(context: ConnectorContext<SftpConnectorConfig>): Promise<ValidationResult> {
    const issues: { path: string; message: string }[] = [];
    const parsed = sftpConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({ path: issue.path.join('.') || 'config', message: issue.message });
      }
      return Promise.resolve({ valid: false, issues });
    }

    const cfg = parsed.data;
    const secretCheck = validateSecretReference(cfg.secretRef);
    if (!secretCheck.valid) {
      issues.push({ path: 'secretRef', message: secretCheck.reason ?? 'Invalid secret reference.' });
    }

    if (!isHostAllowed(cfg.host, cfg.allowedHosts)) {
      issues.push({ path: 'host', message: `SFTP host "${cfg.host}" is not in allowedHosts.` });
    }
    if (!cfg.allowLocalHostForTests && isBlockedIpOrHost(cfg.host)) {
      issues.push({
        path: 'host',
        message: `SFTP host "${cfg.host}" is a blocked private/loopback address.`,
      });
    }
    if (cfg.acknowledgeOnSuccess && !cfg.archiveDirectory) {
      issues.push({
        path: 'archiveDirectory',
        message: 'archiveDirectory is required when acknowledgeOnSuccess=true.',
      });
    }

    return Promise.resolve({ valid: issues.length === 0, issues });
  }

  async testConnection(context: ConnectorContext<SftpConnectorConfig>): Promise<ConnectionResult> {
    const validation = await this.validateConfiguration(context);
    if (!validation.valid) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: 0,
        message: validation.issues.map((i) => `${i.path}: ${i.message}`).join('; '),
        checkedAt: new Date().toISOString(),
      };
    }

    const cfg = sftpConnectorConfigSchema.parse(context.config);
    const started = performance.now();
    const transport = this.transportFactory();
    try {
      const credential = await context.secrets.resolve(cfg.secretRef);
      if (!credential) {
        throw new ConnectorError(
          'AUTH_FAILED',
          `Secret reference "${cfg.secretRef}" could not be resolved.`,
          {
            retryable: false,
          },
        );
      }
      await transport.connect({ host: cfg.host, port: cfg.port, username: cfg.username, credential });
      const files = await transport.listFiles(cfg.remoteDirectory);
      const matched = files.filter((f) => matchesGlob(f.filename, cfg.filePattern));
      return {
        connected: true,
        status: 'healthy',
        latencyMs: Math.round(performance.now() - started),
        message: `SFTP connected to ${cfg.host}:${cfg.port}${cfg.remoteDirectory} (${matched.length} matching file(s)).`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: Math.round(performance.now() - started),
        message: err instanceof Error ? err.message : 'SFTP connection test failed.',
        checkedAt: new Date().toISOString(),
      };
    } finally {
      await transport.close();
    }
  }

  async discoverSchema(context: ConnectorContext<SftpConnectorConfig>): Promise<SourceSchema> {
    const cfg = sftpConnectorConfigSchema.parse(context.config);
    const sample: Record<string, unknown>[] = [];
    for await (const batch of this.fetchRecords(context)) {
      for (const rec of batch.records) {
        sample.push(rec.payload);
        if (sample.length >= 25) break;
      }
      if (sample.length >= 25) break;
    }
    return inferSchemaFromRecords(cfg.entityType, sample);
  }

  async *fetchRecords(
    context: ConnectorContext<SftpConnectorConfig>,
    checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    const cfg = sftpConnectorConfigSchema.parse(context.config);
    const validation = await this.validateConfiguration(context);
    if (!validation.valid) {
      throw new ConnectorError(
        'CONFIG_INVALID',
        validation.issues.map((i) => `${i.path}: ${i.message}`).join('; '),
        { retryable: false },
      );
    }

    const watermarkMs = checkpoint?.watermarkTimestamp ? Date.parse(checkpoint.watermarkTimestamp) : 0;
    const transport = this.transportFactory();
    const credential = await context.secrets.resolve(cfg.secretRef);
    if (!credential) {
      throw new ConnectorError('AUTH_FAILED', `Secret reference "${cfg.secretRef}" could not be resolved.`, {
        retryable: false,
      });
    }

    try {
      await transport.connect({ host: cfg.host, port: cfg.port, username: cfg.username, credential });
      const entries = (await transport.listFiles(cfg.remoteDirectory))
        .filter((f) => matchesGlob(f.filename, cfg.filePattern))
        .filter((f) => !watermarkMs || f.modifyTimeMs >= watermarkMs)
        .sort((a, b) => a.modifyTimeMs - b.modifyTimeMs || a.filename.localeCompare(b.filename));

      let globalBatchIndex = 0;
      for (let fIdx = 0; fIdx < entries.length; fIdx += 1) {
        const entry = entries[fIdx];
        if (!entry) continue;
        const remotePath = joinRemotePath(cfg.remoteDirectory, entry.filename);
        const content = (await transport.readFile(remotePath)).toString('utf8');

        const innerBatches: SourceRecordBatch[] = [];
        if (cfg.format === 'csv') {
          for await (const b of this.csvConnector.fetchRecords({
            ...context,
            config: {
              delimiter: ',',
              quote: '"',
              hasHeader: true,
              trim: true,
              skipEmptyLines: true,
              batchSize: cfg.batchSize,
              idField: cfg.idField,
              entityType: cfg.entityType,
              content,
              isSynthetic: cfg.isSynthetic,
            },
          })) {
            innerBatches.push(b);
          }
        } else if (cfg.format === 'json') {
          for await (const b of this.jsonConnector.fetchRecords({
            ...context,
            config: {
              format: entry.filename.toLowerCase().endsWith('.ndjson') ? 'ndjson' : 'json',
              batchSize: cfg.batchSize,
              idField: cfg.idField,
              entityType: cfg.entityType,
              content,
              isSynthetic: cfg.isSynthetic,
            },
          })) {
            innerBatches.push(b);
          }
        } else {
          throw new ConnectorError(
            'UNSUPPORTED_CONNECTOR',
            'XML over SFTP parser is deferred to a dedicated XML sprint.',
            {
              retryable: false,
            },
          );
        }

        for (const b of innerBatches) {
          const schemaHash = computeSchemaHash(
            inferSchemaFromRecords(
              cfg.entityType,
              b.records.map((r) => r.payload),
            ).fields,
          );
          yield {
            ...b,
            batchIndex: globalBatchIndex,
            deliveryId: `sftp-${context.connectorCode}-${entry.filename}-b${b.batchIndex}-${b.checksumSha256.slice(0, 12)}`,
            schemaHash,
            checkpoint: {
              watermarkTimestamp: new Date(entry.modifyTimeMs).toISOString(),
              lastSchemaHash: schemaHash,
              lastBatchChecksum: b.checksumSha256,
              metadata: { lastFile: entry.filename },
            },
            hasMore: fIdx < entries.length - 1 || b.hasMore,
          };
          globalBatchIndex += 1;
        }

        if (cfg.acknowledgeOnSuccess && cfg.archiveDirectory) {
          const archivePath = joinRemotePath(cfg.archiveDirectory, entry.filename);
          await transport.renameFile(remotePath, archivePath);
        }
      }
    } finally {
      await transport.close();
    }
  }

  async acknowledgeFile(context: ConnectorContext<SftpConnectorConfig>, remotePath: string): Promise<void> {
    const cfg = sftpConnectorConfigSchema.parse(context.config);
    if (!cfg.archiveDirectory) {
      throw new ConnectorError(
        'CONFIG_INVALID',
        'archiveDirectory must be configured to acknowledge files.',
        {
          retryable: false,
        },
      );
    }
    const filename = remotePath.split('/').pop() ?? '';
    const safeDest = joinRemotePath(cfg.archiveDirectory, filename);
    const transport = this.transportFactory();
    const credential = await context.secrets.resolve(cfg.secretRef);
    if (!credential) {
      throw new ConnectorError('AUTH_FAILED', `Secret reference "${cfg.secretRef}" could not be resolved.`, {
        retryable: false,
      });
    }
    try {
      await transport.connect({ host: cfg.host, port: cfg.port, username: cfg.username, credential });
      await transport.renameFile(remotePath, safeDest);
    } finally {
      await transport.close();
    }
  }
}
