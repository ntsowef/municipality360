import {
  buildGeographicServiceIntelligence,
  computeServicePerformanceRollups,
  detectRepeatFailures,
  SERVICE_CONTROL_TOWER_METHODOLOGY,
  validateResolutionVerification,
} from './control-tower.js';
import { generateSyntheticServiceDataset, SERVICE_METRO_CODES } from './synthetic-service.js';
import { generateSyntheticServiceSprint6Dataset } from './synthetic-sprint6.js';
import { generateSyntheticServiceWorkOrders } from './synthetic-work-orders.js';
import type { ServiceCategoryRecord, ServiceRequestIntelligenceInput } from './types.js';

describe('@m360/service-engine (Phase 4B Sprint 6: Verification SoD, Repeat Failures, Performance & GIS)', () => {
  it('enforces Segregation of Duties and mandatory completion evidence on resolution verification', () => {
    const sodFail = validateResolutionVerification({
      currentStatus: 'pending_verification',
      targetStatus: 'verified',
      reportedBy: 'Crew-Lead-01',
      verifierSubject: '  crew-lead-01  ',
      requiresCompletionEvidence: true,
      acceptedEvidenceCount: 2,
      verificationNote: 'Attempted self-verification',
    });
    expect(sodFail.ok).toBe(false);
    expect(sodFail.reasonCode).toBe('SOD_VIOLATION');

    const noEvidence = validateResolutionVerification({
      currentStatus: 'pending_verification',
      targetStatus: 'verified',
      reportedBy: 'crew-lead-01',
      verifierSubject: 'verifier-qa-01',
      requiresCompletionEvidence: true,
      acceptedEvidenceCount: 0,
      verificationNote: 'Attempting to verify without accepted evidence',
    });
    expect(noEvidence.ok).toBe(false);
    expect(noEvidence.reasonCode).toBe('MISSING_REQUIRED_EVIDENCE');

    const badReopen = validateResolutionVerification({
      currentStatus: 'pending_verification',
      targetStatus: 'reopened_after_verification',
      reportedBy: 'crew-lead-01',
      verifierSubject: 'verifier-qa-01',
      requiresCompletionEvidence: true,
      acceptedEvidenceCount: 1,
      verificationNote: 'Cannot reopen before verification',
    });
    expect(badReopen.ok).toBe(false);
    expect(badReopen.reasonCode).toBe('INVALID_TRANSITION');

    const shortNote = validateResolutionVerification({
      currentStatus: 'pending_verification',
      targetStatus: 'verified',
      reportedBy: 'crew-lead-01',
      verifierSubject: 'verifier-qa-01',
      requiresCompletionEvidence: false,
      acceptedEvidenceCount: 0,
      verificationNote: 'ok',
    });
    expect(shortNote.ok).toBe(false);
    expect(shortNote.reasonCode).toBe('NOTE_REQUIRED');

    const ok = validateResolutionVerification({
      currentStatus: 'pending_verification',
      targetStatus: 'verified',
      reportedBy: 'crew-lead-01',
      verifierSubject: 'verifier-qa-01',
      requiresCompletionEvidence: true,
      acceptedEvidenceCount: 1,
      verificationNote: 'Independent site sign-off and photo verified.',
    });
    expect(ok.ok).toBe(true);
  });

  it('detects genuine repeat infrastructure failures while excluding single-event open duplicate clusters across all 8 metros', () => {
    for (const metro of SERVICE_METRO_CODES) {
      const baseline = generateSyntheticServiceDataset(metro);
      const woDataset = generateSyntheticServiceWorkOrders(metro, baseline.asOfIso);

      const categories: ServiceCategoryRecord[] = baseline.categories.map((c, idx) => ({
        id: `00000000-0000-7000-8000-${String(idx + 1).padStart(12, '0')}`,
        parentId: null,
        code: c.code,
        name: c.name,
        domain: c.domain,
        defaultPriority: c.defaultPriority,
        defaultOrgUnitId: null,
        expectedRoutingDepartment: c.expectedRoutingDepartment ?? null,
        requiresCompletionEvidence: c.requiresCompletionEvidence,
        allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
        duplicateRadiusMeters: c.duplicateRadiusMeters,
        duplicateWindowHours: c.duplicateWindowHours,
        isActive: c.isActive,
      }));

      const requests: ServiceRequestIntelligenceInput[] = baseline.requests.map((r, idx) => ({
        id: `00000000-0000-7000-9000-${String(idx + 1).padStart(12, '0')}`,
        externalReference: r.externalReference,
        serviceCategory: r.serviceCategory,
        serviceSubcategory: r.serviceSubcategory,
        priority: r.priority,
        normalisedStatus: r.normalisedStatus,
        orgUnitId: null,
        department: r.department,
        geoAreaId: null,
        ward: r.ward,
        region: r.region,
        assetReferenceId: null,
        latitude: r.latitude,
        longitude: r.longitude,
        reportedAt: r.reportedAt,
        sourceUpdatedAt: r.sourceUpdatedAt,
        resolvedAt: r.resolvedAt,
        lastSourceEventAt: r.lastSourceEventAt,
        isSynthetic: true,
      }));

      const srIdByRef = new Map(requests.map((r) => [r.externalReference, r.id]));
      const workOrders = woDataset.workOrders.map((w, idx) => ({
        id: `00000000-0000-7000-a000-${String(idx + 1).padStart(12, '0')}`,
        externalWorkOrderRef: w.externalWorkOrderRef,
        serviceRequestId: w.serviceRequestExternalRef
          ? (srIdByRef.get(w.serviceRequestExternalRef) ?? null)
          : null,
        relatedServiceRequestRefs: w.relatedServiceRequestRefs,
        orgUnitId: null,
        responsibleDepartment: w.responsibleDepartment,
        assignedTeamRef: w.assignedTeamRef,
        workCategory: w.workCategory,
        priority: w.priority,
        normalisedStatus: w.normalisedStatus,
        scheduledAt: w.scheduledAt,
        startedAt: w.startedAt,
        completedAt: w.completedAt,
        sourceUpdatedAt: w.sourceUpdatedAt,
        lastSourceEventAt: w.lastSourceEventAt,
        completionEvidenceRefs: w.completionEvidenceRefs,
        isSynthetic: true,
      }));

      const repeats = detectRepeatFailures({ requests, workOrders, categories });
      // SR 4011 (resolved sewer) + SR 4012 (open sewer 10 days later, ~12m away) MUST be detected!
      expect(repeats.length).toBe(1);
      expect(repeats[0]!.serviceCategoryCode).toBe('SAN-SEWER');
      expect(repeats[0]!.occurrenceCount).toBe(2);
      expect(repeats[0]!.indicatorOnly).toBe(true);
      expect(repeats[0]!.relatedRequestRefs).toEqual([`SR-${metro}-2026-4011`, `SR-${metro}-2026-4012`]);
      // Open duplicate cluster SR 4006 + SR 4007 (both open within 2 hours) MUST NOT be flagged as repeat failure!
      expect(repeats.some((r) => r.relatedRequestRefs.includes(`SR-${metro}-2026-4006`))).toBe(false);
    }
  });

  it('computes NULL-preserving exact Decimal performance rollups across all 6 scopes and enforces small-count GIS suppression', () => {
    const baseline = generateSyntheticServiceDataset('NMA');
    const s6 = generateSyntheticServiceSprint6Dataset('NMA', baseline.asOfIso);

    const categories: ServiceCategoryRecord[] = baseline.categories.map((c, idx) => ({
      id: `00000000-0000-7000-8000-${String(idx + 1).padStart(12, '0')}`,
      parentId: null,
      code: c.code,
      name: c.name,
      domain: c.domain,
      defaultPriority: c.defaultPriority,
      defaultOrgUnitId: null,
      expectedRoutingDepartment: c.expectedRoutingDepartment ?? null,
      requiresCompletionEvidence: c.requiresCompletionEvidence,
      allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
      duplicateRadiusMeters: c.duplicateRadiusMeters,
      duplicateWindowHours: c.duplicateWindowHours,
      isActive: c.isActive,
    }));

    const requests: ServiceRequestIntelligenceInput[] = baseline.requests.map((r, idx) => ({
      id: `00000000-0000-7000-9000-${String(idx + 1).padStart(12, '0')}`,
      externalReference: r.externalReference,
      serviceCategory: r.serviceCategory,
      serviceSubcategory: r.serviceSubcategory,
      priority: r.priority,
      normalisedStatus: r.normalisedStatus,
      orgUnitId: null,
      department: r.department,
      geoAreaId: null,
      ward: r.ward,
      region: r.region,
      assetReferenceId: null,
      latitude: r.latitude,
      longitude: r.longitude,
      reportedAt: r.reportedAt,
      sourceUpdatedAt: r.sourceUpdatedAt,
      resolvedAt: r.resolvedAt,
      lastSourceEventAt: r.lastSourceEventAt,
      isSynthetic: true,
    }));

    const srIdByRef = new Map(requests.map((r) => [r.externalReference, r.id]));
    const resolutions = s6.resolutions.map((res, idx) => ({
      id: `00000000-0000-7000-b000-${String(idx + 1).padStart(12, '0')}`,
      serviceRequestId: srIdByRef.get(res.serviceRequestExternalRef)!,
      verificationStatus: res.verificationStatus,
      contractorRef: res.contractorRef,
      contractorName: res.contractorName,
      acceptedEvidenceCount: res.evidence.filter((e) => e.reviewStatus === 'accepted').length,
      requiresCompletionEvidence: true,
      isSynthetic: true,
    }));
    const feedback = s6.feedback.map((f) => ({
      serviceRequestId: srIdByRef.get(f.serviceRequestExternalRef)!,
      rating: f.rating,
      resolutionConfirmedByCitizen: f.resolutionConfirmedByCitizen,
      isSynthetic: true,
    }));
    const slaClocks = [
      { entityId: srIdByRef.get('SR-NMA-2026-4002')!, status: 'met' as const, isDemonstrationTarget: true },
      {
        entityId: srIdByRef.get('SR-NMA-2026-4009')!,
        status: 'breached' as const,
        isDemonstrationTarget: true,
      },
      {
        entityId: srIdByRef.get('SR-NMA-2026-4001')!,
        status: 'running' as const,
        isDemonstrationTarget: true,
      },
    ];
    const repeats = detectRepeatFailures({ requests, categories });

    const rollups = computeServicePerformanceRollups({
      periodCode: s6.periodCode,
      requests,
      categories,
      resolutions,
      slaClocks,
      repeatFailures: repeats,
      feedback,
      usesDemonstrationStandards: true,
    });

    const muni = rollups.find((r) => r.scopeKey === 'municipality:all')!;
    expect(muni.totalRequests).toBe(12);
    expect(muni.reportedResolvedCount).toBe(5);
    expect(muni.verifiedResolvedCount).toBe(1);
    expect(muni.verificationRatePct).toBe('20.00');
    expect(muni.slaEvaluatedCount).toBe(2);
    expect(muni.slaMetCount).toBe(1);
    expect(muni.slaCompliancePct).toBe('50.00');
    expect(muni.citizenFeedbackCount).toBe(6);
    expect(muni.avgCitizenRating).toBe('2.83');
    expect(muni.citizenConfirmationRatePct).toBe('40.00');
    expect(muni.isDemonstrationStandards).toBe(true);

    // Contractor assurance rollup checks
    const wasteCtr = rollups.find((r) => r.scopeKey === 'contractor:ctr-waste-01')!;
    expect(wasteCtr.verificationRatePct).toBe('100.00');
    const sewerCtr = rollups.find((r) => r.scopeKey === 'contractor:ctr-sewer-02')!;
    expect(sewerCtr.verificationRatePct).toBe('0.00');
    expect(sewerCtr.missingEvidenceCount).toBe(1);

    // NULL-when-unavailable check (empty scope must return null, NEVER 0.00%)
    const emptyRollups = computeServicePerformanceRollups({
      periodCode: '2026-11',
      requests: [],
      categories,
      resolutions: [],
      slaClocks: [],
      repeatFailures: [],
      feedback: [],
      usesDemonstrationStandards: true,
    });
    const emptyMuni = emptyRollups[0]!;
    expect(emptyMuni.verificationRatePct).toBeNull();
    expect(emptyMuni.slaCompliancePct).toBeNull();
    expect(emptyMuni.avgResolutionMinutes).toBeNull();
    expect(emptyMuni.avgCitizenRating).toBeNull();

    // Small-count suppression (< 5 suppressed when enabled, visible when disabled)
    const suppressedGeo = buildGeographicServiceIntelligence({
      requests,
      resolutions,
      slaClocks,
      repeatFailures: repeats,
      applySmallCountSuppression: true,
    });
    expect(suppressedGeo.smallCountSuppressionApplied).toBe(true);
    expect(suppressedGeo.suppressedWardCount).toBeGreaterThanOrEqual(1);
    const ward2Suppressed = suppressedGeo.wards.find((w) => w.ward === 'Ward 2')!;
    expect(ward2Suppressed.suppressedSmallCount).toBe(true);
    expect(ward2Suppressed.totalRequests).toBeNull();

    const operationalGeo = buildGeographicServiceIntelligence({
      requests,
      resolutions,
      slaClocks,
      repeatFailures: repeats,
      applySmallCountSuppression: false,
    });
    const ward2Ops = operationalGeo.wards.find((w) => w.ward === 'Ward 2')!;
    expect(ward2Ops.suppressedSmallCount).toBe(false);
    expect(ward2Ops.totalRequests).toBe(4);

    expect(SERVICE_CONTROL_TOWER_METHODOLOGY).toHaveLength(8);
  });
});
