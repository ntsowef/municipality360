import { inflateRawSync, inflateSync } from 'node:zlib';

import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_DOCUMENT_EXTRACTION_WARNING,
  DocumentExtractionStatus,
  ResearchKnowledgeRepository,
  type Prisma,
} from '@m360/database';
import type { PublicBronzeStorage } from '@m360/storage';
import { withSpan } from '@m360/telemetry';

import { PUBLIC_BRONZE_STORAGE } from './mfa-pipeline.service.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export interface ExtractedDocumentPage {
  pageNumber: number;
  text: string;
  needsManualOcrReview: boolean;
}

export interface DocumentExtractionResult {
  documentId: string;
  status: DocumentExtractionStatus;
  pageCount: number;
  pagesNeedingOcrReview: number;
  warning: string;
}

const MAX_PAGE_TEXT_CHARS = 24_000;
const MIN_PRINTABLE_CHARS_PER_PAGE = 20;

function sanitiseText(raw: string): string {
  // Replace non-printable ASCII control characters (except \n, \r, \t) so untrusted payloads remain inert data.
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
      cleaned += ' ';
    } else {
      cleaned += raw[i] ?? '';
    }
  }
  return cleaned
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_PAGE_TEXT_CHARS);
}

/** Extracts text tokens from a single uncompressed PDF content stream (`BT ... ET` Tj/TJ literal strings). */
function extractPdfOperatorsText(content: string): string {
  const parts: string[] = [];
  const literalRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = literalRe.exec(content)) !== null) {
    const raw = match[1] ?? '';
    const unescaped = raw
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\');
    if (unescaped.trim()) parts.push(unescaped);
  }
  return sanitiseText(parts.join(' '));
}

/**
 * Pure-Node safe PDF text extractor supporting uncompressed and `/FlateDecode` text streams.
 * Never invokes shell tools or evaluates scripts; marks scanned/low-text pages `needsManualOcrReview: true`.
 */
export function extractPagesFromPdfBuffer(buf: Buffer): ExtractedDocumentPage[] {
  const latin1 = buf.toString('latin1');
  const pages: ExtractedDocumentPage[] = [];

  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let pageNum = 0;

  while ((match = streamRe.exec(latin1)) !== null) {
    const bodyStart = match.index + match[0].indexOf('\n') + 1;
    const rawBody = match[1] ?? '';
    const headerSlice = latin1.slice(Math.max(0, match.index - 220), match.index);
    const isFlate = /\/FlateDecode\b/.test(headerSlice);

    let decoded = rawBody;
    if (isFlate) {
      try {
        const rawBuf = buf.subarray(bodyStart, bodyStart + rawBody.length);
        decoded = inflateSync(rawBuf).toString('latin1');
      } catch {
        continue;
      }
    }

    if (!decoded.includes('BT') || !decoded.includes('ET')) continue;
    pageNum += 1;
    const text = extractPdfOperatorsText(decoded);
    pages.push({
      pageNumber: pageNum,
      text,
      needsManualOcrReview: text.length < MIN_PRINTABLE_CHARS_PER_PAGE,
    });
  }

  if (pages.length === 0) {
    // Scanned/image-only PDF or unsupported encoding: emit an explicit page-1 review placeholder (Phase 2 §16).
    pages.push({
      pageNumber: 1,
      text: '',
      needsManualOcrReview: true,
    });
  }
  return pages;
}

/**
 * Pure-Node safe OOXML (`.docx` / `.xlsx`) text extractor scanning ZIP local file headers (`PK\x03\x04`)
 * for XML text elements without invoking native binaries or macros.
 */
export function extractPagesFromOoxmlBuffer(buf: Buffer): ExtractedDocumentPage[] {
  const extractedTexts: string[] = [];
  let offset = 0;

  while (offset + 30 <= buf.length) {
    if (
      buf[offset] !== 0x50 ||
      buf[offset + 1] !== 0x4b ||
      buf[offset + 2] !== 0x03 ||
      buf[offset + 3] !== 0x04
    ) {
      break;
    }
    const compressionMethod = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const entryName = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compressedSize;
    if (compressedSize === 0 || dataEnd > buf.length) break;

    const isDocXml =
      entryName === 'word/document.xml' ||
      entryName === 'xl/sharedStrings.xml' ||
      /^xl\/worksheets\/sheet\d+\.xml$/.test(entryName);

    if (isDocXml) {
      try {
        const slice = buf.subarray(dataStart, dataEnd);
        const xml =
          compressionMethod === 8
            ? inflateRawSync(slice).toString('utf8')
            : compressionMethod === 0
              ? slice.toString('utf8')
              : '';
        if (xml) {
          const textMatches = [...xml.matchAll(/<(?:w:t|t)(?:\s[^>]*)?>([^<]+)<\/(?:w:t|t)>/g)].map(
            (m) => m[1] ?? '',
          );
          if (textMatches.length > 0) {
            extractedTexts.push(sanitiseText(textMatches.join(' ')));
          }
        }
      } catch {
        // Skip malformed XML entries cleanly
      }
    }
    offset = dataEnd;
  }

  if (extractedTexts.length === 0) {
    return [{ pageNumber: 1, text: '', needsManualOcrReview: true }];
  }
  return extractedTexts.map((text, idx) => ({
    pageNumber: idx + 1,
    text,
    needsManualOcrReview: text.length < MIN_PRINTABLE_CHARS_PER_PAGE,
  }));
}

