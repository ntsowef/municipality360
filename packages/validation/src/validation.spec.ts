import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  canonicalConfigHash,
  canonicalJson,
  computeConfigDiff,
  CONFIG_DOMAINS,
  getConfigJsonSchema,
  listConfigSchemas,
  parseConfigPackYaml,
  serializeConfigPackYaml,
  validateConfigBody,
} from './index';

describe('@m360/validation configuration schema registry & packs', () => {
  it('registers JSON Schemas for all Phase 1 and foundational domains', () => {
    const schemas = listConfigSchemas();
    expect(schemas.length).toBe(CONFIG_DOMAINS.length);

    for (const domain of CONFIG_DOMAINS) {
      const forDomain = listConfigSchemas(domain);
      expect(forDomain.length).toBeGreaterThanOrEqual(1);
      const first = forDomain[0];
      expect(first?.jsonSchema['type']).toBe('object');
      const byRef = getConfigJsonSchema(first?.schemaRef ?? '');
      expect(byRef?.['type']).toBe('object');
    }

    expect(getConfigJsonSchema('m360.config.unknown.v99')).toBeNull();
  });

  it('produces identical canonical JSON and SHA-256 digests regardless of key ordering', () => {
    const a = { z: 1, nested: { b: true, a: 'x', omit: undefined }, a: [2, 1] };
    const b = { a: [2, 1], nested: { a: 'x', b: true }, z: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalConfigHash(a)).toBe(canonicalConfigHash(b));
    expect(canonicalConfigHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('validates domain schemas and enforces semantic rules (timezone, ISO durations, contiguous tariffs, workflow states)', () => {
    // Unknown schema and domain mismatch fail closed
    expect(validateConfigBody('profile', 'm360.config.nope.v1', {}).valid).toBe(false);
    expect(validateConfigBody('retention', 'm360.config.profile.v1', {}).valid).toBe(false);

    // Profile: valid + invalid IANA timezone
    expect(
      validateConfigBody('profile', 'm360.config.profile.v1', {
        displayName: 'Metro A',
        demarcationCode: 'NMA',
        financialYearStartMonth: 7,
        timezone: 'Africa/Johannesburg',
        currency: 'ZAR',
        languages: ['en-ZA'],
      }).valid,
    ).toBe(true);
    expect(
      validateConfigBody('profile', 'm360.config.profile.v1', {
        displayName: 'Metro A',
        financialYearStartMonth: 7,
        timezone: 'Mars/Olympus',
        currency: 'ZAR',
        languages: ['en-ZA'],
      }).valid,
    ).toBe(false);

    // Roles/scopes: idle > absolute fails semantic check
    expect(
      validateConfigBody('roles_scopes', 'm360.config.roles_scopes.v1', {
        enforceMfa: true,
        sessionIdleTimeoutMinutes: 120,
        sessionAbsoluteTimeoutMinutes: 60,
        segregationOfDuties: [],
      }).valid,
    ).toBe(false);

    // Source systems: readOnly must be true (AGENTS.md C3)
    expect(
      validateConfigBody('source_systems', 'm360.config.source_systems.v1', {
        systems: [
          {
            code: 'billing-sim',
            name: 'Simulated Billing',
            category: 'billing',
            vendor: 'Simulated',
            environment: 'simulated',
            readOnly: false,
          },
        ],
      }).valid,
    ).toBe(false);

    // Calendars: workdayEnd <= workdayStart and invalid tz rejected
    const badCal = validateConfigBody('calendars', 'm360.config.calendars.v1', {
      timezone: 'Not/ATimezone',
      workingDays: [1, 2, 3, 4, 5],
      workdayStart: '17:00',
      workdayEnd: '08:00',
      publicHolidays: [],
    });
    expect(badCal.valid).toBe(false);
    expect(badCal.issues.length).toBe(2);

    // SLA policies: ISO-8601 duration validation
    expect(
      validateConfigBody('sla_policies', 'm360.config.sla_policies.v1', {
        calendarRef: 'calendar.sa_default',
        clockStart: 'logged_at',
        pauseStates: ['awaiting_access'],
        targets: [{ category: 'water.burst_main', priority: 'P1', acknowledge: 'PT2H', resolve: 'P1D' }],
        staleAfter: 'P5D',
      }).valid,
    ).toBe(true);
    expect(
      validateConfigBody('sla_policies', 'm360.config.sla_policies.v1', {
        calendarRef: 'calendar.sa_default',
        clockStart: 'logged_at',
        pauseStates: [],
        targets: [{ category: 'water.burst_main', priority: 'P1', acknowledge: '2 hours', resolve: 'bad' }],
        staleAfter: '5 days',
      }).issues.length,
    ).toBe(3);

    // Tariffs: contiguous steps required; null rate allowed on template
    expect(
      validateConfigBody('tariffs', 'm360.config.tariffs.v1', {
        service: 'water',
        customerCategory: 'domestic',
        unit: 'kl',
        vatInclusive: false,
        councilResolutionRef: 'Council Res 2026/01',
        blocks: [
          { from: 0, to: 6, rate: 0 },
          { from: 6, to: 15, rate: null },
          { from: 15, to: null, rate: null },
        ],
      }).valid,
    ).toBe(true);
    expect(
      validateConfigBody('tariffs', 'm360.config.tariffs.v1', {
        service: 'water',
        customerCategory: 'domestic',
        unit: 'kl',
        vatInclusive: false,
        councilResolutionRef: 'Bad Blocks',
        blocks: [
          { from: 0, to: 6, rate: 0 },
          { from: 8, to: 6, rate: 10 },
          { from: 10, to: null, rate: 20 },
        ],
      }).valid,
    ).toBe(false);
    expect(
      validateConfigBody('tariffs', 'm360.config.tariffs.v1', {
        service: 'water',
        customerCategory: 'domestic',
        unit: 'kl',
        vatInclusive: false,
        councilResolutionRef: 'Unbounded Middle',
        blocks: [
          { from: 0, to: null, rate: 0 },
          { from: 6, to: 15, rate: 10 },
        ],
      }).valid,
    ).toBe(false);

    // Workflows: transitions and editable states must reference declared states
    expect(
      validateConfigBody('workflows', 'm360.config.workflows.v1', {
        states: ['new', 'closed'],
        transitions: [{ from: 'missing_from', to: 'missing_to', roles: ['analyst'] }],
        confirmedRecoverableAmountEditableIn: ['ghost_state'],
      }).issues.length,
    ).toBe(3);
  });

  it('computes deterministic recursive diffs between configuration bodies', () => {
    const before = { a: 1, nested: { keep: 'same', change: 10, drop: true }, removeMe: 'old' };
    const after = { a: 1, nested: { keep: 'same', change: 20, add: 'new' }, extra: 42 };
    const diff = computeConfigDiff(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.addedCount).toBe(2);
    expect(diff.removedCount).toBe(2);
    expect(diff.changedCount).toBe(1);
    expect(diff.changes.map((c) => `${c.kind}:${c.path}`)).toEqual([
      'added:extra',
      'added:nested.add',
      'changed:nested.change',
      'removed:nested.drop',
      'removed:removeMe',
    ]);
    expect(computeConfigDiff(before, before).hasChanges).toBe(false);
  });

  it('parses and validates the committed South African baseline configuration pack and round-trips with SHA-256 verification', () => {
    const baselinePath = resolve(__dirname, '../../../config/packs/baseline-sa-v1.yaml');
    const rawYaml = readFileSync(baselinePath, 'utf8');
    const parsed = parseConfigPackYaml(rawYaml);
    expect(parsed.issues).toEqual([]);
    expect(parsed.valid).toBe(true);
    expect(parsed.pack?.packId).toBe('baseline-sa-v1');
    expect(parsed.pack?.items.length).toBe(5);

    // Round-trip serialisation attaches itemsSha256 and verifies cleanly
    if (!parsed.pack) throw new Error('expected parsed pack');
    const serialized = serializeConfigPackYaml({
      packId: parsed.pack.packId,
      title: parsed.pack.title,
      generatedAt: parsed.pack.generatedAt,
      items: parsed.pack.items,
    });
    const roundTripped = parseConfigPackYaml(serialized.yaml);
    expect(roundTripped.valid).toBe(true);
    expect(roundTripped.pack?.itemsSha256).toBe(serialized.itemsSha256);

    // Tampered SHA-256 fails integrity verification
    const tampered = serialized.yaml.replace(serialized.itemsSha256, '0'.repeat(64));
    const tamperedResult = parseConfigPackYaml(tampered);
    expect(tamperedResult.valid).toBe(false);
    expect(tamperedResult.issues[0]?.path).toBe('itemsSha256');

    // Invalid YAML and invalid item dates are rejected
    expect(parseConfigPackYaml(':::not-yaml: [').valid).toBe(false);
    expect(
      parseConfigPackYaml(
        `packVersion: 1\npackId: bad-pack\ntitle: Bad\ngeneratedAt: '2026-12-13T00:00:00Z'\nitems:\n  - domain: retention\n    key: retention.bad\n    schemaRef: m360.config.retention.v1\n    provenance: m360_suggested\n    sourceCitation: Test\n    effectiveFrom: '2027-07-01'\n    effectiveTo: '2026-07-01'\n    body: { auditDays: 10 }\n`,
      ).valid,
    ).toBe(false);
  });
});
