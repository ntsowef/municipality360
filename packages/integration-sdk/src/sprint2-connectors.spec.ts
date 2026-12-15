import { deflateRawSync } from 'node:zlib';

import {
  createDefaultConnectorRegistry,
  ExcelFileConnector,
  GraphQlConnector,
  MapSecretResolver,
  parseXlsxBuffer,
  SftpConnector,
  SsrfSafeHttpClient,
  type ConnectorContext,
  type SftpRemoteFileEntry,
  type SftpTransport,
  type SourceRecordBatch,
} from './index.js';

/** Minimal pure-Node ZIP builder to produce real compressed OOXML .xlsx test buffers. */
function buildZip(entries: { name: string; content: string; compress?: boolean }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.from(entry.content, 'utf8');
    const compress = entry.compress !== false;
    const dataBuf = compress ? deflateRawSync(rawBuf) : rawBuf;
    const method = compress ? 8 : 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lh, nameBuf, dataBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(dataBuf.length, 20);
    ch.writeUInt32LE(rawBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);

    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildSampleXlsx(): Buffer {
  return buildZip([
    {
      name: 'xl/workbook.xml',
      content:
        '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="ServiceRequests" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content:
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    },
    {
      name: 'xl/sharedStrings.xml',
      content:
        '<?xml version="1.0"?><sst><si><t>ticket_no</t></si><si><t>department</t></si><si><t>priority_score</t></si><si><t>is_urgent</t></si><si><t>SYN-XLS-001</t></si><si><t>Water &amp; Sanitation</t></si><si><t>SYN-XLS-002</t></si></sst>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      content:
        '<?xml version="1.0"?><worksheet><sheetData>' +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="s"><v>5</v></c><c r="C2"><v>95</v></c><c r="D2" t="b"><v>1</v></c></row>' +
        '<row r="3"><c r="A3" t="s"><v>6</v></c><c r="B3" t="inlineStr"><is><t>Energy</t></is></c><c r="C3"><v>40</v></c><c r="D3" t="b"><v>0</v></c></row>' +
        '</sheetData></worksheet>',
    },
  ]);
}

describe('Phase 3 Sprint 2 Connectors (GraphQL, Excel zero-CVE, SFTP)', () => {
  it('registers all 9 Sprint 1 + Sprint 2 connectors in default registry', () => {
    const reg = createDefaultConnectorRegistry();
    expect(reg.listRegisteredTypes()).toEqual(
      expect.arrayContaining([
        'rest_api',
        'graphql',
        'webhook',
        'csv_file',
        'excel_file',
        'json_file',
        'sftp',
        'simulated_crm',
        'simulated_fsm',
      ]),
    );
  });

  it('GraphQlConnector enforces read-only queries, validates SSRF, tests connection, and cursor-paginates', async () => {
    const gql = new GraphQlConnector();
    let call = 0;
    const http = new SsrfSafeHttpClient({
      connectorKey: 'gql-test',
      allowedHosts: ['api.muni.gov.za'],
      dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
      fetchImpl: () => {
        call += 1;
        if (call === 1) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  tickets: {
                    edges: [{ node: { id: 'G-1', status: 'OPEN', updated: '2026-12-14T08:00:00Z' } }],
                    pageInfo: { hasNextPage: true, endCursor: 'cur-1' },
                  },
                },
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                tickets: {
                  edges: [{ node: { id: 'G-2', status: 'CLOSED', updated: '2026-12-14T09:00:00Z' } }],
                  pageInfo: { hasNextPage: false, endCursor: 'cur-2' },
                },
              },
            }),
            { status: 200 },
          ),
        );
      },
    });

    const ctx: ConnectorContext<any> = {
      tenantId: 't1',
      connectorId: 'c-gql',
      connectorCode: 'gql-crm',
      sourceSystemCode: 'crm',
      correlationId: 'corr-gql',
      config: {
        endpointUrl: 'https://api.muni.gov.za/graphql',
        allowedHosts: ['api.muni.gov.za'],
        persistedQueryDocument:
          'query ($first: Int, $after: String) { tickets(first: $first, after: $after) { edges { node { id } } } }',
        recordsPath: 'tickets.edges',
        cursorPath: 'tickets.pageInfo.endCursor',
        hasNextPagePath: 'tickets.pageInfo.hasNextPage',
        authType: 'bearer_token',
        secretRef: 'env:GQL_TOKEN',
        updatedAtField: 'updated',
        isSynthetic: true,
      },
      secrets: new MapSecretResolver({ 'env:GQL_TOKEN': 'tok-123' }),
      http,
    };

    // Rejects mutation document (AGENTS.md C3)
    const badMut = await gql.validateConfiguration({
      ...ctx,
      config: { ...ctx.config, persistedQueryDocument: 'mutation { deleteAll }' },
    });
    expect(badMut.valid).toBe(false);

    const batches: SourceRecordBatch[] = [];
    for await (const b of gql.fetchRecords(ctx)) batches.push(b);
    expect(batches).toHaveLength(2);
    expect(batches[0]!.records[0]!.externalId).toBe('G-1');
    expect(batches[1]!.records[0]!.externalId).toBe('G-2');

    const conn = await gql.testConnection(ctx);
    expect(conn.connected).toBe(true);
    const schema = await gql.discoverSchema(ctx);
    expect(schema.fields.some((f) => f.name === 'id')).toBe(true);
  });

  it('ExcelFileConnector parses real OOXML .xlsx archives without exceljs CVEs and blocks XXE', async () => {
    const xlsxBuf = buildSampleXlsx();
    const parsed = parseXlsxBuffer(xlsxBuf, { sheetName: 'ServiceRequests', headerRow: 1 });
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      ticket_no: 'SYN-XLS-001',
      department: 'Water & Sanitation',
      priority_score: 95,
      is_urgent: true,
    });
    expect(parsed[1]?.['department']).toBe('Energy');

    // XXE guard
    const xxeBuf = buildZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet/>',
        compress: false,
      },
    ]);
    expect(() => parseXlsxBuffer(xxeBuf)).toThrow(/DOCTYPE|ENTITY/i);

    const excel = new ExcelFileConnector();
    const ctx: ConnectorContext<any> = {
      tenantId: 't1',
      connectorId: 'c-xls',
      connectorCode: 'xls-crm',
      sourceSystemCode: 'crm',
      correlationId: 'corr-xls',
      config: {
        sheetName: 'ServiceRequests',
        headerRow: 1,
        idField: 'ticket_no',
        entityType: 'service_request',
        batchSize: 1,
        contentBase64: xlsxBuf.toString('base64'),
        isSynthetic: true,
      },
      secrets: new MapSecretResolver({}),
      http: new SsrfSafeHttpClient({ connectorKey: 'xls', allowedHosts: [] }),
    };

    expect((await excel.testConnection(ctx)).connected).toBe(true);
    const schema = await excel.discoverSchema(ctx);
    expect(schema.fields.map((f) => f.name)).toContain('ticket_no');

    const batches: SourceRecordBatch[] = [];
    for await (const b of excel.fetchRecords(ctx)) batches.push(b);
    expect(batches).toHaveLength(2);
    expect(batches[0]!.records[0]!.externalId).toBe('SYN-XLS-001');
  });

  it('SftpConnector enforces chroot & allowlist guards, streams CSV/JSON files, and archives on success', async () => {
    const renamed: [string, string][] = [];
    const mockTransport: SftpTransport = {
      connect: () => Promise.resolve(),
      listFiles: (): Promise<SftpRemoteFileEntry[]> =>
        Promise.resolve([
          { filename: 'extract-01.csv', size: 120, modifyTimeMs: Date.parse('2026-12-14T08:00:00Z') },
          { filename: 'ignored.txt', size: 10, modifyTimeMs: Date.parse('2026-12-14T08:00:00Z') },
        ]),
      readFile: () => Promise.resolve(Buffer.from('id,category\nSFTP-1,Water\nSFTP-2,Roads\n', 'utf8')),
      renameFile: (from, to) => {
        renamed.push([from, to]);
        return Promise.resolve();
      },
      close: () => Promise.resolve(),
    };

    const sftp = new SftpConnector(() => mockTransport);
    const ctx: ConnectorContext<any> = {
      tenantId: 't1',
      connectorId: 'c-sftp',
      connectorCode: 'sftp-drop',
      sourceSystemCode: 'billing',
      correlationId: 'corr-sftp',
      config: {
        host: 'sftp.muni.gov.za',
        port: 22,
        username: 'm360_ro',
        allowedHosts: ['sftp.muni.gov.za'],
        remoteDirectory: '/exports/daily',
        filePattern: '*.csv',
        secretRef: 'vault:sftp/muni-key',
        format: 'csv',
        archiveDirectory: '/exports/processed',
        acknowledgeOnSuccess: true,
        idField: 'id',
        entityType: 'service_request',
        isSynthetic: true,
      },
      secrets: new MapSecretResolver({ 'vault:sftp/muni-key': 'dummy-ssh-key' }),
      http: new SsrfSafeHttpClient({ connectorKey: 'sftp', allowedHosts: ['sftp.muni.gov.za'] }),
    };

    // Blocks directory traversal & non-allowlisted host
    const badPath = await sftp.validateConfiguration({
      ...ctx,
      config: { ...ctx.config, remoteDirectory: '/exports/../etc' },
    });
    expect(badPath.valid).toBe(false);
    const badHost = await sftp.validateConfiguration({
      ...ctx,
      config: { ...ctx.config, host: '169.254.169.254', allowedHosts: ['169.254.169.254'] },
    });
    expect(badHost.valid).toBe(false);

    expect((await sftp.testConnection(ctx)).connected).toBe(true);
    const batches: SourceRecordBatch[] = [];
    for await (const b of sftp.fetchRecords(ctx)) batches.push(b);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.records).toHaveLength(2);
    expect(renamed).toEqual([['/exports/daily/extract-01.csv', '/exports/processed/extract-01.csv']]);

    // SFTP JSON format, discoverSchema, acknowledgeFile, and error branches
    const jsonSftp = new SftpConnector(() => ({
      ...mockTransport,
      listFiles: () => Promise.resolve([{ filename: 'items.json', size: 80, modifyTimeMs: Date.now() }]),
      readFile: () =>
        Promise.resolve(Buffer.from(JSON.stringify([{ id: 'J-1', category: 'Energy' }]), 'utf8')),
    }));
    const jsonCtx = {
      ...ctx,
      config: { ...ctx.config, filePattern: '*.json', format: 'json' as const, acknowledgeOnSuccess: false },
    };
    const sftpSchema = await jsonSftp.discoverSchema(jsonCtx);
    expect(sftpSchema.fields.some((f) => f.name === 'id')).toBe(true);
    await jsonSftp.acknowledgeFile(jsonCtx, '/exports/daily/items.json');
    expect(renamed.some((r) => r[1] === '/exports/processed/items.json')).toBe(true);

    // Invalid config & missing secret error paths
    expect(
      (await sftp.testConnection({ ...ctx, config: { ...ctx.config, remoteDirectory: '../bad' } })).connected,
    ).toBe(false);
    expect((await sftp.testConnection({ ...ctx, secrets: new MapSecretResolver({}) })).connected).toBe(false);

    // GraphQL error branches (missing secret, GraphQL error response, api_key/basic/custom_header)
    const gql = new GraphQlConnector();
    const errHttp = new SsrfSafeHttpClient({
      connectorKey: 'gql-err',
      allowedHosts: ['api.muni.gov.za'],
      dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
      fetchImpl: () =>
        Promise.resolve(new Response(JSON.stringify({ errors: [{ message: 'Denied' }] }), { status: 200 })),
    });
    const gqlErrCtx: ConnectorContext<any> = {
      tenantId: 't1',
      connectorId: 'c-gql-2',
      connectorCode: 'gql-2',
      sourceSystemCode: 'crm',
      correlationId: 'c',
      config: {
        endpointUrl: 'https://api.muni.gov.za/graphql',
        allowedHosts: ['api.muni.gov.za'],
        persistedQueryDocument: 'query { items { id } }',
        recordsPath: 'items',
        authType: 'api_key',
        secretRef: 'env:GQL_API_KEY',
      },
      secrets: new MapSecretResolver({ 'env:GQL_API_KEY': 'val' }),
      http: errHttp,
    };
    expect((await gql.testConnection(gqlErrCtx)).status).toBe('degraded');
    expect(
      (await gql.testConnection({ ...gqlErrCtx, config: { ...gqlErrCtx.config, authType: 'basic' } })).status,
    ).toBe('degraded');
    expect(
      (
        await gql.testConnection({
          ...gqlErrCtx,
          config: { ...gqlErrCtx.config, authType: 'custom_header', customAuthHeader: 'x-custom' },
        })
      ).status,
    ).toBe('degraded');
    expect(
      (
        await gql.validateConfiguration({
          ...gqlErrCtx,
          config: { ...gqlErrCtx.config, secretRef: 'http://bad' },
        })
      ).valid,
    ).toBe(false);
    expect(
      (
        await gql.validateConfiguration({
          ...gqlErrCtx,
          config: { ...gqlErrCtx.config, secretRef: undefined },
        })
      ).valid,
    ).toBe(false);
    await expect(async () => {
      for await (const batch of gql.fetchRecords(gqlErrCtx)) {
        expect(batch).toBeUndefined();
      }
    }).rejects.toThrow(/Denied/);

    // Excel error paths (bad ZIP, missing sheet, empty config, uncompressed + default sheet + entity decoding)
    const excel = new ExcelFileConnector();
    expect(() => parseXlsxBuffer(Buffer.from('not-a-zip', 'utf8'))).toThrow(/ZIP\/XLSX/i);
    expect(() => parseXlsxBuffer(buildSampleXlsx(), { sheetName: 'NoSuchSheet' })).toThrow(/not found/i);
    expect((await excel.validateConfiguration({ ...ctx, config: { headerRow: -1 } as any })).valid).toBe(
      false,
    );
    expect((await excel.testConnection({ ...ctx, config: { headerRow: -1 } as any })).connected).toBe(false);
    const emptySchema = await excel.discoverSchema({ ...ctx, config: { idField: 'id' } });
    expect(emptySchema.sampleRecordCount).toBe(0);

    // Uncompressed workbook without sheetName (defaults to first sheet), numeric/hex entities & str/non-numeric cell types
    const uncompXlsx = buildZip([
      {
        name: 'xl/workbook.xml',
        compress: false,
        content:
          '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Main" r:id="rId1"/></sheets></workbook>',
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        compress: false,
        content:
          '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        compress: false,
        content:
          '<worksheet><sheetData>' +
          '<row r="1"><c r="A1" t="str"><v>id</v></c><c r="B1" t="str"><v>note</v></c><c r="D1" t="str"><v>code</v></c></row>' +
          '<row r="2"><c r="A2"><v>101</v></c><c r="B2" t="str"><v>&#65;&#x42;&lt;ok&gt;</v></c><c r="D2"><v>not-a-num</v></c></row>' +
          '</sheetData></worksheet>',
      },
    ]);
    const uncompRows = parseXlsxBuffer(uncompXlsx);
    expect(uncompRows[0]).toEqual({ id: 101, note: 'AB<ok>', col_3: null, code: 'not-a-num' });

    // Missing worksheet file in archive
    const missingSheetZip = buildZip([{ name: 'xl/workbook.xml', content: '<workbook/>', compress: false }]);
    expect(() => parseXlsxBuffer(missingSheetZip)).toThrow(/missing from XLSX/i);

    // Additional GraphQL edge branches (invalid config, network error, non-JSON, plain array without edges/node, authType=none, missing secret)
    expect(
      (
        await gql.testConnection({
          ...gqlErrCtx,
          config: { ...gqlErrCtx.config, persistedQueryDocument: 'mutation { x }' },
        })
      ).connected,
    ).toBe(false);
    const throwHttp = new SsrfSafeHttpClient({
      connectorKey: 'gql-throw',
      allowedHosts: ['api.muni.gov.za'],
      dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
      fetchImpl: () => Promise.reject(new Error('network down')),
    });
    expect((await gql.testConnection({ ...gqlErrCtx, http: throwHttp })).status).toBe('failing');
    const badJsonHttp = new SsrfSafeHttpClient({
      connectorKey: 'gql-badjson',
      allowedHosts: ['api.muni.gov.za'],
      dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
      fetchImpl: () => Promise.resolve(new Response('not json', { status: 200 })),
    });
    await expect(async () => {
      for await (const b of gql.fetchRecords({
        ...gqlErrCtx,
        config: { ...gqlErrCtx.config, authType: 'none', secretRef: undefined },
        http: badJsonHttp,
      })) {
        expect(b).toBeUndefined();
      }
    }).rejects.toThrow(/valid JSON/);
    await expect(async () => {
      for await (const b of gql.fetchRecords({ ...gqlErrCtx, secrets: new MapSecretResolver({}) })) {
        expect(b).toBeUndefined();
      }
    }).rejects.toThrow(/could not be resolved/);
    const plainArrHttp = new SsrfSafeHttpClient({
      connectorKey: 'gql-arr',
      allowedHosts: ['api.muni.gov.za'],
      dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
      fetchImpl: () =>
        Promise.resolve(
          new Response(JSON.stringify({ data: { items: [{ id: 42 }, { id: null }] } }), { status: 200 }),
        ),
    });
    const plainBatches: SourceRecordBatch[] = [];
    for await (const b of gql.fetchRecords({
      ...gqlErrCtx,
      config: { ...gqlErrCtx.config, authType: 'none', secretRef: undefined },
      http: plainArrHttp,
    })) {
      plainBatches.push(b);
    }
    expect(plainBatches[0]!.records[0]!.externalId).toBe('42');

    // Additional SFTP validation & error branches
    expect(
      (await sftp.validateConfiguration({ ...ctx, config: { ...ctx.config, secretRef: 'http://bad' } }))
        .valid,
    ).toBe(false);
    expect(
      (
        await sftp.validateConfiguration({
          ...ctx,
          config: { ...ctx.config, allowedHosts: ['other.gov.za'] },
        })
      ).valid,
    ).toBe(false);
    expect(
      (
        await sftp.validateConfiguration({
          ...ctx,
          config: { ...ctx.config, archiveDirectory: undefined, acknowledgeOnSuccess: true },
        })
      ).valid,
    ).toBe(false);
    await expect(async () => {
      for await (const b of sftp.fetchRecords({
        ...ctx,
        config: { ...ctx.config, allowedHosts: ['other.gov.za'] },
      })) {
        expect(b).toBeUndefined();
      }
    }).rejects.toThrow(/not in allowedHosts/);
    await expect(async () => {
      for await (const b of sftp.fetchRecords({ ...ctx, secrets: new MapSecretResolver({}) })) {
        expect(b).toBeUndefined();
      }
    }).rejects.toThrow(/could not be resolved/);
    await expect(async () => {
      for await (const b of sftp.fetchRecords({ ...ctx, config: { ...ctx.config, format: 'xml' } })) {
        expect(b).toBeUndefined();
      }
    }).rejects.toThrow(/XML over SFTP/);
    await expect(
      sftp.acknowledgeFile(
        { ...ctx, config: { ...ctx.config, archiveDirectory: undefined, acknowledgeOnSuccess: false } },
        '/exports/daily/a.csv',
      ),
    ).rejects.toThrow(/archiveDirectory/);
    await expect(
      sftp.acknowledgeFile({ ...ctx, secrets: new MapSecretResolver({}) }, '/exports/daily/a.csv'),
    ).rejects.toThrow(/could not be resolved/);
  });
});
