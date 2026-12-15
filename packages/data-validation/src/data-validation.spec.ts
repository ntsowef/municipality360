import {
  computeSourceSchemaHash,
  computeValidationRuleHash,
  DEFAULT_DATA_QUALITY_RULES,
  evaluateDataQualityBatch,
  evaluateSchemaCompatibility,
  validatePayloadAgainstSchema,
  type RegistrySchemaField,
  type ValidationRuleSpec,
} from './index.js';

describe('@m360/data-validation', () => {
  describe('Schema Registry compatibility & payload validation', () => {
    const v1: RegistrySchemaField[] = [
      { name: 'ticket_no', dataType: 'string', required: true, nullable: false, hasDefault: false },
      { name: 'count', dataType: 'integer', required: false, nullable: true, hasDefault: false },
      {
        name: 'status',
        dataType: 'enum',
        required: true,
        nullable: false,
        hasDefault: false,
        enumValues: ['OPEN', 'CLOSED'],
      },
    ];

    it('computes deterministic SHA-256 schema hashes independent of field order', () => {
      const h1 = computeSourceSchemaHash(v1);
      const h2 = computeSourceSchemaHash([...v1].reverse());
      expect(h1).toHaveLength(64);
      expect(h1).toBe(h2);
    });

    it('allows backward-compatible additions and widening while blocking breaking removals and tightening', () => {
      const compatibleV2: RegistrySchemaField[] = [
        ...v1.map((f) =>
          f.name === 'count'
            ? { ...f, dataType: 'decimal' as const }
            : f.name === 'status'
              ? { ...f, enumValues: ['OPEN', 'CLOSED', 'REOPENED'] }
              : f,
        ),
        { name: 'ward', dataType: 'string', required: false, nullable: true, hasDefault: false },
      ];
      const backReport = evaluateSchemaCompatibility(v1, compatibleV2, 'backward');
      expect(backReport.compatible).toBe(true);
      expect(backReport.nonBreakingChanges.length).toBeGreaterThanOrEqual(3);

      // In forward mode, adding an enum value and widening a type are flagged breaking
      const fwdReport = evaluateSchemaCompatibility(v1, compatibleV2, 'forward');
      expect(fwdReport.compatible).toBe(false);

      // Breaking backward changes: removed field, required field without default, type change, enum value removed, nullable->non-null
      const breakingV2: RegistrySchemaField[] = [
        { name: 'ticket_no', dataType: 'integer', required: true, nullable: false, hasDefault: false },
        { name: 'count', dataType: 'integer', required: true, nullable: false, hasDefault: false },
        { name: 'new_mandatory', dataType: 'string', required: true, nullable: false, hasDefault: false },
      ];
      const breakReport = evaluateSchemaCompatibility(v1, breakingV2, 'backward');
      expect(breakReport.compatible).toBe(false);
      const types = breakReport.breakingChanges.map((c) => c.changeType);
      expect(types).toEqual(
        expect.arrayContaining([
          'field_removed',
          'type_changed',
          'nullability_tightened',
          'required_tightened',
          'field_added_required',
        ]),
      );

      // Mode 'none' permits any evolution
      expect(evaluateSchemaCompatibility(v1, breakingV2, 'none').compatible).toBe(true);
    });

    it('validates incoming Bronze payloads against registered schema and surfaces unexpected drift fields', () => {
      const ok = validatePayloadAgainstSchema(v1, {
        ticket_no: 'T-1',
        count: 5,
        status: 'OPEN',
        extra_col: 'drift!',
      });
      expect(ok.valid).toBe(true);
      expect(ok.unexpectedFields).toEqual(['extra_col']);

      const bad = validatePayloadAgainstSchema(v1, {
        count: 'not-a-number',
        status: 'UNKNOWN_STATUS',
      });
      expect(bad.valid).toBe(false);
      expect(bad.missingRequiredFields).toEqual(['ticket_no']);
      expect(bad.typeErrors[0]?.field).toBe('count');
      expect(bad.enumErrors[0]?.field).toBe('status');
    });
  });

  describe('8-Dimension Data Quality Engine', () => {
    it('evaluates ServiceRequest rules, detects geo/date/duplicate defects, and leaves accuracyScore NULL when unverified', () => {
      const srRules = DEFAULT_DATA_QUALITY_RULES.filter((r) => r.targetEntity === 'service_request');
      const now = new Date('2026-12-14T10:00:00Z');
      const report = evaluateDataQualityBatch(
        [
          {
            sourceRecordRef: 'SR-OK',
            payload: {
              externalReference: 'SR-OK',
              serviceCategory: 'Water',
              reportedAt: '2026-12-14T08:00:00Z',
              resolvedAt: '2026-12-14T09:00:00Z',
              latitude: -33.9608,
              longitude: 25.6022,
            },
          },
          {
            // Missing externalReference -> rejected
            sourceRecordRef: 'SR-MISSING',
            payload: {
              externalReference: '',
              serviceCategory: 'Water',
              reportedAt: '2026-12-14T08:00:00Z',
            },
          },
          {
            // Null Island (0, 0) coordinates -> quarantined
            sourceRecordRef: 'SR-BAD-GEO',
            payload: {
              externalReference: 'SR-BAD-GEO',
              serviceCategory: 'Energy',
              reportedAt: '2026-12-14T08:00:00Z',
              latitude: 0,
              longitude: 0,
            },
          },
          {
            // Future timestamp -> valid_with_warnings
            sourceRecordRef: 'SR-FUTURE',
            payload: {
              externalReference: 'SR-FUTURE',
              serviceCategory: 'Roads',
              reportedAt: '2026-12-14T12:00:00Z',
            },
          },
        ],
        srRules,
        { now },
      );

      expect(report.totalRecords).toBe(4);
      expect(report.validCount).toBe(1);
      expect(report.rejectedCount).toBe(1);
      expect(report.quarantinedCount).toBe(1);
      expect(report.validWithWarningsCount).toBe(1);
      expect(report.records[0]!.shouldPersistToCanonical).toBe(true);
      expect(report.records[1]!.shouldPersistToCanonical).toBe(false);
      expect(report.records[2]!.shouldPersistToCanonical).toBe(false);
      expect(report.records[3]!.shouldPersistToCanonical).toBe(true);
      // Accuracy MUST remain null when no authoritative reference exists (Phase 3 §14)
      expect(report.dimensionScores.accuracy.scorePct).toBeNull();
      expect(report.dimensionScores.completeness.scorePct).not.toBeNull();
    });

    it('enforces WorkOrder completion>=start consistency with approved explanation bypass and SR referential integrity', () => {
      const woRules = DEFAULT_DATA_QUALITY_RULES.filter((r) => r.targetEntity === 'work_order');
      const report = evaluateDataQualityBatch(
        [
          {
            sourceRecordRef: 'WO-1',
            payload: {
              externalWorkOrderRef: 'WO-1',
              startedAt: '2026-12-14T10:00:00Z',
              completedAt: '2026-12-14T09:00:00Z', // precedes start, no approval -> quarantined
              relatedServiceRequestRefs: ['SR-VALID'],
            },
          },
          {
            sourceRecordRef: 'WO-2',
            payload: {
              externalWorkOrderRef: 'WO-2',
              startedAt: '2026-12-14T10:00:00Z',
              completedAt: '2026-12-14T09:00:00Z',
              approvalRef: 'SUP-EXPLAIN-01', // approved explanation -> valid_with_warnings
              relatedServiceRequestRefs: ['SR-MISSING'],
            },
          },
          {
            sourceRecordRef: 'WO-2',
            payload: {
              externalWorkOrderRef: 'WO-2', // duplicate in same batch!
              startedAt: '2026-12-14T08:00:00Z',
              completedAt: '2026-12-14T09:00:00Z',
              relatedServiceRequestRefs: ['SR-VALID'],
            },
          },
        ],
        woRules,
        { serviceRequests: new Set(['SR-VALID']) },
      );

      expect(report.records[0]!.classification).toBe('quarantined');
      expect(report.records[1]!.classification).toBe('valid_with_warnings');
      expect(report.records[1]!.reasonCodes).toContain('DQ-WO-003');
      expect(report.records[2]!.reasonCodes).toContain('DQ-WO-004');
    });

    it('supports enum_in, numeric_range, and accuracy verification (pending_verification when unverified, scored when ref supplied)', () => {
      const customRules: ValidationRuleSpec[] = [
        {
          code: 'DQ-CUST-ENUM',
          name: 'Priority allowed',
          targetEntity: 'service_request',
          dimension: 'validity',
          severity: 'error',
          failureOutcome: 'rejected',
          definition: {
            kind: 'enum_in',
            field: 'priority',
            allowedValues: ['low', 'medium', 'high'],
            allowNull: false,
          },
        },
        {
          code: 'DQ-CUST-NUM',
          name: 'Estimated hours range',
          targetEntity: 'service_request',
          dimension: 'validity',
          severity: 'error',
          failureOutcome: 'rejected',
          definition: { kind: 'numeric_range', field: 'hours', min: 0, max: 100, allowNull: false },
        },
        {
          code: 'DQ-CUST-ACC',
          name: 'Authoritative ward register accuracy check',
          targetEntity: 'service_request',
          dimension: 'accuracy',
          severity: 'warning',
          failureOutcome: 'pending_verification',
          definition: {
            kind: 'reference_exists',
            field: 'ward',
            referenceSet: 'accuracy_reference',
            requireNonEmpty: true,
          },
        },
      ];

      expect(computeValidationRuleHash(customRules[0]!.definition)).toHaveLength(64);

      // Without authoritative accuracy reference -> pending_verification & accuracyScore === null
      const unverified = evaluateDataQualityBatch(
        [{ sourceRecordRef: 'R1', payload: { priority: 'high', hours: 10, ward: 'W1' } }],
        customRules,
      );
      expect(unverified.records[0]!.classification).toBe('pending_verification');
      expect(unverified.dimensionScores.accuracy.scorePct).toBeNull();

      // With authoritative accuracy reference -> accuracy scored accurately!
      const verified = evaluateDataQualityBatch(
        [
          { sourceRecordRef: 'R1', payload: { priority: 'high', hours: 10, ward: 'W1' } },
          { sourceRecordRef: 'R2', payload: { priority: 'bad', hours: 999, ward: 'W999' } },
        ],
        customRules,
        { accuracyReference: new Set(['W1']) },
      );
      expect(verified.records[0]!.classification).toBe('valid');
      expect(verified.records[1]!.classification).toBe('rejected');
      expect(verified.dimensionScores.accuracy.scorePct).toBe('50.00');
    });

    it('covers schema type validators, identical compatibility, enum removal, and DQ edge branches', () => {
      const richSchema: RegistrySchemaField[] = [
        { name: 'd', dataType: 'date', required: false, nullable: false, hasDefault: false },
        { name: 'b', dataType: 'boolean', required: false, nullable: true, hasDefault: false },
        { name: 'obj', dataType: 'object', required: false, nullable: true, hasDefault: false },
        { name: 'arr', dataType: 'array', required: false, nullable: true, hasDefault: false },
        { name: 'n', dataType: 'number', required: false, nullable: true, hasDefault: false },
        {
          name: 'e',
          dataType: 'enum',
          required: false,
          nullable: true,
          hasDefault: false,
          enumValues: ['A', 'B'],
        },
      ];
      expect(evaluateSchemaCompatibility(richSchema, richSchema, 'backward').summary).toContain('identical');
      const enumRemoved = evaluateSchemaCompatibility(
        richSchema,
        richSchema.map((f) => (f.name === 'e' ? { ...f, enumValues: ['A'] } : f)),
        'full',
      );
      expect(enumRemoved.compatible).toBe(false);
      expect(enumRemoved.breakingChanges.some((c) => c.changeType === 'enum_value_removed')).toBe(true);

      const validPayload = validatePayloadAgainstSchema(richSchema, {
        d: '2026-12-14',
        b: true,
        obj: { x: 1 },
        arr: [1, 2],
        n: '12.5',
        e: 'A',
      });
      expect(validPayload.valid).toBe(true);
      const nullViolation = validatePayloadAgainstSchema(richSchema, { d: null, obj: [1] });
      expect(nullViolation.valid).toBe(false);

      const edgeRules: ValidationRuleSpec[] = [
        {
          code: 'E1',
          name: 'Regex optional',
          targetEntity: 'service_request',
          dimension: 'validity',
          severity: 'warning',
          failureOutcome: 'valid_with_warnings',
          definition: { kind: 'regex_match', field: 'code', pattern: '^[A-Z]+$', allowNull: true },
        },
        {
          code: 'E2',
          name: 'Bad regex quarantined',
          targetEntity: 'service_request',
          dimension: 'validity',
          severity: 'error',
          failureOutcome: 'rejected',
          definition: { kind: 'regex_match', field: 'raw', pattern: '[unclosed', allowNull: true },
        },
        {
          code: 'E3',
          name: 'Enum optional',
          targetEntity: 'service_request',
          dimension: 'validity',
          severity: 'warning',
          failureOutcome: 'valid_with_warnings',
          definition: { kind: 'enum_in', field: 'optEnum', allowedValues: ['X'], allowNull: true },
        },
        {
          code: 'E4',
          name: 'Num optional',
          targetEntity: 'service_request',
          dimension: 'validity',
          severity: 'warning',
          failureOutcome: 'valid_with_warnings',
          definition: { kind: 'numeric_range', field: 'optNum', min: 1, max: 5, allowNull: true },
        },
        {
          code: 'E5',
          name: 'Geo required',
          targetEntity: 'service_request',
          dimension: 'geographic_validity',
          severity: 'error',
          failureOutcome: 'quarantined',
          definition: {
            kind: 'geo_bounds',
            latField: 'latitude',
            lngField: 'longitude',
            minLat: -35.5,
            maxLat: -21.5,
            minLng: 16.0,
            maxLng: 33.5,
            rejectNullIsland: true,
            requireCoordinates: true,
          },
        },
        {
          code: 'E6',
          name: 'OrgUnit ref',
          targetEntity: 'service_request',
          dimension: 'referential_integrity',
          severity: 'warning',
          failureOutcome: 'valid_with_warnings',
          definition: {
            kind: 'reference_exists',
            field: 'orgUnitId',
            referenceSet: 'org_units',
            requireNonEmpty: true,
          },
        },
        {
          code: 'E7',
          name: 'Asset ref',
          targetEntity: 'service_request',
          dimension: 'referential_integrity',
          severity: 'warning',
          failureOutcome: 'valid_with_warnings',
          definition: {
            kind: 'reference_exists',
            field: 'assetId',
            referenceSet: 'assets',
            requireNonEmpty: false,
          },
        },
        {
          code: 'E8',
          name: 'GeoArea ref',
          targetEntity: 'service_request',
          dimension: 'referential_integrity',
          severity: 'warning',
          failureOutcome: 'valid_with_warnings',
          definition: {
            kind: 'reference_exists',
            field: 'geoAreaId',
            referenceSet: 'geo_areas',
            requireNonEmpty: false,
          },
        },
      ];

      const res = evaluateDataQualityBatch(
        [
          { sourceRecordRef: 'R-EMPTY', payload: { raw: 'abc', latitude: -33.9 } },
          { sourceRecordRef: 'R-MISS', payload: { orgUnitId: '', assetId: 'A1', geoAreaId: 'G1' } },
        ],
        edgeRules,
        { orgUnits: new Set(['O1']), assets: new Set(['A1']), geoAreas: new Set(['G1']) },
      );
      expect(res.records[0]!.classification).toBe('quarantined');
      expect(res.records[1]!.classification).toBe('quarantined');
    });
  });
});
