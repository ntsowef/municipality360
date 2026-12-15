import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';

import { validateApprovedDataSourceUrl } from '@m360/shared-types';
import { recordExternalApiCall, withSpan } from '@m360/telemetry';
import { parse as parseCsv } from 'csv-parse';
import { DateTime } from 'luxon';

/** Priority 1 National Treasury Municipal Finance API v2 cubes (docs/MUNICIPAL_FINANCE_API.md §4). */
export const PUBLIC_MFA_P1_CUBES = [
  'incexp_v2',
  'financial_position_v2',
  'cflow_v2',
  'capital_v2',
  'repmaint_v2',
  'aged_debtor_v2',
  'aged_creditor_v2',
  'grants_v2',
  'uifwexp',
] as const;

/** Priority 2 reference & overlay cubes. */
export const PUBLIC_MFA_P2_CUBES = ['audit_opinions', 'demarcation_changes'] as const;

/** Priority 3 historic pre-mSCOA v1 cubes (flagged non-comparable with v2, Q6 / RES-R5). */
export const PUBLIC_MFA_V1_CUBES = [
  'incexp',
  'bsheet',
  'cflow',
  'capital',
  'repmaint',
  'aged_debtor',
  'aged_creditor',
  'conditional_grants',
] as const;

/** Cubes permanently excluded under POPIA personal-data minimisation (AGENTS.md C8, MUNICIPAL_FINANCE_API §4). */
export const BLOCKED_MFA_CUBES = new Set<string>(['officials']);

export const MFA_MAX_PAGE_SIZE = 10_000;

export interface MfaCubeSummary {
  name: string;
  label: string;
}

export interface MfaCubeModel {
  name: string;
  label: string;
  update_cycle?: string;
  last_updated?: string;
  dimensions: Record<string, { attributes?: Record<string, unknown> }>;
  measures?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface MfaFactsPage {
  page: number;
  pageSize: number;
  totalFactCount: number;
  sourceUrl: string;
  httpStatus: number;
  data: Record<string, unknown>[];
}

export interface MfaAggregateResponse {
  cells: Record<string, unknown>[];
  summary: Record<string, unknown>;
  total_cell_count: number;
}

export interface DiscoveredFinancialPeriod {
  financialYearEnd: number;
  amountType: string;
  periodLength: string;
}

export interface MfaCsvChunk {
  chunkIndex: number;
  sourceUrl: string;
  httpStatus: number;
  rows: Record<string, unknown>[];
}

export interface BulkDownloadArchiveEntry {
  url: string;
  name: string;
  md5: string;
}

export class Md5ChecksumMismatchError extends Error {
  constructor(
    readonly url: string,
    readonly expectedMd5: string,
    readonly actualMd5: string,
  ) {
    super(`Bulk archive MD5 mismatch for ${url}: expected ${expectedMd5}, got ${actualMd5}`);
    this.name = 'Md5ChecksumMismatchError';
  }
}

export interface MunicipalFinanceApiClientOptions {
  baseUrl?: string;
  /** SSRF destination allowlist enforced on every outbound request. */
  allowedHosts?: readonly string[];
  /** Only set true in automated tests targeting local mock HTTP servers. */
  allowLocalHttpForTests?: boolean;
  maxConcurrency?: number;
  userAgent?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Parses National Treasury `last_updated` strings (which carry no timezone, Q8) assuming
 * `Africa/Johannesburg` (SAST) and converts cleanly to UTC Date.
 */
export function parseMfaLastUpdated(raw: string | null | undefined): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const dt = DateTime.fromISO(trimmed, { zone: 'Africa/Johannesburg' });
  if (dt.isValid) {
    return dt.toUTC().toJSDate();
  }
  const yyyyMm = DateTime.fromFormat(trimmed, 'yyyy-MM', { zone: 'Africa/Johannesburg' });
  if (yyyyMm.isValid) {
    return yyyyMm.toUTC().toJSDate();
  }
  return null;
}

export function isV1MfaCube(cube: string): boolean {
  return (PUBLIC_MFA_V1_CUBES as readonly string[]).includes(cube);
}

/** Simple FIFO concurrency semaphore keeping upstream API load strictly within polite bounds (<= 2). */
class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

function stableOrderForCube(cube: string): string {
  if (cube === 'municipalities') return 'municipality.demarcation_code:asc';
  if (cube === 'demarcation_changes') return 'old_demarcation.code:asc,new_demarcation.code:asc';
  if (cube === 'audit_opinions') return 'demarcation.code:asc,financial_year_end.year:asc';
  if (cube === 'uifwexp') return 'demarcation.code:asc,financial_year_end.year:asc,item.code:asc';
  if (cube === 'grants_v2' || cube === 'conditional_grants') {
    return 'demarcation.code:asc,financial_year_end.year:asc,period_length.length:asc,financial_period.period:asc,amount_type.code:asc,grant.code:asc';
  }
  if (cube === 'capital_v2' || cube === 'capital') {
    return 'demarcation.code:asc,financial_year_end.year:asc,period_length.length:asc,financial_period.period:asc,amount_type.code:asc,capital_type.code:asc,function.code:asc,item.code:asc';
  }
  if (cube === 'aged_debtor_v2' || cube === 'aged_debtor') {
    return 'demarcation.code:asc,financial_year_end.year:asc,period_length.length:asc,financial_period.period:asc,amount_type.code:asc,customer_group.code:asc,item.code:asc';
  }
  if (cube === 'incexp_v2' || cube === 'incexp') {
    return 'demarcation.code:asc,financial_year_end.year:asc,period_length.length:asc,financial_period.period:asc,amount_type.code:asc,function.code:asc,item.code:asc';
  }
  return 'demarcation.code:asc,financial_year_end.year:asc,period_length.length:asc,financial_period.period:asc,amount_type.code:asc,item.code:asc';
}

export const PUBLIC_MFA_CLIENT = Symbol('PUBLIC_MFA_CLIENT');

/**
 * Polite, resilient TypeScript client for the National Treasury Municipal Finance Data API
 * (E7-1, docs/MUNICIPAL_FINANCE_API.md §2, §3, §8).
 *
 * - Hard-blocks the `officials` cube (POPIA / AGENTS.md C8).
 * - Enforces <= 2 concurrent requests, exponential back-off with jitter on 429/5xx/timeouts.
 * - Pages `/facts` at `pagesize=10000` using deterministic multi-key `order`.
 */
export class MunicipalFinanceApiClient {
  readonly baseUrl: string;
  readonly allowedHosts: readonly string[];
  private readonly allowLocalHttpForTests: boolean;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly limiter: ConcurrencyLimiter;
  private readonly fetchImpl: typeof fetch;

