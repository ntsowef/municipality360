import { Injectable } from '@nestjs/common';
import { RevenueAssuranceRepository } from '@m360/database';

import type { ExportSheetSection } from './export-types.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export const REVENUE_ASSURANCE_ATTRIBUTION =
  'Source: Municipal360 M360 Revenue Assurance Platform (read-only municipal billing, metering & payment reconciliation — AGENTS.md C3). All discrepancy findings and exposure amounts are analytical indicators for authorised human review and never authorise automated account modifications or service disconnections (AGENTS.md C4). Potential financial exposure is strictly distinct from confirmed recoverable revenue and actual verified recovery (AGENTS.md C5). Municipal360 is not endorsed or certified by National Treasury, AGSA, or any government body (AGENTS.md C10).';

function strOpt(filter: Record<string, unknown>, key: string): string | null {
  const val = filter[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

/**
 * Builds tenant-scoped, OWASP-sanitised multi-sheet M360 Revenue assurance report packs
 * (Phase 4A Sprint 3) via `TenantTx` forced RLS:
 * - `revenue_control_tower_executive` (4 data worksheets: Executive Funnel, Category Breakdown,
 *   Deduplicated Exposures, Verified Recoveries — plus automatic Attribution & Provenance tab = 5 sheets)
 * - `revenue_exposure_register` (detailed deduplicated exposure register with POPIA-masked holders)
 */
@Injectable()
export class RevenueReportService {
  private readonly assuranceRepo = new RevenueAssuranceRepository();

  constructor(private readonly workerDb: WorkerDatabaseService) {}

  async buildSections(
    tenantId: string,
    dataset: string,
    filter: Record<string, unknown>,
  ): Promise<{ sections: ExportSheetSection[]; containsSynthetic: boolean }> {
    const periodCode = strOpt(filter, 'periodCode');

    return this.workerDb.runInActiveTenant(tenantId, async (tx) => {
      const ct = await this.assuranceRepo.getRevenueControlTower(tx, { periodCode });
      const { items: exposures } = await this.assuranceRepo.listExposures(tx, {
        first: 500,
        periodCode: ct.periodCode,
      });
      const { items: recoveries } = await this.assuranceRepo.listRecoveries(tx, {
        first: 500,
        periodCode: ct.periodCode,
      });

      const containsSynthetic =
        ct.hasSyntheticData || exposures.some((e) => e.isSynthetic) || recoveries.some((r) => r.isSynthetic);

      const exposureRows = exposures.map((e) => [
        e.billingPeriod.periodCode,
        e.ruleCode,
        e.category,
        e.severity,
        e.stage,
        e.primaryEntityRef,
        e.customerAccount?.accountNumber ?? '',
        e.customerAccount?.accountHolderMasked ?? '',
        e.meter?.meterNumber ?? '',
        e.isPrimaryInOverlapGroup ? 'PRIMARY' : 'OVERLAP_SUPPRESSED',
        e.grossExposureZar.toFixed(2),
        e.deduplicatedExposureZar.toFixed(2),
        e.exception?.exceptionRef ?? '',
        e.erpCorrectionRef ?? '',
        e.isSynthetic ? 'YES' : 'NO',
        e.summary,
      ]);

      const exposureHeaders = [
        'Period',
        'Rule Code',
        'Category',
        'Severity',
        'Lifecycle Stage',
        'Entity Ref',
        'Account Number',
        'Account Holder (Masked)',
        'Meter Number',
        'Overlap Status',
        'Gross Exposure (ZAR)',
        'Net Deduplicated Exposure (ZAR)',
        'Shared Exception Ref',
        'ERP Correction Ref',
        'Synthetic',
        'Indicator Summary (Review Only)',
      ];

      if (dataset === 'revenue_exposure_register') {
        return {
          sections: [
            {
              sheet: 'Revenue Exposure Register',
              headers: exposureHeaders,
              rows: exposureRows,
            },
          ],
          containsSynthetic,
        };
      }

      const funnelSection: ExportSheetSection = {
        sheet: 'Control Tower Funnel',
        headers: ['Assurance Stage / Metric', 'Value (ZAR or Count)', 'Governance Note'],
        rows: [
          ['Billing Period', ct.periodCode ?? 'All periods', 'Latest assessed period'],
          ['Latest Assessment Ref', ct.latestAssessmentRef ?? 'None', 'Deterministic SHA-256 assessment'],
          [
            'Configured Revenue Rules',
            ct.configuredRevenueRulesCount,
            'Shared tenant.business_rule M360-REV-*',
          ],
          [
            'Total Accounts / Meters / Unlinked Meters',
            `${ct.totalAccounts} / ${ct.totalMeters} / ${ct.unlinkedMeters}`,
            'Master hygiene baseline',
          ],
          [
            'Total Discrepancy Indicators',
            ct.totalFindings,
            'All indicators carry indicatorOnly = true (C4)',
          ],
          [
            'Overlap Groups / Suppressed Findings',
            `${ct.overlapGroupCount} / ${ct.suppressedFindingCount}`,
            'Prevents exposure double-counting',
          ],
          [
            'Gross Exposure Indicator (ZAR)',
            ct.grossExposureZar,
            'Sum before overlap deduplication (NOT recovery)',
          ],
          [
            'Overlap-Suppressed Exposure (ZAR)',
            ct.overlapSuppressedZar,
            'Secondary overlapping anomalies suppressed from net',
          ],
          [
            'Net Deduplicated Exposure Indicator (ZAR)',
            ct.netDeduplicatedExposureZar,
            'Deduplicated potential exposure (NOT recovery, C5)',
          ],
          [
            'Confirmed Billing Errors (ZAR)',
            ct.confirmedBillingErrorZar,
            'Substantiated during municipal investigation',
          ],
          [
            'Authorised ERP Corrections (ZAR)',
            ct.authorisedCorrectionZar,
            'Authorised externally; M360 never auto-writes ERP (C3)',
          ],
          [
            'Verified ERP Adjustments (ZAR)',
            ct.verifiedAdjustmentZar,
            'Confirmed by independent SoD verifier',
          ],
          [
            'Confirmed Recoverable Amount (ZAR)',
            ct.confirmedRecoverableAmountZar,
            'Independently verified recoverable balance (C5)',
          ],
          [
            'Actual Verified Recovery (ZAR)',
            ct.actualRecoveredAmountZar,
            'Independently verified collected / settled recovery (C5)',
          ],
        ],
      };

      const categorySection: ExportSheetSection = {
        sheet: 'Category Breakdown',
        headers: [
          'Discrepancy Category',
          'Total Indicators',
          'Primary Indicators',
          'Overlap Suppressed',
          'Gross Exposure (ZAR)',
          'Net Deduplicated Exposure (ZAR)',
        ],
        rows: ct.categoryBreakdown.map((c) => [
          c.category,
          c.findingCount,
          c.primaryCount,
          c.suppressedCount,
          c.grossExposureZar,
          c.netDeduplicatedExposureZar,
        ]),
      };

      const recoverySection: ExportSheetSection = {
        sheet: 'Verified Recoveries',
        headers: [
          'Recovery Ref',
          'Period',
          'Status',
          'Exposure Ref',
          'Account Number',
          'Confirmed Error (ZAR)',
          'Authorised Correction (ZAR)',
          'Verified Adjustment (ZAR)',
          'Confirmed Recoverable (ZAR)',
          'Actual Recovered (ZAR)',
          'ERP Adjustment Ref',
          'Recorded By',
          'Verified By (SoD)',
          'Synthetic',
        ],
        rows: recoveries.map((r) => [
          r.recoveryRef,
          r.billingPeriod.periodCode,
          r.status,
          r.financialExposure.primaryEntityRef,
          r.customerAccount?.accountNumber ?? '',
          r.confirmedBillingErrorZar.toFixed(2),
          r.authorisedCorrectionZar.toFixed(2),
          r.verifiedAdjustmentZar.toFixed(2),
          r.confirmedRecoverableAmountZar.toFixed(2),
          r.actualRecoveredAmountZar.toFixed(2),
          r.erpAdjustmentRef,
          r.recordedBy,
          r.verifiedBy ?? 'PENDING_VERIFICATION',
          r.isSynthetic ? 'YES' : 'NO',
        ]),
      };

      return {
        sections: [
          funnelSection,
          categorySection,
          { sheet: 'Deduplicated Exposures', headers: exposureHeaders, rows: exposureRows },
          recoverySection,
        ],
        containsSynthetic,
      };
    });
  }
}
