import {
  classifyBacklogAgeingBucket,
  computeServiceStandardSha256,
  doStandardWindowsOverlap,
  evaluateServiceRequestIntelligence,
  generateSyntheticServiceDataset,
  haversineDistanceMeters,
  resolveEffectiveServiceStandard,
  resolveExpectedRouting,
  resolveServiceCategory,
  SERVICE_METRO_CODES,
  ServiceCategoryInputSchema,
  ServiceRoutingConfigInputSchema,
  ServiceStandardInputSchema,
  type ServiceCategoryRecord,
  type ServiceRequestIntelligenceInput,
  type ServiceRoutingConfigRecord,
  type ServiceStandardRecord,
} from './index.js';

describe('@m360/service-engine (Phase 4B Sprint 4)', () => {
  describe('Zod validation schemas & deterministic standard hashing', () => {
    it('validates ServiceCategoryInput, ServiceStandardInput, and ServiceRoutingConfigInput cleanly', () => {
      const cat = ServiceCategoryInputSchema.parse({
        code: 'water-burst',
        name: 'Burst Water Main',
        domain: 'water',
        parentCode: 'water',
        defaultPriority: 'critical',
        expectedRoutingDepartment: 'Water & Sanitation Utility',
      });
      expect(cat.code).toBe('WATER-BURST');
      expect(cat.parentCode).toBe('WATER');
      expect(cat.requiresCompletionEvidence).toBe(true);
      expect(cat.allowsMultipleWorkOrders).toBe(true);

      const std = ServiceStandardInputSchema.parse({
        standardCode: 'std-wtr-001',
        name: 'Burst Water Main Standard',
        serviceCategoryCode: 'water-burst',
        priority: 'critical',
        acknowledgementTargetMinutes: 30,
        responseTargetMinutes: 120,
        resolutionTargetMinutes: 720,
        staleThresholdHours: 8,
        clockMode: 'calendar_hours',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        isDemonstrationTarget: true,
      });
      expect(std.standardCode).toBe('STD-WTR-001');
      expect(std.serviceCategoryCode).toBe('WATER-BURST');

      const routing = ServiceRoutingConfigInputSchema.parse({
        routingCode: 'rte-wtr-01',
        serviceCategoryCode: 'water-burst',
        geoAreaCode: 'WARD-01',
        priority: 'critical',
        orgUnitCode: 'WATER-ENT',
        responsibleDepartment: 'Water & Sanitation Utility',
      });
      expect(routing.routingCode).toBe('RTE-WTR-01');
    });

    it('rejects invalid standard target ordering and non-half-open effective date windows', () => {
      expect(() =>
        ServiceStandardInputSchema.parse({
          standardCode: 'STD-BAD-1',
          name: 'Bad Response Target',
          serviceCategoryCode: 'WATER',
          priority: 'high',
          acknowledgementTargetMinutes: 120,
          responseTargetMinutes: 60,
          resolutionTargetMinutes: 240,
          staleThresholdHours: 12,
          effectiveFrom: '2026-07-01',
        }),
      ).toThrow(/responseTargetMinutes/);

      expect(() =>
        ServiceStandardInputSchema.parse({
          standardCode: 'STD-BAD-2',
          name: 'Bad Resolution Target',
          serviceCategoryCode: 'WATER',
          priority: 'high',
          acknowledgementTargetMinutes: 30,
          responseTargetMinutes: 240,
          resolutionTargetMinutes: 120,
          staleThresholdHours: 12,
          effectiveFrom: '2026-07-01',
        }),
      ).toThrow(/resolutionTargetMinutes/);

      expect(() =>
        ServiceStandardInputSchema.parse({
          standardCode: 'STD-BAD-3',
          name: 'Bad Dates',
          serviceCategoryCode: 'WATER',
          priority: 'high',
          acknowledgementTargetMinutes: 30,
          responseTargetMinutes: 120,
          resolutionTargetMinutes: 240,
          staleThresholdHours: 12,
          effectiveFrom: '2026-07-01',
          effectiveTo: '2026-07-01',
        }),
      ).toThrow(/effectiveTo/);
    });

    it('computes deterministic SHA-256 hashes and half-open [from, to) window overlap checks', () => {
      const hashA = computeServiceStandardSha256({
        standardCode: 'std-1',
        serviceCategoryId: 'cat-1',
        priority: 'critical',
        acknowledgementTargetMinutes: 30,
        responseTargetMinutes: 120,
        resolutionTargetMinutes: 720,
        staleThresholdHours: 8,
        clockMode: 'calendar_hours',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        councilResolutionRef: null,
        isDemonstrationTarget: true,
      });
      const hashB = computeServiceStandardSha256({
        standardCode: 'STD-1',
        serviceCategoryId: 'cat-1',
        priority: 'critical',
        acknowledgementTargetMinutes: 30,
        responseTargetMinutes: 120,
        resolutionTargetMinutes: 720,
        staleThresholdHours: 8,
        clockMode: 'calendar_hours',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        councilResolutionRef: null,
        isDemonstrationTarget: true,
      });
      expect(hashA).toMatch(/^[0-9a-f]{64}$/);
      expect(hashA).toBe(hashB);

      // Adjacent financial years touch cleanly without overlap
      expect(
        doStandardWindowsOverlap(
          { effectiveFrom: '2025-07-01', effectiveTo: '2026-07-01' },
          { effectiveFrom: '2026-07-01', effectiveTo: '2027-07-01' },
        ),
      ).toBe(false);
      // Partial overlap detected
      expect(
        doStandardWindowsOverlap(
          { effectiveFrom: '2026-07-01', effectiveTo: '2027-07-01' },
          { effectiveFrom: '2026-10-01', effectiveTo: '2027-10-01' },
        ),
      ).toBe(true);
      // Open-ended active standard overlaps future window
      expect(
        doStandardWindowsOverlap(
          { effectiveFrom: '2026-07-01', effectiveTo: null },
          { effectiveFrom: '2027-07-01', effectiveTo: '2028-07-01' },
        ),
      ).toBe(true);
    });
  });

  describe('Spatial distance, category/standard/routing resolution & ageing buckets', () => {
    it('computes accurate WGS 84 Haversine distance in metres', () => {
      expect(haversineDistanceMeters(-26.2041, 28.0473, -26.2041, 28.0473)).toBe(0);
      // ~18 m apart
      const d = haversineDistanceMeters(-26.1991, 28.0423, -26.19896, 28.04239);
      expect(d).toBeGreaterThan(14);
      expect(d).toBeLessThan(22);
    });

    it('resolves routing precedence from most-specific (cat+geo+priority) down to parent/category defaults', () => {
      const parentCat: ServiceCategoryRecord = {
        id: 'cat-water',
        parentId: null,
        code: 'WATER',
        name: 'Water Services',
        domain: 'water',
        defaultPriority: 'high',
        defaultOrgUnitId: 'ou-water-default',
        expectedRoutingDepartment: 'Water Default Dept',
        requiresCompletionEvidence: true,
        allowsMultipleWorkOrders: true,
        duplicateRadiusMeters: 60,
        duplicateWindowHours: 24,
        isActive: true,
      };
      const childCat: ServiceCategoryRecord = {
        ...parentCat,
        id: 'cat-water-burst',
        parentId: 'cat-water',
        code: 'WATER-BURST',
        name: 'Burst Water Main',
        defaultOrgUnitId: null,
        expectedRoutingDepartment: null,
      };
      const configs: ServiceRoutingConfigRecord[] = [
        {
          id: 'r1',
          routingCode: 'RTE-PARENT-WILD',
          serviceCategoryId: 'cat-water',
          geoAreaId: null,
          priority: null,
          orgUnitId: 'ou-parent',
          responsibleDepartment: 'Water Parent Dept',
          escalationOrgUnitId: null,
          autoRouteGroup: null,
          isActive: true,
        },
        {
          id: 'r2',
          routingCode: 'RTE-CHILD-WARD',
          serviceCategoryId: 'cat-water-burst',
          geoAreaId: 'geo-w1',
          priority: null,
          orgUnitId: 'ou-ward1',
          responsibleDepartment: 'Ward 1 Water Unit',
          escalationOrgUnitId: null,
          autoRouteGroup: null,
          isActive: true,
        },
        {
          id: 'r3',
          routingCode: 'RTE-CHILD-WARD-CRIT',
          serviceCategoryId: 'cat-water-burst',
          geoAreaId: 'geo-w1',
          priority: 'critical',
          orgUnitId: 'ou-rapid',
          responsibleDepartment: 'Ward 1 Rapid Burst Team',
          escalationOrgUnitId: null,
          autoRouteGroup: null,
          isActive: true,
        },
      ];

      expect(
        resolveExpectedRouting(childCat, parentCat, 'geo-w1', 'critical', configs).routingConfigCode,
      ).toBe('RTE-CHILD-WARD-CRIT');
      expect(resolveExpectedRouting(childCat, parentCat, 'geo-w1', 'high', configs).routingConfigCode).toBe(
        'RTE-CHILD-WARD',
      );
      expect(resolveExpectedRouting(childCat, parentCat, 'geo-w9', 'high', configs).routingConfigCode).toBe(
        'RTE-PARENT-WILD',
      );
      // Fallback to parent category default when no routing configs exist
      expect(resolveExpectedRouting(childCat, parentCat, null, 'high', [])).toEqual({
        routingConfigCode: null,
        expectedOrgUnitId: 'ou-water-default',
        expectedDepartment: 'Water Default Dept',
      });
      expect(resolveExpectedRouting(null, null, null, 'high', [])).toEqual({
        routingConfigCode: null,
        expectedOrgUnitId: null,
        expectedDepartment: null,
      });
    });

    it('resolves categories by code, name, and domain, and selects effective standards with parent fallback', () => {
      const categories: ServiceCategoryRecord[] = [
        {
          id: 'cat-water',
          parentId: null,
          code: 'WATER',
          name: 'Water Services',
          domain: 'water',
          defaultPriority: 'high',
          defaultOrgUnitId: null,
          expectedRoutingDepartment: 'Water Dept',
          requiresCompletionEvidence: true,
          allowsMultipleWorkOrders: true,
          duplicateRadiusMeters: 60,
          duplicateWindowHours: 24,
          isActive: true,
        },
        {
          id: 'cat-burst',
          parentId: 'cat-water',
          code: 'WATER-BURST',
          name: 'Burst Water Main',
          domain: 'water',
          defaultPriority: 'critical',
          defaultOrgUnitId: null,
          expectedRoutingDepartment: 'Water Dept',
          requiresCompletionEvidence: true,
          allowsMultipleWorkOrders: true,
          duplicateRadiusMeters: 60,
          duplicateWindowHours: 24,
          isActive: true,
        },
      ];
      expect(
        resolveServiceCategory(
          { serviceCategory: 'water', serviceSubcategory: 'Burst Water Main' },
          categories,
        )?.code,
      ).toBe('WATER-BURST');
      expect(
        resolveServiceCategory({ serviceCategory: 'Water Services', serviceSubcategory: null }, categories)
          ?.code,
      ).toBe('WATER');
      expect(
        resolveServiceCategory({ serviceCategory: 'parks recreation', serviceSubcategory: null }, [
          ...categories,
          {
            ...categories[0]!,
            id: 'cat-parks',
            code: 'PRK',
            name: 'Municipal Open Spaces',
            domain: 'parks_recreation',
          },
        ])?.code,
      ).toBe('PRK');
      expect(
        resolveServiceCategory({ serviceCategory: 'UNKNOWN', serviceSubcategory: null }, categories),
      ).toBeNull();
      expect(resolveEffectiveServiceStandard(null, 'high', '2026-11-15T10:00:00Z', [])).toBeNull();

      const standards: ServiceStandardRecord[] = [
        {
          id: 'std-parent',
          standardCode: 'STD-WATER-HIGH',
          name: 'Water High',
          serviceCategoryId: 'cat-water',
          priority: 'high',
          acknowledgementTargetMinutes: 30,
          responseTargetMinutes: 120,
          resolutionTargetMinutes: 720,
          staleThresholdHours: 12,
          clockMode: 'calendar_hours',
          effectiveFrom: '2026-07-01',
          effectiveTo: '2027-07-01',
          councilResolutionRef: null,
          isDemonstrationTarget: true,
          isActive: true,
        },
      ];
      // Child inherits parent standard when no child-specific standard exists for priority
      const resolved = resolveEffectiveServiceStandard(
        categories[1]!,
        'high',
        '2026-11-15T10:00:00Z',
        standards,
      );
      expect(resolved?.standardCode).toBe('STD-WATER-HIGH');
      // Outside effective date range returns null
      expect(
        resolveEffectiveServiceStandard(categories[1]!, 'high', '2025-01-01T10:00:00Z', standards),
      ).toBeNull();
    });

    it('classifies all five backlog ageing buckets cleanly', () => {
      expect(classifyBacklogAgeingBucket(60)).toBe('lt_24h');
      expect(classifyBacklogAgeingBucket(48 * 60)).toBe('h24_to_72h');
      expect(classifyBacklogAgeingBucket(5 * 24 * 60)).toBe('d3_to_7d');
      expect(classifyBacklogAgeingBucket(15 * 24 * 60)).toBe('d7_to_30d');
      expect(classifyBacklogAgeingBucket(45 * 24 * 60)).toBe('gt_30d');
    });
  });

  describe('8-Metro Synthetic Service Dataset & Deterministic Intelligence Evaluation', () => {
    it.each(SERVICE_METRO_CODES)(
      'detects all 6 Sprint 4 intelligence scenarios deterministically for metro %s',
      (metroCode) => {
        const ds = generateSyntheticServiceDataset(metroCode);
        expect(ds.isSynthetic).toBe(true);
        expect(ds.categories).toHaveLength(16);
        expect(ds.standards).toHaveLength(8);
        expect(ds.routingConfigs).toHaveLength(6);
        expect(ds.requests).toHaveLength(12);

        // Validate every generated object against strict Zod schemas
        for (const c of ds.categories) ServiceCategoryInputSchema.parse(c);
        for (const s of ds.standards) {
          ServiceStandardInputSchema.parse(s);
          expect(s.isDemonstrationTarget).toBe(true);
        }
        for (const r of ds.routingConfigs) ServiceRoutingConfigInputSchema.parse(r);

        // Wire IDs in memory as repository does
        const catIdByCode = new Map<string, string>();
        const categories: ServiceCategoryRecord[] = ds.categories.map((c, idx) => {
          const id = `cat-${idx + 1}`;
          catIdByCode.set(c.code, id);
          return {
            id,
            parentId: c.parentCode ? (catIdByCode.get(c.parentCode) ?? null) : null,
            code: c.code,
            name: c.name,
            domain: c.domain,
            defaultPriority: c.defaultPriority,
            defaultOrgUnitId: c.defaultOrgUnitCode ? `ou-${c.defaultOrgUnitCode}` : null,
            expectedRoutingDepartment: c.expectedRoutingDepartment ?? null,
            requiresCompletionEvidence: c.requiresCompletionEvidence,
            allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
            duplicateRadiusMeters: c.duplicateRadiusMeters,
            duplicateWindowHours: c.duplicateWindowHours,
            isActive: c.isActive,
          };
        });

        const standards: ServiceStandardRecord[] = ds.standards.map((s, idx) => ({
          id: `std-${idx + 1}`,
          standardCode: s.standardCode,
          name: s.name,
          serviceCategoryId: catIdByCode.get(s.serviceCategoryCode)!,
          priority: s.priority,
          acknowledgementTargetMinutes: s.acknowledgementTargetMinutes,
          responseTargetMinutes: s.responseTargetMinutes,
          resolutionTargetMinutes: s.resolutionTargetMinutes,
          staleThresholdHours: s.staleThresholdHours,
          clockMode: s.clockMode,
          effectiveFrom: s.effectiveFrom,
          effectiveTo: s.effectiveTo ?? null,
          councilResolutionRef: s.councilResolutionRef ?? null,
          isDemonstrationTarget: s.isDemonstrationTarget,
          isActive: s.isActive,
        }));

        const routingConfigs: ServiceRoutingConfigRecord[] = ds.routingConfigs.map((r, idx) => ({
          id: `rte-${idx + 1}`,
          routingCode: r.routingCode,
          serviceCategoryId: catIdByCode.get(r.serviceCategoryCode)!,
          geoAreaId: r.geoAreaCode ? `geo-${r.geoAreaCode}` : null,
          priority: r.priority ?? null,
          orgUnitId: `ou-${r.orgUnitCode}`,
          responsibleDepartment: r.responsibleDepartment,
          escalationOrgUnitId: r.escalationOrgUnitCode ? `ou-${r.escalationOrgUnitCode}` : null,
          autoRouteGroup: r.autoRouteGroup ?? null,
          isActive: r.isActive,
        }));

        const requests: ServiceRequestIntelligenceInput[] = ds.requests.map((req, idx) => ({
          id: `req-${idx + 1}`,
          externalReference: req.externalReference,
          serviceCategory: req.serviceCategory,
          serviceSubcategory: req.serviceSubcategory,
          priority: req.priority,
          normalisedStatus: req.normalisedStatus,
          orgUnitId: `ou-${req.orgUnitCode}`,
          department: req.department,
          geoAreaId: `geo-${req.geoAreaCode}`,
          ward: req.ward,
          region: req.region,
          assetReferenceId: null,
          latitude: req.latitude,
          longitude: req.longitude,
          reportedAt: req.reportedAt,
          sourceUpdatedAt: req.sourceUpdatedAt,
          resolvedAt: req.resolvedAt,
          lastSourceEventAt: req.lastSourceEventAt,
          isSynthetic: req.isSynthetic,
        }));

        const report = evaluateServiceRequestIntelligence({
          asOfIso: ds.asOfIso,
          categories,
          standards,
          routingConfigs,
          requests,
        });

        expect(report.totalRequestsEvaluated).toBe(12);
        expect(report.openBacklogCount).toBe(10);
        expect(report.resolvedCount).toBe(2);
        expect(report.incorrectRoutingCount).toBe(1);
        expect(report.potentialDuplicateClusterCount).toBe(1);
        expect(report.potentialDuplicateCount).toBe(2);
        expect(report.staleRequestCount).toBe(1);
        expect(report.overdueIncidentCount).toBe(1);
        expect(report.reopenedIncidentCount).toBe(1);
        expect(report.legitimateRepeatCount).toBe(1);
        expect(report.usesDemonstrationStandards).toBe(true);
        expect(report.containsSyntheticData).toBe(true);

        // Verify legitimate repeat (4012) is NOT misclassified as a duplicate cluster!
        const repeatItem = report.items.find((i) => i.externalReference.endsWith('-4012'));
        expect(repeatItem?.indicators.map((x) => x.indicatorType)).toEqual(['legitimate_repeat_complaint']);

        // Every indicator obeys AGENTS.md C4 (indicatorOnly = true)
        for (const item of report.items) {
          for (const ind of item.indicators) {
            expect(ind.indicatorOnly).toBe(true);
          }
        }
      },
    );

    it('handles asset-only duplicate matching, unassigned routing, and resolved overdue incidents', () => {
      const categories: ServiceCategoryRecord[] = [
        {
          id: 'cat-1',
          parentId: null,
          code: 'WATER',
          name: 'Water Services',
          domain: 'water',
          defaultPriority: 'high',
          defaultOrgUnitId: 'ou-water',
          expectedRoutingDepartment: 'Water Utility',
          requiresCompletionEvidence: true,
          allowsMultipleWorkOrders: true,
          duplicateRadiusMeters: 50,
          duplicateWindowHours: 24,
          isActive: true,
        },
      ];
      const standards: ServiceStandardRecord[] = [
        {
          id: 'std-1',
          standardCode: 'STD-1',
          name: 'Official Council Water Standard',
          serviceCategoryId: 'cat-1',
          priority: 'high',
          acknowledgementTargetMinutes: 30,
          responseTargetMinutes: 60,
          resolutionTargetMinutes: 240,
          staleThresholdHours: 12,
          clockMode: 'calendar_hours',
          effectiveFrom: '2026-07-01',
          effectiveTo: null,
          councilResolutionRef: 'CR-2026/042',
          isDemonstrationTarget: false,
          isActive: true,
        },
      ];

      const report = evaluateServiceRequestIntelligence({
        asOfIso: '2026-11-15T12:00:00Z',
        categories,
        standards,
        routingConfigs: [],
        requests: [
          {
            id: 'r1',
            externalReference: 'SR-A1',
            serviceCategory: 'WATER',
            serviceSubcategory: null,
            priority: 'high',
            normalisedStatus: 'open',
            orgUnitId: null,
            department: null,
            geoAreaId: null,
            ward: null,
            region: null,
            assetReferenceId: 'asset-pump-9',
            latitude: null,
            longitude: null,
            reportedAt: '2026-11-15T09:00:00Z',
            sourceUpdatedAt: null,
            resolvedAt: null,
            lastSourceEventAt: '2026-11-15T09:00:00Z',
            isSynthetic: false,
          },
          {
            id: 'r2',
            externalReference: 'SR-A2',
            serviceCategory: 'WATER',
            serviceSubcategory: null,
            priority: 'high',
            normalisedStatus: 'open',
            orgUnitId: 'ou-water',
            department: 'Water Utility',
            geoAreaId: null,
            ward: 'Ward 5',
            region: null,
            assetReferenceId: 'asset-pump-9',
            latitude: null,
            longitude: null,
            reportedAt: '2026-11-15T10:00:00Z',
            sourceUpdatedAt: '2026-11-15T10:00:00Z',
            resolvedAt: null,
            lastSourceEventAt: '2026-11-15T10:00:00Z',
            isSynthetic: false,
          },
          {
            id: 'r3',
            externalReference: 'SR-A3',
            serviceCategory: 'WATER',
            serviceSubcategory: null,
            priority: 'high',
            normalisedStatus: 'resolved',
            orgUnitId: 'ou-water',
            department: 'Water Utility',
            geoAreaId: null,
            ward: 'Ward 5',
            region: null,
            assetReferenceId: 'asset-pump-other',
            latitude: null,
            longitude: null,
            reportedAt: '2026-11-14T00:00:00Z',
            sourceUpdatedAt: '2026-11-14T10:00:00Z',
            resolvedAt: '2026-11-14T10:00:00Z', // 600m > 240m target
            lastSourceEventAt: '2026-11-14T10:00:00Z',
            isSynthetic: false,
          },
        ],
      });

      expect(report.usesDemonstrationStandards).toBe(false);
      expect(report.containsSyntheticData).toBe(false);
      expect(report.incorrectRoutingCount).toBe(1); // r1 unassigned
      expect(report.potentialDuplicateClusterCount).toBe(1); // r1 + r2 share asset-pump-9
      expect(report.overdueIncidentCount).toBe(1); // r3 resolved late
    });

    it('covers low-priority severity, reopened critical severity, and priority-only routing rules', () => {
      const cat: ServiceCategoryRecord = {
        id: 'cat-parks',
        parentId: null,
        code: 'PARKS',
        name: 'Parks',
        domain: 'parks_recreation',
        defaultPriority: 'low',
        defaultOrgUnitId: null,
        expectedRoutingDepartment: null,
        requiresCompletionEvidence: false,
        allowsMultipleWorkOrders: true,
        duplicateRadiusMeters: 50,
        duplicateWindowHours: 24,
        isActive: true,
      };
      const priorityOnlyRule: ServiceRoutingConfigRecord = {
        id: 'r-low',
        routingCode: 'RTE-PARKS-LOW',
        serviceCategoryId: 'cat-parks',
        geoAreaId: null,
        priority: 'low',
        orgUnitId: 'ou-parks',
        responsibleDepartment: 'Parks Unit',
        escalationOrgUnitId: null,
        autoRouteGroup: null,
        isActive: true,
      };
      expect(resolveExpectedRouting(cat, null, null, 'low', [priorityOnlyRule]).routingConfigCode).toBe(
        'RTE-PARKS-LOW',
      );
      expect(resolveExpectedRouting(cat, null, null, 'medium', [priorityOnlyRule])).toEqual({
        routingConfigCode: null,
        expectedOrgUnitId: null,
        expectedDepartment: null,
      });

      const report = evaluateServiceRequestIntelligence({
        asOfIso: '2026-11-15T12:00:00Z',
        categories: [cat],
        standards: [],
        routingConfigs: [priorityOnlyRule],
        requests: [
          {
            id: 'low-1',
            externalReference: 'SR-LOW-1',
            serviceCategory: 'PARKS',
            serviceSubcategory: null,
            priority: 'low',
            normalisedStatus: 'open',
            orgUnitId: 'ou-other',
            department: 'Finance',
            geoAreaId: null,
            ward: 'Ward 9',
            region: 'North',
            assetReferenceId: null,
            latitude: null,
            longitude: null,
            reportedAt: '2026-11-15T10:00:00Z',
            sourceUpdatedAt: null,
            resolvedAt: null,
            lastSourceEventAt: '2026-11-15T10:00:00Z',
            isSynthetic: true,
          },
          {
            id: 'crit-reopen',
            externalReference: 'SR-CRIT-REOPEN',
            serviceCategory: 'UNKNOWN_CAT',
            serviceSubcategory: null,
            priority: 'critical',
            normalisedStatus: 'reopened',
            orgUnitId: null,
            department: null,
            geoAreaId: null,
            ward: null,
            region: null,
            assetReferenceId: null,
            latitude: null,
            longitude: null,
            reportedAt: '2026-11-15T10:00:00Z',
            sourceUpdatedAt: null,
            resolvedAt: null,
            lastSourceEventAt: '2026-11-15T10:00:00Z',
            isSynthetic: true,
          },
        ],
      });

      expect(report.items.find((i) => i.requestId === 'low-1')?.indicators[0]?.severity).toBe('low');
      expect(report.items.find((i) => i.requestId === 'crit-reopen')?.indicators[0]?.severity).toBe(
        'critical',
      );
    });
  });
});
