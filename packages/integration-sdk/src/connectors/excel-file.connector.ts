import { inflateRawSync } from 'node:zlib';

import { z } from 'zod';

import { ConnectorError } from '../errors.js';
import { computeSchemaHash, computeSha256Hex, inferSchemaFromRecords } from '../resilience.js';
import type {
  ConnectionResult,
  ConnectorCapabilities,
  ConnectorContext,
  DataFormat,
  ExcelConnectorConfig,
  ExcelConnectorInterface,
  SourceRecord,
  SourceRecordBatch,
  SourceSchema,
  SyncCheckpointState,
  ValidationResult,
} from '../types.js';

const MAX_DECOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB anti-zip-bomb ceiling
const MAX_ZIP_ENTRIES = 200;

export const excelConnectorConfigSchema = z.object({
  sheetName: z.string().min(1).max(120).optional(),
  headerRow: z.number().int().min(1).max(100).default(1),
  range: z.string().max(40).optional(),
  idField: z.string().min(1).max(80).default('id'),
  updatedAtField: z.string().min(1).max(80).optional(),
  entityType: z.string().min(1).max(80).default('record'),
  batchSize: z.number().int().min(1).max(5_000).default(500),
  contentBase64: z.string().optional(),
  isSynthetic: z.boolean().default(false),
});

interface ZipEntry {
  filename: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ConnectorError('PARSE_ERROR', 'Input is not a valid ZIP/XLSX archive (missing EOCD).', {
      retryable: false,
    });
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new ConnectorError(
      'PARSE_ERROR',
      `XLSX archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES}).`,
      {
        retryable: false,
      },
    );
  }
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries: ZipEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ConnectorError('PARSE_ERROR', 'Corrupt XLSX central directory header.', {
        retryable: false,
      });
    }
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const filename = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');

    entries.push({ filename, compressionMethod, compressedSize, uncompressedSize, localHeaderOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  let totalDecompressed = 0;
  const files = new Map<string, Buffer>();
  for (const entry of entries) {
    if (entry.filename.endsWith('/')) continue;
    const lh = entry.localHeaderOffset;
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
      throw new ConnectorError('PARSE_ERROR', `Corrupt XLSX local header for ${entry.filename}.`, {
        retryable: false,
      });
    }
    const localNameLen = buf.readUInt16LE(lh + 26);
    const localExtraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + entry.compressedSize);

    let data: Buffer;
    if (entry.compressionMethod === 0) {
      data = rawSlice;
    } else if (entry.compressionMethod === 8) {
      data = inflateRawSync(rawSlice, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
    } else {
      throw new ConnectorError(
        'PARSE_ERROR',
        `Unsupported ZIP compression method ${entry.compressionMethod} in XLSX archive.`,
        { retryable: false },
      );
    }
    totalDecompressed += data.byteLength;
    if (totalDecompressed > MAX_DECOMPRESSED_BYTES) {
      throw new ConnectorError(
        'PARSE_ERROR',
        'XLSX archive exceeded safe decompressed size ceiling (10 MB).',
        {
          retryable: false,
        },
      );
    }
    files.set(entry.filename, data);
  }
  return files;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siMatches = xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
  for (const match of siMatches) {
    const inner = match[1] ?? '';
    const tParts = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) =>
      decodeXmlEntities(m[1] ?? ''),
    );
    strings.push(tParts.join(''));
  }
  return strings;
}

function resolveSheetPath(files: Map<string, Buffer>, requestedSheetName?: string): string {
  const workbookBuf = files.get('xl/workbook.xml');
  const relsBuf = files.get('xl/_rels/workbook.xml.rels');

  if (workbookBuf && relsBuf) {
    const wbXml = workbookBuf.toString('utf8');
    const relsXml = relsBuf.toString('utf8');
    const relMap = new Map<string, string>();
    for (const rel of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
      const tag = rel[0];
      const id = /Id="([^"]+)"/.exec(tag)?.[1];
      const target = /Target="([^"]+)"/.exec(tag)?.[1];
      if (id && target) {
        const clean = target.replace(/^\/+/, '');
        relMap.set(id, clean.startsWith('xl/') ? clean : `xl/${clean}`);
      }
    }

    const sheets: { name: string; target: string }[] = [];
    for (const sh of wbXml.matchAll(/<sheet\b[^>]*>/g)) {
      const tag = sh[0];
      const name = decodeXmlEntities(/name="([^"]+)"/.exec(tag)?.[1] ?? '');
      const rid = /r:id="([^"]+)"/.exec(tag)?.[1];
      const target = rid ? relMap.get(rid) : undefined;
      if (name && target) sheets.push({ name, target });
    }

    if (requestedSheetName) {
      const found = sheets.find((s) => s.name === requestedSheetName);
      if (!found) {
        throw new ConnectorError(
          'PARSE_ERROR',
          `Worksheet "${requestedSheetName}" not found. Available sheets: ${sheets.map((s) => s.name).join(', ')}.`,
          { retryable: false },
        );
      }
      return found.target;
    }
    if (sheets[0]) return sheets[0].target;
  }

  return 'xl/worksheets/sheet1.xml';
}

