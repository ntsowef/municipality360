import {
  canonicalAssetReferenceSchema,
  canonicalServiceRequestSchema,
  canonicalWorkOrderSchema,
  computeMappingConfigHash,
  DEFAULT_SYNTH_ASSET_MAPPING,
  DEFAULT_SYNTH_CRM_MAPPING,
  DEFAULT_SYNTH_FSM_MAPPING,
  evaluateCanonicalUpdateOrder,
  executeDeclarativeMapping,
  getSafePath,
  validateMappingDefinition,
  type DeclarativeMappingConfig,
} from './index.js';

describe('@m360/canonical-models', () => {
  describe('Canonical entity schemas', () => {
    it('validates ServiceRequest, WorkOrder, and AssetReference payloads', () => {
      const sr = canonicalServiceRequestSchema.parse({
        externalReference: 'SYN-NMA-SR-001',
        serviceCategory: 'Water',
        priority: 'high',
        normalisedStatus: 'open',
        reportedAt: '2026-12-14T08:00:00Z',
        latitude: -33.9608,
        longitude: 25.6022,
      });
      expect(sr.externalReference).toBe('SYN-NMA-SR-001');

      const wo = canonicalWorkOrderSchema.parse({
        externalWorkOrderRef: 'SYN-NMA-WO-001',
        relatedServiceRequestRefs: ['SYN-NMA-SR-001'],
        workCategory: 'Water Reticulation',
        normalisedStatus: 'in_progress',
      });
      expect(wo.relatedServiceRequestRefs).toEqual(['SYN-NMA-SR-001']);

      const asset = canonicalAssetReferenceSchema.parse({
        externalAssetRef: 'SYN-NMA-AST-001',
        assetCategory: 'Pump Station',
        assetName: 'North End Booster Pump',
      });
      expect(asset.operationalStatus).toBe('active');
    });
  });

  describe('Temporal ordering, out-of-order protection & legitimate reopening', () => {
    it('allows initial creation and forward status transitions', () => {
      const created = evaluateCanonicalUpdateOrder(null, {
        normalisedStatus: 'open',
        incomingEventAt: '2026-12-14T08:00:00Z',
      });
      expect(created.applyCanonicalUpdate).toBe(true);
      expect(created.eventType).toBe('record.created');

      const progressed = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'open', lastSourceEventAt: '2026-12-14T08:00:00Z', recordVersion: 1 },
        { normalisedStatus: 'in_progress', incomingEventAt: '2026-12-14T09:00:00Z' },
      );
      expect(progressed.applyCanonicalUpdate).toBe(true);
      expect(progressed.outOfOrderIgnored).toBe(false);
      expect(progressed.eventType).toBe('status.changed');

      const sameStatus = evaluateCanonicalUpdateOrder(
        {
          normalisedStatus: 'in_progress',
          lastSourceEventAt: new Date('2026-12-14T09:00:00Z'),
          recordVersion: 2,
        },
        { normalisedStatus: 'in_progress', incomingEventAt: new Date('2026-12-14T09:30:00Z') },
      );
      expect(sameStatus.applyCanonicalUpdate).toBe(true);
      expect(sameStatus.eventType).toBe('record.updated');
    });

    it('blocks delayed out-of-order events from overwriting newer canonical records', () => {
      const decision = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'resolved', lastSourceEventAt: '2026-12-14T12:00:00Z', recordVersion: 3 },
        { normalisedStatus: 'in_progress', incomingEventAt: '2026-12-14T10:00:00Z' },
      );
      expect(decision.applyCanonicalUpdate).toBe(false);
      expect(decision.outOfOrderIgnored).toBe(true);
      expect(decision.eventType).toBe('event.out_of_order_ignored');
    });

    it('supports legitimate reopening and approved status reversals while blocking unapproved regressions', () => {
      // Legitimate reopening with newer timestamp
      const reopened = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'closed', lastSourceEventAt: '2026-12-14T12:00:00Z', recordVersion: 4 },
        { normalisedStatus: 'reopened', incomingEventAt: '2026-12-14T14:00:00Z' },
      );
      expect(reopened.applyCanonicalUpdate).toBe(true);
      expect(reopened.isReopening).toBe(true);
      expect(reopened.eventType).toBe('status.reopened');

      // Approved reversal from closed -> in_progress
      const approved = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'closed', lastSourceEventAt: '2026-12-14T12:00:00Z', recordVersion: 4 },
        {
          normalisedStatus: 'in_progress',
          incomingEventAt: '2026-12-14T13:00:00Z',
          approvalRef: 'APR-2026-09',
        },
      );
      expect(approved.applyCanonicalUpdate).toBe(true);
      expect(approved.isReopening).toBe(true);
      expect(approved.isStatusReversal).toBe(true);

      // Unapproved regression from resolved -> open blocked
      const unapproved = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'resolved', lastSourceEventAt: '2026-12-14T12:00:00Z', recordVersion: 4 },
        { normalisedStatus: 'open', incomingEventAt: '2026-12-14T13:00:00Z' },
      );
      expect(unapproved.applyCanonicalUpdate).toBe(false);
      expect(unapproved.outOfOrderIgnored).toBe(true);

      // Cancelled reversal requires approvalRef
      const cancelBlocked = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'cancelled', lastSourceEventAt: '2026-12-14T12:00:00Z', recordVersion: 2 },
        { normalisedStatus: 'open', incomingEventAt: '2026-12-14T13:00:00Z' },
      );
      expect(cancelBlocked.applyCanonicalUpdate).toBe(false);

      const cancelApproved = evaluateCanonicalUpdateOrder(
        { normalisedStatus: 'cancelled', lastSourceEventAt: '2026-12-14T12:00:00Z', recordVersion: 2 },
        {
          normalisedStatus: 'open',
          incomingEventAt: '2026-12-14T13:00:00Z',
          approvalRef: 'SUP-REV-01',
        },
      );
      expect(cancelApproved.applyCanonicalUpdate).toBe(true);
      expect(cancelApproved.isStatusReversal).toBe(true);
    });
  });

  describe('Declarative mapping validation & safety', () => {
    it('validates all baseline templates and computes deterministic SHA-256 hashes', () => {
      expect(validateMappingDefinition(DEFAULT_SYNTH_CRM_MAPPING).valid).toBe(true);
      expect(validateMappingDefinition(DEFAULT_SYNTH_FSM_MAPPING).valid).toBe(true);
      expect(validateMappingDefinition(DEFAULT_SYNTH_ASSET_MAPPING).valid).toBe(true);

      const h1 = computeMappingConfigHash(DEFAULT_SYNTH_CRM_MAPPING);
      const h2 = computeMappingConfigHash({ ...DEFAULT_SYNTH_CRM_MAPPING });
      expect(h1).toHaveLength(64);
      expect(h1).toBe(h2);
    });

    it('rejects prototype pollution paths, unpermitted defaults, duplicate targets, missing value maps, and unmapped required fields', () => {
      const badPrototype = validateMappingDefinition({
        targetEntity: 'service_request',
        fields: [
          { sourcePath: '__proto__.polluted', targetField: 'externalReference', targetType: 'string' },
        ],
      });
      expect(badPrototype.valid).toBe(false);
      expect(getSafePath({ a: { b: 1 } }, '__proto__.toString')).toBeUndefined();

      const badRules = validateMappingDefinition(
        {
          targetEntity: 'service_request',
          fields: [
            {
              sourcePath: 'missing_in_schema',
              targetField: 'externalReference',
              targetType: 'string',
              defaultValue: 'FORBIDDEN',
              allowDefault: false,
            },
            {
              sourcePath: 'other',
              targetField: 'externalReference',
              targetType: 'string',
              valueMapField: 'does_not_exist',
            },
            {
              targetField: 'customUnregisteredField',
              targetType: 'string',
            },
          ],
        },
        ['ticket_no', 'created_on'],
      );
      expect(badRules.valid).toBe(false);
      const codes = badRules.issues.map((i) => i.code);
      expect(codes).toContain('DEFAULT_NOT_EXPLICITLY_PERMITTED');
      expect(codes).toContain('DUPLICATE_TARGET_FIELD');
      expect(codes).toContain('MISSING_VALUE_MAP');
      expect(codes).toContain('MISSING_SOURCE_PATH');
      expect(codes).toContain('UNKNOWN_CANONICAL_FIELD');
      expect(codes).toContain('SOURCE_FIELD_NOT_IN_SCHEMA');
      expect(codes).toContain('REQUIRED_CANONICAL_FIELD_UNMAPPED');
    });
  });

  describe('Declarative mapping execution engine', () => {
    it('maps SynthCRM records with SAST->UTC timezone conversion, value maps, coalescing, and defaults', () => {
      const batch = executeDeclarativeMapping(DEFAULT_SYNTH_CRM_MAPPING, [
        {
          ticket_no: '  SYN-NMA-001  ',
          department: 'Water & Sanitation',
          service_category: 'Water Leak',
          priority: 'urgent',
          source_status: 'IN_PROGRESS',
          created_on: '2026-12-14T10:30:00', // Local SAST (UTC+2) -> 08:30:00Z!
          location: { lat: '-33.9608', lng: '25.6022' },
          ward: 'Ward 5',
        },
        {
          // Missing ticket_no -> error
          service_category: 'Roads',
          created_on: '2026-12-14T11:00:00',
        },
      ]);

      expect(batch.totalRecords).toBe(2);
      expect(batch.succeededCount).toBe(1);
      expect(batch.failedCount).toBe(1);

      const ok = batch.results[0]!;
      expect(ok.success).toBe(true);
      expect(ok.mapped['externalReference']).toBe('SYN-NMA-001');
      expect(ok.mapped['priority']).toBe('critical');
      expect(ok.mapped['normalisedStatus']).toBe('in_progress');
      expect(ok.mapped['reportedAt']).toBe('2026-12-14T08:30:00.000Z');
      expect(ok.mapped['latitude']).toBe(-33.9608);
      expect(ok.mapped['longitude']).toBe(25.6022);

      const bad = batch.results[1]!;
      expect(bad.success).toBe(false);
      expect(bad.issues.some((i) => i.code === 'MISSING_REQUIRED_FIELD')).toBe(true);
    });

    it('supports all declarative transforms, types, conditional operators, and reference lookups', () => {
      const cfg: DeclarativeMappingConfig = {
        targetEntity: 'work_order',
        version: 1,
        defaultTimezone: 'Africa/Johannesburg',
        fields: [
          {
            sourcePath: 'raw_id',
            targetField: 'externalWorkOrderRef',
            targetType: 'string',
            required: true,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [
              { op: 'trim' },
              { op: 'upper' },
              { op: 'replace_literal', search: ' ', replace: '-' },
              { op: 'prefix', value: 'WO-' },
              { op: 'suffix', value: '-SA' },
            ],
          },
          {
            sourcePath: 'cat',
            targetField: 'workCategory',
            targetType: 'string',
            required: true,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [
              { op: 'lower' },
              {
                op: 'if_in',
                values: ['pipe', 'valve'],
                thenValue: 'Water Reticulation',
                elseValue: 'General',
              },
            ],
          },
          {
            sourcePath: 'dept_code',
            targetField: 'orgUnitId',
            targetType: 'string',
            required: false,
            lookupDomain: 'org_unit',
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'ward_code',
            targetField: 'geoAreaId',
            targetType: 'string',
            required: false,
            lookupDomain: 'geo_area',
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'sr_ref',
            targetField: 'relatedServiceRequestRefs',
            targetType: 'string_array',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'split', delimiter: ';', trimItems: true }],
          },
          {
            sourcePath: 'flag',
            targetField: 'normalisedStatus',
            targetType: 'string',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'if_equals', match: true, thenValue: 'completed', elseValue: 'created' }],
          },
          {
            sourcePath: null,
            targetField: 'resolutionSummary',
            targetType: 'string',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'concat_fields', paths: ['part_a', 'part_b'], separator: ' / ' }],
          },
          {
            sourcePath: 'maybe_note',
            targetField: 'assignedTeamRef',
            targetType: 'string',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'if_missing', thenValue: 'UNASSIGNED-TEAM' }],
          },
          {
            sourcePath: 'ev_flag',
            targetField: 'approvalRef',
            targetType: 'string',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'if_present', thenValue: 'APPROVED', elseValue: null }],
          },
          {
            sourcePath: 'sched_date',
            targetField: 'scheduledAt',
            targetType: 'date',
            sourceDateFormat: 'dd/MM/yyyy',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'meta_count',
            targetField: 'extAttributes',
            targetType: 'json',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
        ],
        valueMaps: {},
      };

      const res = executeDeclarativeMapping(
        cfg,
        [
          {
            raw_id: '  ab 12  ',
            cat: 'PIPE',
            dept_code: 'WATER-ENT',
            ward_code: 'UNKNOWN-WARD',
            sr_ref: 'SR-1; SR-2',
            flag: true,
            part_a: 'Fixed',
            part_b: 'Tested',
            ev_flag: 'yes',
            sched_date: '14/12/2026',
            meta_count: { pipes: 2 },
          },
        ],
        {
          orgUnitsByKey: { 'WATER-ENT': '019b1000-0000-7000-8000-000000000010' },
          geoAreasByKey: { 'WARD-1': '019b1000-0000-7000-8000-000000000020' },
        },
      );

      expect(res.succeededCount).toBe(1);
      expect(res.warningCount).toBe(1); // UNKNOWN-WARD lookup warning
      const row = res.results[0]!;
      expect(row.mapped['externalWorkOrderRef']).toBe('WO-AB-12-SA');
      expect(row.mapped['workCategory']).toBe('Water Reticulation');
      expect(row.mapped['orgUnitId']).toBe('019b1000-0000-7000-8000-000000000010');
      expect(row.mapped['geoAreaId']).toBeNull();
      expect(row.mapped['relatedServiceRequestRefs']).toEqual(['SR-1', 'SR-2']);
      expect(row.mapped['normalisedStatus']).toBe('completed');
      expect(row.mapped['resolutionSummary']).toBe('Fixed / Tested');
      expect(row.mapped['assignedTeamRef']).toBe('UNASSIGNED-TEAM');
      expect(row.mapped['approvalRef']).toBe('APPROVED');
      expect(row.mapped['scheduledAt']).toBe('2026-12-13'); // 2026-12-14 00:00 SAST -> 2026-12-13T22:00Z
    });

    it('reports type conversion and unmapped required enum errors cleanly', () => {
      const cfg: DeclarativeMappingConfig = {
        targetEntity: 'asset_reference',
        version: 1,
        defaultTimezone: 'Africa/Johannesburg',
        fields: [
          {
            sourcePath: 'id',
            targetField: 'externalAssetRef',
            targetType: 'integer',
            required: true,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'is_op',
            targetField: 'assetCategory',
            targetType: 'boolean',
            required: true,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'lat',
            targetField: 'latitude',
            targetType: 'decimal',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'dt',
            targetField: 'sourceUpdatedAt',
            targetType: 'datetime',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'st',
            targetField: 'operationalStatus',
            targetType: 'string',
            required: true,
            valueMapField: 'strict_status',
            caseInsensitiveValueMap: false,
            allowDefault: false,
            transforms: [],
          },
        ],
        valueMaps: {
          strict_status: [{ sourceValue: 'OK', targetValue: 'active', isDefault: false }],
        },
      };

      const res = executeDeclarativeMapping(cfg, [
        { id: 'not-int', is_op: 'maybe', lat: 'not-dec', dt: 'bad-date', st: 'BAD' },
        { id: '42', is_op: 'yes', lat: '-26.2041', dt: new Date('2026-12-14T10:00:00Z'), st: 'OK' },
      ]);

      expect(res.failedCount).toBe(1);
      expect(res.succeededCount).toBe(1);
      expect(res.results[0]!.issues.map((i) => i.code)).toEqual(
        expect.arrayContaining(['TYPE_CONVERSION_FAILED', 'UNMAPPED_ENUM_VALUE']),
      );
      expect(res.results[1]!.mapped['externalAssetRef']).toBe(42);
      expect(res.results[1]!.mapped['assetCategory']).toBe(true);
    });

    it('covers edge branches: SQL dates, non-string dates, false booleans, array/non-string string_array, external_reference lookup, and default valueMap fallback', () => {
      const cfg: DeclarativeMappingConfig = {
        targetEntity: 'work_order',
        version: 1,
        defaultTimezone: 'Africa/Johannesburg',
        fields: [
          {
            sourcePath: 'ref',
            targetField: 'externalWorkOrderRef',
            targetType: 'string',
            required: true,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'coalesce_fields', fallbackPaths: ['alt_ref'] }],
          },
          {
            sourcePath: 'sql_ts',
            targetField: 'startedAt',
            targetType: 'datetime',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'bad_ts_num',
            targetField: 'completedAt',
            targetType: 'datetime',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'bool_val',
            targetField: 'approvalRef',
            targetType: 'boolean',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'arr_val',
            targetField: 'completionEvidenceRefs',
            targetType: 'string_array',
            required: false,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'sr_link',
            targetField: 'assetReferenceCode',
            targetType: 'string',
            required: true,
            lookupDomain: 'external_reference',
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'st',
            targetField: 'normalisedStatus',
            targetType: 'string',
            required: false,
            valueMapField: 'st_map',
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [],
          },
          {
            sourcePath: 'cat',
            targetField: 'workCategory',
            targetType: 'string',
            required: true,
            caseInsensitiveValueMap: true,
            allowDefault: false,
            transforms: [{ op: 'if_equals', match: 'X', thenValue: 'Matched' }],
          },
        ],
        valueMaps: {
          st_map: [{ sourceValue: 'DONE', targetValue: 'completed', isDefault: true }],
        },
      };

      const res = executeDeclarativeMapping(
        cfg,
        [
          {
            alt_ref: 'WO-FALLBACK',
            sql_ts: '2026-12-14 08:00:00',
            bad_ts_num: 12345,
            bool_val: 'false',
            arr_val: ['ev-1', 'ev-2'],
            sr_link: 'SR-1',
            st: 'UNLISTED',
            cat: 'Y',
          },
          {
            ref: 'WO-2',
            bool_val: true,
            arr_val: { bad: true },
            sr_link: 'MISSING-SR',
            cat: 'X',
          },
          {
            ref: 'WO-3',
            sql_ts: '   ',
            bool_val: false,
            arr_val: 'single-item',
            sr_link: 'SR-1',
            cat: 'X',
          },
        ],
        { externalRefsByKey: { 'SR-1': '019b1000-0000-7000-8000-000000000099' } },
      );

      expect(res.results[0]!.mapped['externalWorkOrderRef']).toBe('WO-FALLBACK');
      expect(res.results[0]!.mapped['startedAt']).toBe('2026-12-14T06:00:00.000Z');
      expect(res.results[0]!.mapped['approvalRef']).toBe(false);
      expect(res.results[0]!.mapped['completionEvidenceRefs']).toEqual(['ev-1', 'ev-2']);
      expect(res.results[0]!.mapped['assetReferenceCode']).toBe('019b1000-0000-7000-8000-000000000099');
      expect(res.results[0]!.mapped['normalisedStatus']).toBe('completed');
      expect(res.results[1]!.issues.some((i) => i.code === 'LOOKUP_NOT_FOUND')).toBe(true);
      expect(res.results[1]!.issues.some((i) => i.code === 'TYPE_CONVERSION_FAILED')).toBe(true);
      expect(res.results[2]!.mapped['completionEvidenceRefs']).toEqual(['single-item']);
      expect(res.results[2]!.mapped['approvalRef']).toBe(false);
    });
  });
});