  constructor(options: MunicipalFinanceApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://municipaldata.treasury.gov.za/api').replace(/\/+$/, '');
    const parsedBase = new URL(this.baseUrl);
    this.allowedHosts = options.allowedHosts?.length
      ? [...options.allowedHosts]
      : [...new Set(['municipaldata.treasury.gov.za', 'munimoney-media.openup.org.za', parsedBase.hostname])];
    this.allowLocalHttpForTests =
      options.allowLocalHttpForTests ??
      (Boolean(options.fetchImpl) &&
        parsedBase.protocol === 'http:' &&
        (parsedBase.hostname === '127.0.0.1' || parsedBase.hostname === 'localhost'));
    this.userAgent = options.userAgent ?? 'Municipal360-Research/1.0';
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 4;
    this.baseBackoffMs = options.baseBackoffMs ?? 500;
    this.limiter = new ConcurrencyLimiter(Math.max(1, Math.min(4, options.maxConcurrency ?? 2)));
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private assertSafeUrl(url: string): string {
    return validateApprovedDataSourceUrl(url, {
      allowedHosts: this.allowedHosts,
      allowLocalHttpForTests: this.allowLocalHttpForTests,
    }).toString();
  }

  private assertAllowedCube(cube: string): void {
    const normalized = cube.trim().toLowerCase();
    if (!normalized || BLOCKED_MFA_CUBES.has(normalized)) {
      throw new Error(
        `Refusing to access excluded Municipal Finance API cube "${cube}" (POPIA personal-data minimisation, AGENTS.md C8).`,
      );
    }
  }

  private async requestJson(
    pathAndQuery: string,
    operation = 'json',
  ): Promise<{ data: unknown; status: number; url: string }> {
    const url = this.assertSafeUrl(`${this.baseUrl}${pathAndQuery}`);
    return withSpan('m360-worker', `mfa.api.${operation}`, { 'm360.api.operation': operation }, () =>
      this.limiter.run(async () => {
        const started = Date.now();
        for (let attempt = 1; ; attempt += 1) {
          try {
            const res = await this.fetchImpl(url, {
              method: 'GET',
              headers: {
                Accept: 'application/json',
                'User-Agent': this.userAgent,
              },
              signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (res.ok) {
              const data: unknown = await res.json();
              recordExternalApiCall({
                source: 'nt_municipal_finance_api',
                operation,
                httpStatus: res.status,
                outcome: 'ok',
                durationMs: Date.now() - started,
              });
              return { data, status: res.status, url };
            }
            const retryable = res.status === 429 || res.status >= 500;
            if (!retryable || attempt > this.maxRetries) {
              recordExternalApiCall({
                source: 'nt_municipal_finance_api',
                operation,
                httpStatus: res.status,
                outcome: 'error',
                durationMs: Date.now() - started,
              });
              throw new Error(`Municipal Finance API HTTP ${res.status} for ${url}`);
            }
            const retryAfter = Number(res.headers.get('retry-after'));
            const delayMs =
              Number.isFinite(retryAfter) && retryAfter > 0
                ? retryAfter * 1_000
                : this.backoffWithJitter(attempt);
            await this.sleep(delayMs);
          } catch (err) {
            const isHttpPermanent =
              err instanceof Error && /HTTP 4\d\d/.test(err.message) && !/HTTP 429/.test(err.message);
            if (isHttpPermanent || attempt > this.maxRetries) {
              if (!isHttpPermanent) {
                recordExternalApiCall({
                  source: 'nt_municipal_finance_api',
                  operation,
                  httpStatus: 0,
                  outcome: 'error',
                  durationMs: Date.now() - started,
                });
              }
              throw err;
            }
            await this.sleep(this.backoffWithJitter(attempt));
          }
        }
      }),
    );
  }

  private backoffWithJitter(attempt: number): number {
    const exp = this.baseBackoffMs * 2 ** (attempt - 1);
    const jitter = Math.floor(Math.random() * Math.max(50, exp * 0.25));
    return Math.min(30_000, exp + jitter);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async listCubes(): Promise<MfaCubeSummary[]> {
    const all = await this.listAllCubesRaw();
    return all.filter((c) => !BLOCKED_MFA_CUBES.has(c.name));
  }

  /** Returns the raw upstream cube catalogue (including POPIA-blocked cubes so metadata sync can mark them blocked). */
  async listAllCubesRaw(): Promise<MfaCubeSummary[]> {
    const { data } = await this.requestJson('/cubes', 'list_cubes');
    const body = data as { data?: MfaCubeSummary[] };
    return body.data ?? [];
  }

  async getCubeModel(cube: string): Promise<{ model: MfaCubeModel; sourceUrl: string }> {
    this.assertAllowedCube(cube);
    const { data, url } = await this.requestJson(`/cubes/${encodeURIComponent(cube)}/model`, 'get_model');
    const body = data as { model: MfaCubeModel };
    return { model: body.model, sourceUrl: url };
  }

  async getDimensionMembers(cube: string, dimension: string): Promise<Record<string, unknown>[]> {
    this.assertAllowedCube(cube);
    const { data } = await this.requestJson(
      `/cubes/${encodeURIComponent(cube)}/members/${encodeURIComponent(dimension)}`,
      'get_members',
    );
    const body = data as { data?: Record<string, unknown>[] };
    return body.data ?? [];
  }

  async aggregate(
    cube: string,
    params: { cut?: string; drilldown?: string; aggregates: string },
  ): Promise<MfaAggregateResponse> {
    this.assertAllowedCube(cube);
    const qs = new URLSearchParams();
    if (params.cut) qs.set('cut', params.cut);
    if (params.drilldown) qs.set('drilldown', params.drilldown);
    qs.set('aggregates', params.aggregates);
    const { data } = await this.requestJson(
      `/cubes/${encodeURIComponent(cube)}/aggregate?${qs.toString()}`,
      'aggregate',
    );
    return data as MfaAggregateResponse;
  }

  /**
   * Discovers published financial years, amount types, and period lengths for a cube via `/aggregate` (Sprint 1 §8).
   */
  async discoverFinancialPeriods(
    cube: string,
    demarcationCode?: string,
  ): Promise<DiscoveredFinancialPeriod[]> {
    this.assertAllowedCube(cube);
    if (cube === 'municipalities' || cube === 'demarcation_changes') return [];

    const hasAmountType = cube !== 'uifwexp' && cube !== 'audit_opinions';
    const drilldown = hasAmountType
      ? 'financial_year_end.year|amount_type.code|period_length.length'
      : 'financial_year_end.year';
    const aggregates =
      cube === 'aged_debtor_v2' ||
      cube === 'aged_debtor' ||
      cube === 'aged_creditor_v2' ||
      cube === 'aged_creditor'
        ? 'total_amount.sum'
        : cube === 'audit_opinions'
          ? 'opinion.code.count'
          : 'amount.sum';
    const cut = demarcationCode ? `demarcation.code:"${demarcationCode.toUpperCase()}"` : undefined;

    const agg = await this.aggregate(cube, {
      ...(cut ? { cut } : {}),
      drilldown,
      aggregates,
    });
    const result: DiscoveredFinancialPeriod[] = [];
    for (const cell of agg.cells) {
      const fy = Number(cell['financial_year_end.year']);
      if (!Number.isInteger(fy)) continue;
      const amountTypeRaw = cell['amount_type.code'];
      const periodLenRaw = cell['period_length.length'];
      result.push({
        financialYearEnd: fy,
        amountType:
          typeof amountTypeRaw === 'string' && amountTypeRaw
            ? amountTypeRaw
            : cube === 'uifwexp'
              ? 'AUDA'
              : 'ANNUAL',
        periodLength: typeof periodLenRaw === 'string' && periodLenRaw ? periodLenRaw : 'year',
      });
    }
    return result.sort((a, b) =>
      a.financialYearEnd !== b.financialYearEnd
        ? a.financialYearEnd - b.financialYearEnd
        : a.amountType.localeCompare(b.amountType),
    );
  }

  /**
   * Streams filtered bulk CSV facts (`GET /cubes/<cube>/facts?format=csv`) through `csv-parse`
   * in bounded chunks with Node stream backpressure (Phase 2 Sprint 1 §3 & §8).
   */
  async *streamFactsCsv(
    cube: string,
    options: {
      financialYearEnd?: number | null;
      demarcationCode?: string | null;
      extraCut?: string;
      chunkSize?: number;
    } = {},
  ): AsyncGenerator<MfaCsvChunk> {
    this.assertAllowedCube(cube);
    const chunkSize = Math.max(100, Math.min(10_000, options.chunkSize ?? 2_500));
    const cuts: string[] = [];
    if (options.demarcationCode) {
      const dimRef = cube === 'municipalities' ? 'municipality.demarcation_code' : 'demarcation.code';
      cuts.push(`${dimRef}:"${options.demarcationCode.toUpperCase()}"`);
    }
    if (options.financialYearEnd !== null && options.financialYearEnd !== undefined) {
      cuts.push(`financial_year_end.year:${options.financialYearEnd}`);
    }
    if (options.extraCut) cuts.push(options.extraCut);

    const qs = new URLSearchParams();
    if (cuts.length > 0) qs.set('cut', cuts.join('|'));
    qs.set('order', stableOrderForCube(cube));
    qs.set('format', 'csv');

    const url = this.assertSafeUrl(
      `${this.baseUrl}/cubes/${encodeURIComponent(cube)}/facts?${qs.toString()}`,
    );
    const started = Date.now();
    const res = await this.limiter.run(async () => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          const r = await this.fetchImpl(url, {
            method: 'GET',
            headers: {
              Accept: 'text/csv, text/plain;q=0.9',
              'User-Agent': this.userAgent,
            },
            signal: AbortSignal.timeout(Math.max(this.timeoutMs, 60_000)),
          });
          if (r.ok) {
            recordExternalApiCall({
              source: 'nt_municipal_finance_api',
              operation: 'facts_csv',
              httpStatus: r.status,
              outcome: 'ok',
              durationMs: Date.now() - started,
            });
            return r;
          }
          const retryable = r.status === 429 || r.status >= 500;
          if (!retryable || attempt > this.maxRetries) {
            recordExternalApiCall({
              source: 'nt_municipal_finance_api',
              operation: 'facts_csv',
              httpStatus: r.status,
              outcome: 'error',
              durationMs: Date.now() - started,
            });
            throw new Error(`Municipal Finance API CSV HTTP ${r.status} for ${url}`);
          }
          await this.sleep(this.backoffWithJitter(attempt));
        } catch (err) {
          const isHttpPermanent =
            err instanceof Error && /HTTP 4\d\d/.test(err.message) && !/HTTP 429/.test(err.message);
          if (isHttpPermanent || attempt > this.maxRetries) {
            throw err;
          }
          await this.sleep(this.backoffWithJitter(attempt));
        }
      }
    });

    const sourceStream = res.body ? Readable.fromWeb(res.body) : Readable.from([await res.text()]);

    const parser = sourceStream.pipe(
      parseCsv({
        columns: true,
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      }),
    );

    let buffer: Record<string, unknown>[] = [];
    let chunkIndex = 1;
    for await (const record of parser) {
      buffer.push(record as Record<string, unknown>);
      if (buffer.length >= chunkSize) {
        yield {
          chunkIndex,
          sourceUrl: url,
          httpStatus: res.status,
          rows: buffer,
        };
        buffer = [];
        chunkIndex += 1;
      }
    }
    if (buffer.length > 0 || chunkIndex === 1) {
      yield {
        chunkIndex,
        sourceUrl: url,
        httpStatus: res.status,
        rows: buffer,
      };
    }
  }

  /**
   * Discovers official pre-built MD5-checksummed bulk download CSV archives listed on
   * `https://municipaldata.treasury.gov.za/docs` (Phase 2 Sprint 2).
   */
  async discoverBulkDownloadArchives(): Promise<BulkDownloadArchiveEntry[]> {
    const docsUrl = this.assertSafeUrl(this.baseUrl.replace(/\/api$/, '/docs'));
    const res = await this.limiter.run(() =>
      this.fetchImpl(docsUrl, {
        method: 'GET',
        headers: { Accept: 'text/html', 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(this.timeoutMs),
      }),
    );
    if (!res.ok) {
      throw new Error(`Municipal Finance API docs HTTP ${res.status} for ${docsUrl}`);
    }
    const html = await res.text();
    const entries: BulkDownloadArchiveEntry[] = [];
    const tagRe = /<input[^>]*class="[^"]*bulk-file-check[^"]*"[^>]*>/gi;
    for (const match of html.matchAll(tagRe)) {
      const tag = match[0];
      const urlMatch = /data-url="([^"]+)"/i.exec(tag);
      const nameMatch = /data-name="([^"]+)"/i.exec(tag);
      const md5Match = /data-md5="([0-9a-f]{32})"/i.exec(tag);
      if (urlMatch?.[1] && nameMatch?.[1] && md5Match?.[1]) {
        // Validate every discovered bulk download URL against the SSRF allowlist.
        const safeUrl = this.assertSafeUrl(urlMatch[1]);
        entries.push({
          url: safeUrl,
          name: nameMatch[1],
          md5: md5Match[1].toLowerCase(),
        });
      }
    }
    return entries;
  }

  /**
   * Streams an authorised bulk CSV archive in a single pass: computes MD5 checksum on the wire,
   * parses via `csv-parse`, filters strictly to target `demarcationCodes` and `financialYears`
   * (never ingesting unapproved national history), and verifies MD5 before returning.
   */
  async *streamBulkCsvArchive(
    archiveUrl: string,
    options: {
      expectedMd5?: string;
      demarcationCodes: readonly string[];
      financialYears: readonly number[];
      chunkSize?: number;
    },
  ): AsyncGenerator<MfaCsvChunk, { computedMd5: string; totalScanned: number; totalMatched: number }> {
    const url = this.assertSafeUrl(archiveUrl);
    const chunkSize = Math.max(100, Math.min(10_000, options.chunkSize ?? 2_500));
    const allowedMunis = new Set(options.demarcationCodes.map((c) => c.trim().toUpperCase()));
    const allowedYears = new Set(options.financialYears);
    const started = Date.now();

    const res = await this.limiter.run(() =>
      this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'text/csv, text/plain;q=0.9', 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(Math.max(this.timeoutMs, 120_000)),
      }),
    );
    if (!res.ok) {
      recordExternalApiCall({
        source: 'nt_municipal_finance_api',
        operation: 'bulk_archive_csv',
        httpStatus: res.status,
        outcome: 'error',
        durationMs: Date.now() - started,
      });
      throw new Error(`Bulk CSV archive HTTP ${res.status} for ${url}`);
    }

    const md5Hash = createHash('md5');
    const hashTap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        md5Hash.update(chunk);
        cb(null, chunk);
      },
    });

    const sourceStream = res.body
      ? Readable.fromWeb(res.body)
      : Readable.from([Buffer.from(await res.text(), 'utf8')]);

    const parser = sourceStream.pipe(hashTap).pipe(
      parseCsv({
        columns: true,
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      }),
    );

    let buffer: Record<string, unknown>[] = [];
    let chunkIndex = 1;
    let totalScanned = 0;
    let totalMatched = 0;

    for await (const rawRec of parser) {
      const record = rawRec as Record<string, unknown>;
      totalScanned += 1;
      const muniRaw = record['demarcation.code'] ?? record['municipality.demarcation_code'] ?? '';
      const muni = typeof muniRaw === 'string' ? muniRaw.trim().toUpperCase() : '';
      const fyRaw = record['financial_year_end.year'];
      const fy = typeof fyRaw === 'string' || typeof fyRaw === 'number' ? Number(fyRaw) : NaN;

      if (!allowedMunis.has(muni) || !allowedYears.has(fy)) {
        continue;
      }
      totalMatched += 1;
      buffer.push(record);
      if (buffer.length >= chunkSize) {
        yield { chunkIndex, sourceUrl: url, httpStatus: res.status, rows: buffer };
        buffer = [];
        chunkIndex += 1;
      }
    }

    const computedMd5 = md5Hash.digest('hex');
    if (options.expectedMd5 && computedMd5 !== options.expectedMd5.toLowerCase()) {
      recordExternalApiCall({
        source: 'nt_municipal_finance_api',
        operation: 'bulk_archive_csv',
        httpStatus: res.status,
        outcome: 'error',
        durationMs: Date.now() - started,
      });
      throw new Md5ChecksumMismatchError(url, options.expectedMd5.toLowerCase(), computedMd5);
    }

    if (buffer.length > 0) {
      yield { chunkIndex, sourceUrl: url, httpStatus: res.status, rows: buffer };
    }

    recordExternalApiCall({
      source: 'nt_municipal_finance_api',
      operation: 'bulk_archive_csv',
      httpStatus: res.status,
      outcome: 'ok',
      durationMs: Date.now() - started,
    });

    return { computedMd5, totalScanned, totalMatched };
  }

  /**
   * Streams paginated `/facts` responses (`pagesize=10000` cap, deterministic `order`) until all rows are fetched.
   * Supports `startPage` for safe checkpointed resume.
   */
  async *fetchFactsPages(
    cube: string,
    options: {
      financialYearEnd?: number | null;
      demarcationCode?: string | null;
      pageSize?: number;
      startPage?: number;
      extraCut?: string;
    } = {},
  ): AsyncGenerator<MfaFactsPage> {
    this.assertAllowedCube(cube);
    const pageSize = Math.max(1, Math.min(MFA_MAX_PAGE_SIZE, options.pageSize ?? MFA_MAX_PAGE_SIZE));
    const cuts: string[] = [];
    if (options.demarcationCode) {
      const dimRef = cube === 'municipalities' ? 'municipality.demarcation_code' : 'demarcation.code';
      cuts.push(`${dimRef}:"${options.demarcationCode.toUpperCase()}"`);
    }
    if (options.financialYearEnd !== null && options.financialYearEnd !== undefined) {
      cuts.push(`financial_year_end.year:${options.financialYearEnd}`);
    }
    if (options.extraCut) {
      cuts.push(options.extraCut);
    }

    const order = stableOrderForCube(cube);
    let page = Math.max(1, options.startPage ?? 1);
    let totalFactCount = Infinity;

    while ((page - 1) * pageSize < totalFactCount) {
      const qs = new URLSearchParams();
      if (cuts.length > 0) qs.set('cut', cuts.join('|'));
      qs.set('order', order);
      qs.set('page', String(page));
      qs.set('pagesize', String(pageSize));

      const {
        data: rawData,
        status,
        url,
      } = await this.requestJson(`/cubes/${encodeURIComponent(cube)}/facts?${qs.toString()}`, 'facts_json');
      const data = rawData as {
        data?: Record<string, unknown>[];
        page?: number;
        page_size?: number;
        total_fact_count?: number;
      };

      const rows = data.data ?? [];
      totalFactCount = typeof data.total_fact_count === 'number' ? data.total_fact_count : rows.length;
      const effectivePageSize =
        typeof data.page_size === 'number' && data.page_size > 0 ? data.page_size : pageSize;

      yield {
        page,
        pageSize: effectivePageSize,
        totalFactCount,
        sourceUrl: url,
        httpStatus: status,
        data: rows,
      };

      if (rows.length === 0 || page * effectivePageSize >= totalFactCount) {
        break;
      }
      page += 1;
    }
  }
}