function parseWorksheetRows(
  sheetXml: string,
  sharedStrings: readonly string[],
): (string | number | boolean | null)[][] {
  // Reject DOCTYPE / ENTITY declarations (XXE guard)
  if (/<!DOCTYPE|<!ENTITY/i.test(sheetXml)) {
    throw new ConnectorError('PARSE_ERROR', 'XML external entities / DOCTYPE declarations are forbidden.', {
      retryable: false,
    });
  }

  const rows: (string | number | boolean | null)[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowBody = rowMatch[1] ?? '';
    const cells: (string | number | boolean | null)[] = [];
    let autoCol = 0;

    for (const cellMatch of rowBody.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1] ?? '';
      const inner = cellMatch[2] ?? '';
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const colIdx = ref ? colRefToIndex(ref) : autoCol;
      autoCol = colIdx + 1;

      const cellType = /t="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
      let value: string | number | boolean | null = null;

      if (cellType === 'inlineStr') {
        const parts = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) =>
          decodeXmlEntities(m[1] ?? ''),
        );
        value = parts.join('');
      } else {
        const rawV = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        if (rawV !== undefined) {
          if (cellType === 's') {
            value = sharedStrings[Number(rawV)] ?? '';
          } else if (cellType === 'b') {
            value = rawV === '1' || rawV.toLowerCase() === 'true';
          } else if (cellType === 'str' || cellType === 'e') {
            value = decodeXmlEntities(rawV);
          } else {
            const num = Number(rawV);
            value = Number.isFinite(num) ? num : decodeXmlEntities(rawV);
          }
        }
      }
      while (cells.length < colIdx) cells.push(null);
      cells[colIdx] = value;
    }

    if (cells.some((c) => c !== null && c !== '')) {
      rows.push(cells);
    }
  }
  return rows;
}

/**
 * Parses an OOXML `.xlsx` buffer into record objects using zero external vulnerable dependencies
 * (avoiding `exceljs@4.4.0` CVEs per ADR-0022 / R31).
 */
export function parseXlsxBuffer(
  buffer: Buffer,
  options: { sheetName?: string; headerRow?: number } = {},
): Record<string, unknown>[] {
  const files = readZipEntries(buffer);
  const sharedStringsBuf = files.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsBuf ? parseSharedStrings(sharedStringsBuf.toString('utf8')) : [];
  const sheetPath = resolveSheetPath(files, options.sheetName);
  const sheetBuf = files.get(sheetPath);
  if (!sheetBuf) {
    throw new ConnectorError('PARSE_ERROR', `Worksheet file "${sheetPath}" missing from XLSX archive.`, {
      retryable: false,
    });
  }

  const grid = parseWorksheetRows(sheetBuf.toString('utf8'), sharedStrings);
  const headerIdx = Math.max(0, (options.headerRow ?? 1) - 1);
  const headerCells = grid[headerIdx];
  if (!headerCells || headerCells.length === 0) return [];

  const headers = headerCells.map((h, i) => {
    const label = h === null ? '' : String(h).trim();
    return label || `col_${i + 1}`;
  });

  const records: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < grid.length; r += 1) {
    const row = grid[r];
    if (!row) continue;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c] ?? `col_${c + 1}`;
      obj[key] = row[c] ?? null;
    }
    records.push(obj);
  }
  return records;
}

/**
 * Zero-CVE Excel (.xlsx) File Connector (Phase 3 Sprint 2, ADR-0022 compliant).
 */