/** Pure, deterministic router extracting 1-based page text from plain text, PDF, or Office OOXML bytes. */
export function extractDocumentPages(
  buf: Buffer,
  mimeType: string | null | undefined,
): ExtractedDocumentPage[] {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime === 'application/pdf' || buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return extractPagesFromPdfBuffer(buf);
  }
  if (
    mime.includes('wordprocessingml') ||
    mime.includes('spreadsheetml') ||
    (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)
  ) {
    return extractPagesFromOoxmlBuffer(buf);
  }
  // Plain text / Markdown / CSV split on form-feed (\f) or 4 000-character page chunks
  const raw = buf.toString('utf8');
  const rawPages = raw.includes('\f') ? raw.split('\f') : [raw];
  return rawPages.map((chunk, idx) => {
    const text = sanitiseText(chunk);
    return {
      pageNumber: idx + 1,
      text,
      needsManualOcrReview: text.length < MIN_PRINTABLE_CHARS_PER_PAGE,
    };
  });
}

/**
 * Worker service performing authorised, sandboxed text extraction on public municipal research documents
 * stored in S3 (`bronze/public/research-documents/...`) with explicit OCR & untrusted-data warnings (Phase 2 §16).
 */
@Injectable()
export class ResearchDocumentExtractorService {
  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(PUBLIC_BRONZE_STORAGE) private readonly bronzeStorage: PublicBronzeStorage,
  ) {}

  async extractDocument(documentId: string): Promise<DocumentExtractionResult> {
    const db = this.workerDb.getPlatformClient();
    const repo = new ResearchKnowledgeRepository(db);

    return withSpan(
      'm360-worker',
      'research.document.extract',
      { 'm360.document_id': documentId },
      async () => {
        const doc = await repo.findDocumentById(documentId);
        if (!doc) throw new Error(`ResearchDocument "${documentId}" not found.`);
        if (!doc.storageKey) {
          await repo.recordDocumentExtraction({
            id: doc.id,
            status: DocumentExtractionStatus.manual_only,
            warning:
              'No uploaded file attached to this research document; register source page citations manually.',
          });
          return {
            documentId: doc.id,
            status: DocumentExtractionStatus.manual_only,
            pageCount: 0,
            pagesNeedingOcrReview: 0,
            warning: 'No uploaded file attached.',
          };
        }

        await repo.recordDocumentExtraction({
          id: doc.id,
          status: DocumentExtractionStatus.processing,
        });

        try {
          const bytes = await this.bronzeStorage.getResearchDocumentBytes(
            doc.storageKey,
            doc.sha256 ?? undefined,
          );
          if (!bytes) throw new Error(`Stored object "${doc.storageKey}" was not found.`);

          const pages = extractDocumentPages(bytes, doc.mimeType);
          const ocrNeeded = pages.filter((p) => p.needsManualOcrReview).length;
          const warning =
            ocrNeeded > 0
              ? `${DEFAULT_DOCUMENT_EXTRACTION_WARNING} (${ocrNeeded} of ${pages.length} page(s) yielded sparse/scanned text and require manual verification.)`
              : DEFAULT_DOCUMENT_EXTRACTION_WARNING;

          await repo.recordDocumentExtraction({
            id: doc.id,
            status: DocumentExtractionStatus.extracted,
            extractedPagesJson: pages as unknown as Prisma.InputJsonValue,
            warning,
          });

          return {
            documentId: doc.id,
            status: DocumentExtractionStatus.extracted,
            pageCount: pages.length,
            pagesNeedingOcrReview: ocrNeeded,
            warning,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Document extraction failed.';
          await repo.recordDocumentExtraction({
            id: doc.id,
            status: DocumentExtractionStatus.failed,
            warning: `Extraction failed (${msg}). Manual verification against the original source document is required.`,
          });
          throw err;
        }
      },
    );
  }
}
