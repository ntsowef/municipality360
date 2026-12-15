import { Injectable } from '@nestjs/common';
import { ServiceControlTowerRepository } from '@m360/database';

import type { ExportSheetSection } from './export-types.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export const SERVICE_ASSURANCE_ATTRIBUTION =
  'Source: Municipal360 M360 Service Delivery Assurance (read-only assurance over authoritative municipal CRM and FSM data ingested via M360 Connect — AGENTS.md C3). All repeat-failure clusters, verification gaps, and contractor indicators are for authorised human review only and never mutate external tickets or authorise automated contractor penalties (AGENTS.md C4). Reported CRM closures are tracked separately from independently verified physical resolutions (SoD enforced). Demonstration SLA targets are explicitly flagged and do not represent official council-approved SLA schedules without a cited council resolution (AGENTS.md C9). Municipal360 is not endorsed or certified by any government body (AGENTS.md C10).';

function strOpt(filter: Record<string, unknown>, key: string): string | null {
  const val = filter[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

/**
 * Builds tenant-scoped, OWASP-sanitised multi-sheet M360 Service Delivery Assurance report packs
 * (Phase 4B Sprint 6) strictly inside forced-RLS `TenantTx`:
 * - `service_control_tower_executive` (4 data tabs: Executive Summary, Ward & Regional Performance,
 *   Department & Contractor Assurance, Repeat Failures & Methodology — plus automatic Attribution & Provenance tab = 5 sheets)
 * - `service_ward_performance` (ward, regional, departmental & category KPI rollup table)
 * - `service_verification_audit` (detailed reported vs verified resolutions & completion evidence audit trail)
 */
@Injectable()
export class ServiceReportService {
  private readonly ctRepo = new ServiceControlTowerRepository();

  constructor(private readonly workerDb: WorkerDatabaseService) {}

  async buildSections(
    tenantId: string,
    dataset: string,
    filter: Record<string, unknown>,
  ): Promise<{ sections: ExportSheetSection[]; containsSynthetic: boolean }> {
    const periodCode = strOpt(filter, 'periodCode');

    return this.workerDb.runInActiveTenant(tenantId, async (tx) => {
      const ct = await this.ctRepo.getServiceControlTower(tx, {
        periodCode,
        applySmallCountSuppression: true,
      });
      const resolutions = await this.ctRepo.listResolutions(tx, { limit: 500 });
      const feedback = await this.ctRepo.listCitizenFeedback(tx, { limit: 500 });

      const containsSynthetic =
        ct.hasSyntheticData || resolutions.some((r) => r.isSynthetic) || feedback.some((f) => f.isSynthetic);

      const perfHeaders = [
        'Period',
        'Scope Type',
        'Scope Label',
        'Total Requests',
        'Open Backlog',
        'Resolved',
        'Reported Resolutions',
        'Verified Resolutions',
        'Verification Rate (%)',
        'SLA Evaluated',
        'SLA Met',
        'SLA Compliance (%)',
        'Avg Resolution (Min)',
        'Reopened',
        'Reopen Rate (%)',
        'Repeat Failures',
        'Missing Evidence',
        'Citizen Feedback Count',
        'Avg Citizen Rating (1-5)',
        'Citizen Confirmed (%)',
        'Demonstration Standards (C9)',
        'Synthetic',
      ];

      const mapPerfRow = (p: (typeof ct.wardPerformance)[number]) => [
        p.periodCode,
        p.scopeType,
        p.scopeLabel,
        p.totalRequests,
        p.openBacklogCount,
        p.resolvedCount,
        p.reportedResolvedCount,
        p.verifiedResolvedCount,
        p.verificationRatePct?.toFixed(2) ?? '',
        p.slaEvaluatedCount,
        p.slaMetCount,
        p.slaCompliancePct?.toFixed(2) ?? '',
        p.avgResolutionMinutes?.toFixed(2) ?? '',
        p.reopenedCount,
        p.reopenRatePct?.toFixed(2) ?? '',
        p.repeatFailureCount,
        p.missingEvidenceCount,
        p.citizenFeedbackCount,
        p.avgCitizenRating?.toFixed(2) ?? '',
        p.citizenConfirmationRatePct?.toFixed(2) ?? '',
        p.isDemonstrationStandards ? 'YES (DEMO TARGET)' : 'COUNCIL APPROVED',
        p.isSynthetic ? 'YES' : 'NO',
      ];

      const verificationHeaders = [
        'Resolution Ref',
        'Service Request',
        'Work Order',
        'Category',
        'Ward',
        'Department',
        'Contractor Ref',
        'Contractor Name',
        'Reported By',
        'Reported At (UTC)',
        'Verification Status',
        'Independently Verified',
        'Verified By (SoD)',
        'Verified At (UTC)',
        'Accepted Evidence Count',
        'Total Evidence Count',
        'Synthetic',
        'Verification Note',
      ];

      const verificationRows = resolutions.map((r) => [
        r.resolutionRef,
        r.serviceRequest.externalReference,
        r.workOrder?.externalWorkOrderRef ?? '',
        r.serviceRequest.serviceSubcategory ?? r.serviceRequest.serviceCategory,
        r.serviceRequest.ward ?? '',
        r.serviceRequest.department ?? '',
        r.contractorRef ?? '',
        r.contractorName ?? '',
        r.reportedBy,
        r.reportedResolutionAt.toISOString(),
        r.verificationStatus,
        r.isVerifiedResolution ? 'YES' : 'NO',
        r.verifiedBy ?? '',
        r.verifiedAt ? r.verifiedAt.toISOString() : '',
        r.evidence.filter((e) => e.reviewStatus === 'accepted').length,
        r.evidence.length,
        r.isSynthetic ? 'YES' : 'NO',
        r.verificationNote ?? '',
      ]);

      if (dataset === 'service_ward_performance') {
        return {
          sections: [
            {
              sheet: 'Ward & Regional Performance',
              headers: perfHeaders,
              rows: [
                ...ct.regionalPerformance.map(mapPerfRow),
                ...ct.wardPerformance.map(mapPerfRow),
                ...ct.departmentalPerformance.map(mapPerfRow),
                ...ct.categoryPerformance.map(mapPerfRow),
              ],
            },
          ],
          containsSynthetic,
        };
      }

      if (dataset === 'service_verification_audit') {
        return {
          sections: [
            {
              sheet: 'Resolution Verification Audit',
              headers: verificationHeaders,
              rows: verificationRows,
            },
          ],
          containsSynthetic,
        };
      }

      // Default: 4 data sections + automatic Attribution & Provenance = 5-sheet Executive Pack
      const summarySection: ExportSheetSection = {
        sheet: 'Control Tower Executive',
        headers: ['Service Delivery KPI', 'Value', 'Governance & Formula Note'],
        rows: [
          ['Reporting Period', ct.periodCode, 'Latest persisted performance period'],
          ['Total Canonical Service Requests', ct.totalRequests, 'Ingested read-only via M360 Connect'],
          [
            'Open Backlog / Resolved',
            `${ct.openBacklogCount} / ${ct.resolvedCount}`,
            'Active vs closed canonical tickets',
          ],
          [
            'Reported vs Verified Resolutions',
            `${ct.reportedResolvedCount} reported / ${ct.verifiedResolvedCount} verified (${ct.verificationRatePct ?? 'N/A'}%)`,
            'SVC-IND-01: Reported closure != independent SoD verification',
          ],
          [
            'Pending / Rejected / Reopened Verifications',
            `${ct.pendingVerificationCount} / ${ct.rejectedVerificationCount} / ${ct.reopenedAfterVerificationCount}`,
            'Resolutions requiring evidence or follow-up review',
          ],
          [
            'SLA Compliance Rate',
            `${ct.slaCompliancePct ?? 'N/A'}% (${ct.slaMetCount}/${ct.slaEvaluatedCount} met; ${ct.slaBreachedCount} breached)`,
            ct.usesDemonstrationStandards
              ? 'SVC-IND-02: Demonstration SLA targets active (AGENTS.md C9)'
              : 'SVC-IND-02: Council-approved SLA targets',
          ],
          [
            'Mean Time to Resolution (Min)',
            ct.avgResolutionMinutes ?? 'N/A',
            'SVC-IND-03: NULL when zero valid resolved tickets',
          ],
          [
            'Incident Reopen Rate',
            `${ct.reopenRatePct ?? 'N/A'}% (${ct.reopenedCount} reopened)`,
            'SVC-IND-04: Quality indicator for review only (C4)',
          ],
          [
            'Active Repeat Failure Clusters',
            ct.activeRepeatFailureCount,
            'SVC-IND-06: Strictly separated from open duplicate clusters',
          ],
          ['Active SLA Escalations', ct.activeEscalationCount, 'Shared Phase 3 service_delivery escalations'],
          [
            'Zero-PII Citizen Feedback',
            `${ct.citizenFeedbackCount} responses | Avg Rating: ${ct.avgCitizenRating ?? 'N/A'}/5 | Confirmed: ${ct.citizenConfirmationRatePct ?? 'N/A'}%`,
            'SVC-IND-07 & SVC-IND-08: Zero complainant PII stored (C8)',
          ],
        ],
      };

      const wardRegionSection: ExportSheetSection = {
        sheet: 'Ward & Regional KPIs',
        headers: perfHeaders,
        rows: [...ct.regionalPerformance.map(mapPerfRow), ...ct.wardPerformance.map(mapPerfRow)],
      };

      const deptContractorSection: ExportSheetSection = {
        sheet: 'Dept & Contractor Assurance',
        headers: perfHeaders,
        rows: [...ct.departmentalPerformance.map(mapPerfRow), ...ct.contractorPerformance.map(mapPerfRow)],
      };

      const repeatsMethodologySection: ExportSheetSection = {
        sheet: 'Repeat Failures & Formulas',
        headers: ['Type / Code', 'Scope / Name', 'Status / Formula', 'Details / Exclusions'],
        rows: [
          ...ct.repeatFailures.map((rf) => [
            `REPEAT:${rf.serviceCategoryCode}`,
            `${rf.ward ?? 'Unassigned'} (${rf.occurrenceCount} incidents)`,
            `${rf.status} (${rf.severity}, indicatorOnly=true)`,
            rf.summary,
          ]),
          ...ct.methodology.map((m) => [
            m.code,
            m.name,
            m.formula,
            `${m.exclusionsAndNullRule} | ${m.c9Notice}`,
          ]),
        ],
      };

      return {
        sections: [summarySection, wardRegionSection, deptContractorSection, repeatsMethodologySection],
        containsSynthetic,
      };
    });
  }
}