export class ExcelFileConnector implements ExcelConnectorInterface {
  readonly connectorType = 'excel_file' as const;
  readonly supportedFormats: readonly DataFormat[] = ['xlsx'];
  readonly capabilities: ConnectorCapabilities = {
    supportsIncrementalSync: false,
    supportsSchemaDiscovery: true,
    supportsPagination: false,
    supportsReplay: true,
    supportsPushWebhook: false,
    readOnly: true,
  };

  validateConfiguration(context: ConnectorContext<ExcelConnectorConfig>): Promise<ValidationResult> {
    const parsed = excelConnectorConfigSchema.safeParse(context.config);
    if (!parsed.success) {
      return Promise.resolve({
        valid: false,
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.') || 'config', message: i.message })),
      });
    }
    return Promise.resolve({ valid: true, issues: [] });
  }

  async testConnection(context: ConnectorContext<ExcelConnectorConfig>): Promise<ConnectionResult> {
    const val = await this.validateConfiguration(context);
    if (!val.valid) {
      return {
        connected: false,
        status: 'failing',
        latencyMs: 0,
        message: val.issues.map((i) => `${i.path}: ${i.message}`).join('; '),
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      connected: true,
      status: 'healthy',
      latencyMs: 1,
      message: 'Excel (.xlsx) zero-CVE OOXML connector configured and ready.',
      checkedAt: new Date().toISOString(),
    };
  }

  discoverSchema(context: ConnectorContext<ExcelConnectorConfig>): Promise<SourceSchema> {
    const cfg = excelConnectorConfigSchema.parse(context.config);
    if (!cfg.contentBase64) {
      return Promise.resolve(inferSchemaFromRecords(cfg.entityType, []));
    }
    const rows = parseXlsxBuffer(Buffer.from(cfg.contentBase64, 'base64'), {
      ...(cfg.sheetName ? { sheetName: cfg.sheetName } : {}),
      headerRow: cfg.headerRow,
    });
    return Promise.resolve(inferSchemaFromRecords(cfg.entityType, rows.slice(0, 50)));
  }

  async *fetchRecords(
    context: ConnectorContext<ExcelConnectorConfig>,
    _checkpoint?: SyncCheckpointState,
  ): AsyncIterable<SourceRecordBatch> {
    await Promise.resolve();
    const cfg = excelConnectorConfigSchema.parse(context.config);
    if (!cfg.contentBase64) return;
    const buffer = Buffer.from(cfg.contentBase64, 'base64');
    const rows = parseXlsxBuffer(buffer, {
      ...(cfg.sheetName ? { sheetName: cfg.sheetName } : {}),
      headerRow: cfg.headerRow,
    });
    if (rows.length === 0) return;

    const schemaHash = computeSchemaHash(inferSchemaFromRecords(cfg.entityType, rows.slice(0, 50)).fields);
    let batchIndex = 0;
    for (let offset = 0; offset < rows.length; offset += cfg.batchSize) {
      const slice = rows.slice(offset, offset + cfg.batchSize);
      const records: SourceRecord[] = slice.map((payload, idx) => {
        const rawId = payload[cfg.idField];
        const externalId =
          typeof rawId === 'string' && rawId.trim()
            ? rawId.trim()
            : typeof rawId === 'number'
              ? String(rawId)
              : `xlsx-${offset + idx}`;
        const rawTs = cfg.updatedAtField ? payload[cfg.updatedAtField] : undefined;
        return {
          externalId,
          entityType: cfg.entityType,
          sourceTimestamp: typeof rawTs === 'string' ? rawTs : null,
          payload,
          isSynthetic: cfg.isSynthetic,
        };
      });

      const rawJson = JSON.stringify(slice);
      const checksumSha256 = computeSha256Hex(rawJson);
      yield {
        batchIndex,
        deliveryId: `xlsx-${context.connectorCode}-b${batchIndex}-${checksumSha256.slice(0, 16)}`,
        records,
        checksumSha256,
        byteSize: Buffer.byteLength(rawJson, 'utf8'),
        schemaHash,
        checkpoint: {
          lastPage: batchIndex + 1,
          lastSchemaHash: schemaHash,
          lastBatchChecksum: checksumSha256,
        },
        hasMore: offset + cfg.batchSize < rows.length,
      };
      batchIndex += 1;
    }
  }
}
