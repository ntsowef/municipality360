import {
  computeServiceBacklogSnapshots,
  evaluateServiceRequestIntelligence,
  evaluateServiceWorkOrderAccuracy,
  generateSyntheticServiceDataset,
  generateSyntheticServiceWorkOrders,
  reconcileServiceWorkOrders,
  SERVICE_METRO_CODES,
  type ServiceCategoryRecord,
  type ServiceRequestIntelligenceInput,
  type ServiceRoutingConfigRecord,
  type ServiceStandardRecord,
  type ServiceWorkOrderInput,
} from './index.js';

describe('@m360/service-engine — Sprint 5 Work Order Reconciliation & Backlog Snapshots', () => {
  it.each(SERVICE_METRO_CODES)(
    'achieves 100% precision, recall, and F1 on Work Order reconciliation & separates legitimate multi-WO for metro %s',
    (metroCode) => {
      const ds = generateSyntheticServiceDataset(metroCode);
      const woDs = generateSyntheticServiceWorkOrders(metroCode, ds.asOfIso);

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

      const srIdByRef = new Map<string, string>();
      const requests: ServiceRequestIntelligenceInput[] = ds.requests.map((req, idx) => {
        const id = `sr-${idx + 1}`;
        srIdByRef.set(req.externalReference, id);
        return {
          id,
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
          isSynthetic: true,
        };
      });

      const workOrders: ServiceWorkOrderInput[] = woDs.workOrders.map((wo, idx) => ({
        id: `wo-${idx + 1}`,
        externalWorkOrderRef: wo.externalWorkOrderRef,
        serviceRequestId: wo.serviceRequestExternalRef
          ? (srIdByRef.get(wo.serviceRequestExternalRef) ?? null)
          : null,
        relatedServiceRequestRefs: wo.relatedServiceRequestRefs,
        orgUnitId: `ou-${wo.orgUnitCode}`,
        responsibleDepartment: wo.responsibleDepartment,
        assignedTeamRef: wo.assignedTeamRef,
        workCategory: wo.workCategory,
        priority: wo.priority,
        normalisedStatus: wo.normalisedStatus,
        scheduledAt: wo.scheduledAt,
        startedAt: wo.startedAt,
        completedAt: wo.completedAt,
        sourceUpdatedAt: wo.sourceUpdatedAt,
        lastSourceEventAt: wo.lastSourceEventAt,
        completionEvidenceRefs: wo.completionEvidenceRefs,
        isSynthetic: true,
      }));

      const recon = reconcileServiceWorkOrders({
        asOfIso: ds.asOfIso,
        categories,
        standards,
        requests,
        workOrders,
      });

      expect(recon.totalRequestsEvaluated).toBe(12);
      expect(recon.totalWorkOrdersEvaluated).toBe(14);
      expect(recon.matchedRequestCount).toBe(11);
      // SR 4006 (Burst Main, 2 distinct crews) must be classified as legitimate multi-WO, NOT duplicate!
      expect(recon.legitimateMultiWorkOrderCount).toBe(1);
      expect(recon.missingWorkOrderCount).toBe(1);
      expect(recon.duplicateWorkOrderCount).toBe(1);
      expect(recon.statusInconsistencyCount).toBe(1);
      expect(recon.staleWorkOrderCount).toBe(1);
      expect(recon.orphanWorkOrderCount).toBe(1);
      expect(recon.missingCompletionEvidenceCount).toBe(1);
      expect(recon.totalFindings).toBe(6);

      for (const f of recon.findings) {
        expect(f.indicatorOnly).toBe(true);
        expect(f.findingFingerprint).toMatch(/^[0-9a-f]{64}$/);
      }

      const acc = evaluateServiceWorkOrderAccuracy(recon.findings, woDs.expectedGroundTruth);
      expect(acc.precision).toBe(1);
      expect(acc.recall).toBe(1);
      expect(acc.f1).toBe(1);
      expect(acc.truePositives).toBe(6);
      expect(acc.falsePositives).toBe(0);
      expect(acc.falseNegatives).toBe(0);

      // Verify backlog snapshot computation sums ageing buckets strictly to totalOpenCount
      const intel = evaluateServiceRequestIntelligence({
        asOfIso: ds.asOfIso,
        categories,
        standards,
        routingConfigs,
        requests,
      });
      const snapshots = computeServiceBacklogSnapshots({
        snapshotDate: '2026-11-15',
        intelligence: intel,
        reconciliation: recon,
        categories,
        slaCounts: {
          breachedByRequestId: new Set([srIdByRef.get(`SR-${metroCode}-2026-4009`)!]),
          approachingByRequestId: new Set([srIdByRef.get(`SR-${metroCode}-2026-4005`)!]),
          escalatedByRequestId: new Set([srIdByRef.get(`SR-${metroCode}-2026-4009`)!]),
        },
      });
      const muniSnap = snapshots.find((s) => s.scopeKey === 'municipality:all')!;
      expect(muniSnap.totalOpenCount).toBe(10);
      expect(
        muniSnap.lt24hCount +
          muniSnap.h24To72hCount +
          muniSnap.d3To7dCount +
          muniSnap.d7To30dCount +
          muniSnap.gt30dCount,
      ).toBe(muniSnap.totalOpenCount);
      expect(muniSnap.missingWorkOrderCount).toBe(1);
      expect(muniSnap.breachedSlaCount).toBe(1);
      expect(muniSnap.approachingSlaCount).toBe(1);
      expect(muniSnap.escalatedCount).toBe(1);
      expect(snapshots.some((s) => s.scopeType === 'service_category')).toBe(true);
      expect(snapshots.some((s) => s.scopeType === 'ward')).toBe(true);
    },
  );

  it('detects SR closed while WO still open AND same-team duplicate WOs on multi-WO categories', () => {
    const categories: ServiceCategoryRecord[] = [
      {
        id: 'cat-w',
        parentId: null,
        code: 'WATER',
        name: 'Water',
        domain: 'water',
        defaultPriority: 'high',
        defaultOrgUnitId: null,
        expectedRoutingDepartment: null,
        requiresCompletionEvidence: true,
        allowsMultipleWorkOrders: true,
        duplicateRadiusMeters: 50,
        duplicateWindowHours: 24,
        isActive: true,
      },
    ];
    const recon = reconcileServiceWorkOrders({
      asOfIso: '2026-11-15T12:00:00Z',
      categories,
      standards: [],
      requests: [
        {
          id: 'sr-closed',
          externalReference: 'SR-CLOSED-1',
          serviceCategory: 'WATER',
          serviceSubcategory: null,
          priority: 'high',
          normalisedStatus: 'closed',
          orgUnitId: null,
          department: null,
          geoAreaId: null,
          ward: null,
          region: null,
          assetReferenceId: null,
          latitude: null,
          longitude: null,
          reportedAt: '2026-11-15T06:00:00Z',
          sourceUpdatedAt: '2026-11-15T09:00:00Z',
          resolvedAt: '2026-11-15T09:00:00Z',
          lastSourceEventAt: '2026-11-15T09:00:00Z',
          isSynthetic: true,
        },
        {
          id: 'sr-dup',
          externalReference: 'SR-DUP-1',
          serviceCategory: 'WATER',
          serviceSubcategory: null,
          priority: 'low',
          normalisedStatus: 'open',
          orgUnitId: null,
          department: null,
          geoAreaId: null,
          ward: null,
          region: null,
          assetReferenceId: null,
          latitude: null,
          longitude: null,
          reportedAt: '2026-11-15T08:00:00Z',
          sourceUpdatedAt: null,
          resolvedAt: null,
          lastSourceEventAt: '2026-11-15T08:00:00Z',
          isSynthetic: true,
        },
      ],
      workOrders: [
        {
          id: 'wo-active-closed-sr',
          externalWorkOrderRef: 'WO-1',
          serviceRequestId: null,
          relatedServiceRequestRefs: ['SR-CLOSED-1'], // linked by related ref!
          orgUnitId: null,
          responsibleDepartment: null,
          assignedTeamRef: 'TEAM-1',
          workCategory: 'PIPE',
          priority: 'high',
          normalisedStatus: 'in_progress',
          scheduledAt: '2026-11-15T07:00:00Z',
          startedAt: '2026-11-15T08:00:00Z',
          completedAt: null,
          sourceUpdatedAt: '2026-11-15T11:00:00Z',
          lastSourceEventAt: '2026-11-15T11:00:00Z',
          completionEvidenceRefs: [],
          isSynthetic: true,
        },
        {
          id: 'wo-dup-1',
          externalWorkOrderRef: 'WO-2',
          serviceRequestId: 'sr-dup',
          relatedServiceRequestRefs: [],
          orgUnitId: null,
          responsibleDepartment: null,
          assignedTeamRef: 'TEAM-SAME',
          workCategory: 'PIPE',
          priority: 'low',
          normalisedStatus: 'dispatched',
          scheduledAt: '2026-11-15T09:00:00Z',
          startedAt: null,
          completedAt: null,
          sourceUpdatedAt: '2026-11-15T11:00:00Z',
          lastSourceEventAt: '2026-11-15T11:00:00Z',
          completionEvidenceRefs: [],
          isSynthetic: true,
        },
        {
          id: 'wo-dup-2',
          externalWorkOrderRef: 'WO-3',
          serviceRequestId: 'sr-dup',
          relatedServiceRequestRefs: [],
          orgUnitId: null,
          responsibleDepartment: null,
          assignedTeamRef: 'TEAM-SAME',
          workCategory: 'PIPE',
          priority: 'low',
          normalisedStatus: 'scheduled',
          scheduledAt: '2026-11-15T10:00:00Z',
          startedAt: null,
          completedAt: null,
          sourceUpdatedAt: '2026-11-15T11:00:00Z',
          lastSourceEventAt: '2026-11-15T11:00:00Z',
          completionEvidenceRefs: [],
          isSynthetic: true,
        },
      ],
    });

    expect(recon.statusInconsistencyCount).toBe(1);
    expect(recon.duplicateWorkOrderCount).toBe(1);
    expect(recon.legitimateMultiWorkOrderCount).toBe(0);

    // Accuracy edge case with FP & FN
    const acc = evaluateServiceWorkOrderAccuracy(recon.findings, [
      { findingType: 'status_inconsistency', targetRef: 'SR-CLOSED-1' },
      { findingType: 'missing_work_order', targetRef: 'SR-OTHER' },
    ]);
    expect(acc.truePositives).toBe(1);
    expect(acc.falsePositives).toBe(1);
    expect(acc.falseNegatives).toBe(1);
    expect(acc.precision).toBe(0.5);
    expect(acc.recall).toBe(0.5);
    expect(acc.f1).toBe(0.5);
  });
});
