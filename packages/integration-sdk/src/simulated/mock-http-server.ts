import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  generateSyntheticMunicipalDataset,
  type SaMetroCode,
  type SyntheticMunicipalDataset,
} from './synthetic-municipal-data.js';

export interface SimulatedHttpServerOptions {
  metroCode: SaMetroCode;
  seed?: number;
  recordCount?: number;
  apiKey?: string;
  includeSchemaDrift?: boolean;
}

export interface SimulatedHttpServerHandle {
  baseUrl: string;
  port: number;
  dataset: SyntheticMunicipalDataset;
  setOutageMode(enabled: boolean): void;
  setFailNextRequests(count: number): void;
  setSchemaDrift(enabled: boolean): void;
  getRequestCount(): number;
  close(): Promise<void>;
}

/**
 * Local ephemeral HTTP test double exposing paginated synthetic CRM & FSM REST endpoints
 * (`/health`, `/api/v1/service-requests`, `/api/v1/work-orders`) so RestApiConnector can be
 * verified over real HTTP with pagination, API-key auth, transient 503 failures, and schema drift.
 */
export async function startSimulatedMunicipalHttpServer(
  options: SimulatedHttpServerOptions,
): Promise<SimulatedHttpServerHandle> {
  let includeSchemaDrift = options.includeSchemaDrift === true;
  let dataset = generateSyntheticMunicipalDataset({
    metroCode: options.metroCode,
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
    ...(options.recordCount !== undefined ? { recordCount: options.recordCount } : {}),
    includeSchemaDrift,
  });
  let outageMode = false;
  let failNextRequests = 0;
  let requestCount = 0;

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    requestCount += 1;
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (options.apiKey && req.headers['x-api-key'] !== options.apiKey) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid or missing API key.' }));
      return;
    }

    if (outageMode || failNextRequests > 0) {
      if (failNextRequests > 0) failNextRequests -= 1;
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Simulated municipal system temporarily unavailable.' }));
      return;
    }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          metro: options.metroCode,
          is_synthetic: true,
          records: { crm: dataset.crmRecords.length, fsm: dataset.fsmRecords.length },
        }),
      );
      return;
    }

    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1'));
    const pageSize = Math.max(1, Math.min(500, Number(url.searchParams.get('pageSize') ?? '20')));
    const updatedSince = url.searchParams.get('updatedSince');

    if (url.pathname === '/api/v1/service-requests') {
      const source = updatedSince
        ? dataset.crmRecords.filter((r) => r.updated_on > updatedSince)
        : dataset.crmRecords;
      const start = (page - 1) * pageSize;
      const items = source.slice(start, start + pageSize);
      res.writeHead(200, {
        'content-type': 'application/json',
        etag: `"crm-${dataset.seed}-${items.length}"`,
      });
      res.end(JSON.stringify({ data: items, page, pageSize, total: source.length, is_synthetic: true }));
      return;
    }

    if (url.pathname === '/api/v1/work-orders') {
      const source = updatedSince
        ? dataset.fsmRecords.filter((r) => r.updated_at > updatedSince)
        : dataset.fsmRecords;
      const start = (page - 1) * pageSize;
      const items = source.slice(start, start + pageSize);
      res.writeHead(200, {
        'content-type': 'application/json',
        etag: `"fsm-${dataset.seed}-${items.length}"`,
      });
      res.end(JSON.stringify({ data: items, page, pageSize, total: source.length, is_synthetic: true }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  };

  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    port: address.port,
    get dataset() {
      return dataset;
    },
    setOutageMode(enabled: boolean) {
      outageMode = enabled;
    },
    setFailNextRequests(count: number) {
      failNextRequests = Math.max(0, count);
    },
    setSchemaDrift(enabled: boolean) {
      includeSchemaDrift = enabled;
      dataset = generateSyntheticMunicipalDataset({
        metroCode: options.metroCode,
        ...(options.seed !== undefined ? { seed: options.seed } : {}),
        ...(options.recordCount !== undefined ? { recordCount: options.recordCount } : {}),
        includeSchemaDrift,
      });
    },
    getRequestCount() {
      return requestCount;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}
