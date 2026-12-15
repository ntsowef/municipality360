import { deflateRawSync, deflateSync } from 'node:zlib';

import {
  extractDocumentPages,
  extractPagesFromOoxmlBuffer,
  extractPagesFromPdfBuffer,
} from './research-document-extractor.service';

function buildMinimalZipEntry(filename: string, content: Buffer): Buffer {
  const nameBuf = Buffer.from(filename, 'utf8');
  const compressed = deflateRawSync(content);
  const header = Buffer.alloc(30 + nameBuf.length);
  header.writeUInt32LE(0x04034b50, 0); // PK\x03\x04
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(8, 8); // deflate
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(content.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  nameBuf.copy(header, 30);
  return Buffer.concat([header, compressed]);
}

describe('ResearchDocumentExtractorService pure extractors (Phase 2 Sprint 5 §16)', () => {
  it('extracts multi-page plain text with 1-based page numbers and strips control characters', () => {
    const raw = Buffer.from(
      'Page 1: Municipal IDP Water Loss Target 28%\x00\x07\fPage 2: Capital Budget R6.6bn',
      'utf8',
    );
    const pages = extractDocumentPages(raw, 'text/plain');
    expect(pages).toHaveLength(2);
    expect(pages[0]?.pageNumber).toBe(1);
    expect(pages[0]?.text).toContain('Water Loss Target 28%');
    expect(pages[0]?.needsManualOcrReview).toBe(false);
    expect(pages[1]?.pageNumber).toBe(2);
    expect(pages[1]?.text).toContain('Capital Budget R6.6bn');
  });

  it('extracts FlateDecode PDF text streams and flags scanned image-only PDFs for manual OCR review', () => {
    const pdfStream = deflateSync(
      Buffer.from('BT /F1 12 Tf (Annual Report FY2023 Repairs & Maintenance R1.49bn) Tj ET', 'latin1'),
    );
    const pdf = Buffer.concat([
      Buffer.from(
        '%PDF-1.4\n1 0 obj\n<< /Length ' + String(pdfStream.length) + ' /Filter /FlateDecode >>\nstream\n',
        'latin1',
      ),
      pdfStream,
      Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
    ]);
    const pages = extractPagesFromPdfBuffer(pdf);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.text).toContain('Annual Report FY2023 Repairs & Maintenance R1.49bn');
    expect(pages[0]?.needsManualOcrReview).toBe(false);

    // Scanned PDF with no BT/ET text operators -> flagged for manual OCR review
    const scannedPdf = Buffer.from('%PDF-1.4\n%%EOF', 'latin1');
    const scannedPages = extractPagesFromPdfBuffer(scannedPdf);
    expect(scannedPages).toHaveLength(1);
    expect(scannedPages[0]?.needsManualOcrReview).toBe(true);
  });

  it('extracts text runs from Office OOXML (.docx) word/document.xml entries safely', () => {
    const xml = Buffer.from(
      '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>Metro Trading Services Reform Business Plan 2026</w:t></w:r></w:p></w:body></w:document>',
      'utf8',
    );
    const docx = buildMinimalZipEntry('word/document.xml', xml);
    const pages = extractPagesFromOoxmlBuffer(docx);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.text).toBe('Metro Trading Services Reform Business Plan 2026');
    expect(pages[0]?.needsManualOcrReview).toBe(false);
  });
});
