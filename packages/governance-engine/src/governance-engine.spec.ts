import {
  approveStrategicPlanVersionInputSchema,
  canTransitionPlanVersionStatus,
  computeStrategicPlanVersionSha256,
  createStrategicPlanInputSchema,
  createStrategicPlanVersionInputSchema,
  formatIdpCycleLabel,
  generateSyntheticGovernanceDataset,
  getSaMunicipalFinancialYearBounds,
  GOVERNANCE_METRO_CODES,
  isPlanVersionActive,
  isPlanVersionEditable,
  linkObjectiveToProgrammeInputSchema,
  parseIsoDateUtc,
  sumIndicativeZar,
  upsertKeyPerformanceAreaInputSchema,
  upsertStrategicInitiativeInputSchema,
  upsertStrategicObjectiveInputSchema,
  upsertStrategicProgrammeInputSchema,
} from './index.js';

describe('@m360/governance-engine — Sprint 1 strategic planning & IDP domain engine', () => {
  describe('South African municipal financial year calendar (1 July – 30 June)', () => {
    it('computes exact 1 July to 30 June financial year bounds and multi-year IDP cycle labels', () => {
      expect(getSaMunicipalFinancialYearBounds(2027)).toEqual({
        financialYearEnd: 2027,
        label: 'FY2026/27',
        startDate: '2026-07-01',
        endDate: '2027-06-30',
      });
      expect(formatIdpCycleLabel(2023, 2027)).toBe('FY2022/23–FY2026/27');
      expect(formatIdpCycleLabel(2027, 2027)).toBe('FY2026/27');
      expect(parseIsoDateUtc('2026-07-01').toISOString()).toBe('2026-07-01T00:00:00.000Z');
    });

    it('rejects out-of-range financial years and inverted cycle ranges', () => {
      expect(() => getSaMunicipalFinancialYearBounds(1999)).toThrow(RangeError);
      expect(() => getSaMunicipalFinancialYearBounds(2026.5)).toThrow(RangeError);
      expect(() => formatIdpCycleLabel(2028, 2027)).toThrow(RangeError);
    });
  });

  describe('Plan version lifecycle & immutability rules', () => {
    it('enforces legal status transitions and locks approved/superseded versions against edits', () => {
      expect(canTransitionPlanVersionStatus('draft', 'in_review')).toBe(true);
      expect(canTransitionPlanVersionStatus('in_review', 'approved')).toBe(true);
      expect(canTransitionPlanVersionStatus('in_review', 'amended')).toBe(true);
      expect(canTransitionPlanVersionStatus('approved', 'superseded')).toBe(true);
      expect(canTransitionPlanVersionStatus('approved', 'draft')).toBe(false);
      expect(canTransitionPlanVersionStatus('superseded', 'approved')).toBe(false);
      expect(canTransitionPlanVersionStatus('retired', 'draft')).toBe(false);

      expect(isPlanVersionEditable('draft')).toBe(true);
      expect(isPlanVersionEditable('in_review')).toBe(false);
      expect(isPlanVersionEditable('approved')).toBe(false);
      expect(isPlanVersionEditable('superseded')).toBe(false);

      expect(isPlanVersionActive('approved')).toBe(true);
      expect(isPlanVersionActive('amended')).toBe(true);
      expect(isPlanVersionActive('draft')).toBe(false);
      expect(isPlanVersionActive('superseded')).toBe(false);
    });
  });

  describe('Zod 4 input validation & exact ZAR precision', () => {
    it('validates strategic plan creation and rejects invalid date/cycle bounds', () => {
      const valid = createStrategicPlanInputSchema.parse({
        code: 'IDP-2023-2027',
        name: 'Municipal Integrated Development Plan',
        planType: 'idp',
        cycleStartYear: 2023,
        cycleEndYear: 2027,
        initialVersionTitle: 'Approved 5-Year IDP',
        effectiveFrom: '2022-07-01',
        effectiveTo: '2027-06-30',
        strategicPriorities: [{ code: 'P1', title: 'Water Reliability' }],
      });
      expect(valid.isDemonstrationPlan).toBe(true);
      expect(valid.isSynthetic).toBe(false);

      expect(
        createStrategicPlanInputSchema.safeParse({
          ...valid,
          cycleEndYear: 2022,
        }).success,
      ).toBe(false);

      expect(
        createStrategicPlanInputSchema.safeParse({
          ...valid,
          cycleEndYear: 2050,
        }).success,
      ).toBe(false);

      expect(
        createStrategicPlanInputSchema.safeParse({
          ...valid,
          effectiveTo: '2022-07-01',
        }).success,
      ).toBe(false);

      expect(
        createStrategicPlanInputSchema.safeParse({
          ...valid,
          effectiveFrom: '2026-02-30',
        }).success,
      ).toBe(false);
    });

    it('validates plan version, approval, KPA, objective, programme, initiative, and link inputs', () => {
      const id1 = '019b1000-0000-7000-8000-000000000010';
      const id2 = '019b1000-0000-7000-8000-000000000020';

      expect(
        createStrategicPlanVersionInputSchema.safeParse({
          strategicPlanId: id1,
          title: 'Amendment v2',
          effectiveFrom: '2026-07-01',
          effectiveTo: '2026-06-30',
        }).success,
      ).toBe(false);

      expect(
        approveStrategicPlanVersionInputSchema.parse({
          planVersionId: id1,
          councilResolutionRef: 'RES-2026-01',
        }).supersedePriorApproved,
      ).toBe(true);

      expect(
        upsertKeyPerformanceAreaInputSchema.safeParse({
          planVersionId: id1,
          code: 'KPA-01',
          name: 'Basic Services',
          weightPct: '105.00',
        }).success,
      ).toBe(false);

      expect(
        upsertStrategicObjectiveInputSchema.parse({
          planVersionId: id1,
          keyPerformanceAreaId: id2,
          code: 'OBJ-01',
          name: 'Reliable Water Supply',
          responsibleDepartment: 'Water Services',
          indicativeBudgetZar: '125000000.50',
        }).indicativeBudgetZar,
      ).toBe('125000000.50');

      expect(
        upsertStrategicProgrammeInputSchema.safeParse({
          planVersionId: id1,
          code: 'PRG-01',
          name: 'Water Programme',
          responsibleDepartment: 'Water Services',
          startDate: '2026-07-01',
          endDate: '2026-06-30',
        }).success,
      ).toBe(false);

      expect(
        upsertStrategicInitiativeInputSchema.safeParse({
          strategicProgrammeId: id1,
          code: 'INIT-01',
          name: 'Pipe Replacement',
          plannedStartDate: '2026-07-01',
          plannedEndDate: '2026-06-01',
        }).success,
      ).toBe(false);

      expect(
        linkObjectiveToProgrammeInputSchema.parse({
          strategicObjectiveId: id1,
          strategicProgrammeId: id2,
          allocationWeightPct: '60.00',
        }).allocationWeightPct,
      ).toBe('60.00');
    });

    it('computes deterministic SHA-256 plan version fingerprints and exact Decimal ZAR totals', () => {
      const payload = {
        planCode: 'IDP-NMA-2023-2027',
        planType: 'idp' as const,
        versionNumber: 1,
        title: 'Approved Baseline',
        vision: 'Resilient Metro',
        mission: 'Accountable Services',
        strategicPriorities: [{ title: 'Water', code: 'P1' }],
        effectiveFrom: '2022-07-01',
        effectiveTo: '2027-06-30',
        councilResolutionRef: 'RES-1',
        isDemonstrationPlan: true,
      };
      const hashA = computeStrategicPlanVersionSha256(payload);
      const hashB = computeStrategicPlanVersionSha256({
        ...payload,
        strategicPriorities: [{ code: 'P1', title: 'Water' }],
      });
      expect(hashA).toMatch(/^[0-9a-f]{64}$/);
      expect(hashA).toBe(hashB);

      expect(sumIndicativeZar(['100000.10', '200000.20', null, undefined, ''])).toBe('300000.30');
    });
  });

  describe('Deterministic 8-metro synthetic governance dataset generator', () => {
    it('generates valid, repeatable, zero-PII synthetic IDP fixtures for all 8 SA metros', () => {
      expect(GOVERNANCE_METRO_CODES).toHaveLength(8);
      for (const metro of GOVERNANCE_METRO_CODES) {
        const first = generateSyntheticGovernanceDataset(metro);
        const second = generateSyntheticGovernanceDataset(metro);
        expect(first).toEqual(second);
        expect(first.isSynthetic).toBe(true);
        expect(first.isDemonstrationData).toBe(true);
        expect(first.plans.length).toBe(2);

        const idp = first.plans[0]!;
        expect(idp.planType).toBe('idp');
        expect(idp.versions).toHaveLength(2);
        expect(idp.versions[0]!.status).toBe('approved');
        expect(idp.versions[0]!.submittedBy).not.toBe(idp.versions[0]!.approvedBy);
        expect(idp.versions[0]!.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(idp.versions[0]!.kpas).toHaveLength(5);
        expect(idp.versions[0]!.objectives).toHaveLength(6);
        expect(idp.versions[0]!.programmes).toHaveLength(5);
        expect(idp.versions[0]!.links).toHaveLength(8);
        expect(idp.versions[1]!.status).toBe('draft');
      }
    });
  });
});
