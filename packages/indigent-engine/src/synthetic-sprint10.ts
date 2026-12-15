import type {
  BenefitAssociationModeCode,
  BenefitCategoryCode,
  BenefitDeliveryStateCode,
  BenefitPackageItem,
  BenefitUnitTypeCode,
} from './benefits-types.js';

const SUPPORTED_METROS = ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH'] as const;

function normaliseMetroCode(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!(SUPPORTED_METROS as readonly string[]).includes(upper)) {
    throw new Error(`Unsupported SA metro code "${code}". Expected one of: ${SUPPORTED_METROS.join(', ')}.`);
  }
  return upper;
}

export interface SyntheticBenefitTypeFixture {
  code: string;
  name: string;
  category: BenefitCategoryCode;
  unitType: BenefitUnitTypeCode;
  monthlyQuantityAllowance: string | null;
  monthlySubsidyCapZar: string | null;
  ratesRebatePercentage: string | null;
  supportsAccountlessHouseholds: boolean;
  description: string;
}

export interface SyntheticBenefitPackageFixture {
  packageCode: string;
  name: string;
  eligibilityTier: string;
  description: string;
  supportsAccountlessHouseholds: boolean;
  entitlements: BenefitPackageItem[];
}

export interface SyntheticBenefitAllocationFixture {
  registrationRef: string;
  packageCode: string;
  benefitTypeCode: string;
  allocationRef: string;
  associationMode: BenefitAssociationModeCode;
  municipalAccountRef: string | null;
  meterNumberRef: string | null;
  communalPointRef: string | null;
  allocatedMonthlyQuantity: string | null;
  allocatedMonthlyValueZar: string | null;
  effectiveFrom: string;
  effectiveTo: string;
  deliveryState: BenefitDeliveryStateCode;
  createdBy: string;
  authorisedBy: string | null;
  notes: string;
}

export interface SyntheticDebtReliefFixture {
  registrationRef: string;
  debtReliefRef: string;
  municipalAccountRef: string | null;
  arrearsBalanceAsOfZar: string;
  requestedWriteOffZar: string;
  writeOffConditionSummary: string;
  submittedBy: string;
  decision?: {
    outcome: 'approved_for_erp_instruction' | 'declined';
    approvedWriteOffZar: string | null;
    decisionNote: string;
    decidedBy: string;
  };
}

export interface SyntheticIndigentSprint10Dataset {
  metroCode: string;
  isSynthetic: true;
  benefitTypes: SyntheticBenefitTypeFixture[];
  benefitPackages: SyntheticBenefitPackageFixture[];
  allocations: SyntheticBenefitAllocationFixture[];
  debtReliefApplications: SyntheticDebtReliefFixture[];
}

/**
 * Generates deterministic, zero-PII Phase 4C Sprint 10 synthetic fixtures for any of the 8 SA metros:
 * - 5 C9-labelled demonstration Free Basic Services benefit schedules (`isDemonstrationSchedule = true`)
 * - 2 Benefit Packages (Formal Account-Holding & Accountless/Informal Settlement)
 * - 6 Benefit Allocations seeding Scenario #12 (electricity benefit not yet allocated) &
 *   Scenario #13 (water subsidy allocated but not yet reflected in billing), plus communal standpipe &
 *   informal voucher allocations for accountless households
 * - 2 Debt Relief Applications demonstrating C3 (`requiresExternalErpExecution = true`) & C5 separation
 */
export function generateSyntheticIndigentSprint10Dataset(
  metroCodeInput: string,
): SyntheticIndigentSprint10Dataset {
  const metro = normaliseMetroCode(metroCodeInput);

  return {
    metroCode: metro,
    isSynthetic: true,
    benefitTypes: [
      {
        code: 'FBW-WATER',
        name: 'Free Basic Water Allowance (Demonstration Schedule)',
        category: 'free_basic_water',
        unitType: 'kilolitres_per_month',
        monthlyQuantityAllowance: '6.0000',
        monthlySubsidyCapZar: '185.00',
        ratesRebatePercentage: null,
        supportsAccountlessHouseholds: true,
        description:
          'Illustrative 6 kL/month basic water allocation for demonstration only (C9: replace with Council-approved tariff schedule).',
      },
      {
        code: 'FBE-ELEC',
        name: 'Free Basic Electricity Token Allowance (Demonstration Schedule)',
        category: 'free_basic_electricity',
        unitType: 'kwh_per_month',
        monthlyQuantityAllowance: '50.0000',
        monthlySubsidyCapZar: '145.00',
        ratesRebatePercentage: null,
        supportsAccountlessHouseholds: true,
        description:
          'Illustrative 50 kWh/month prepaid electricity allocation or informal alternative-energy equivalent (C9 demonstration parameter).',
      },
      {
        code: 'FBS-SANITATION',
        name: 'Basic Sanitation Monthly Subsidy (Demonstration Schedule)',
        category: 'sanitation_subsidy',
        unitType: 'zar_per_month',
        monthlyQuantityAllowance: null,
        monthlySubsidyCapZar: '120.00',
        ratesRebatePercentage: null,
        supportsAccountlessHouseholds: false,
        description: 'Illustrative monthly municipal sanitation billing credit for formal indigent accounts.',
      },
      {
        code: 'FBR-REFUSE',
        name: 'Refuse Removal Monthly Subsidy (Demonstration Schedule)',
        category: 'refuse_removal_subsidy',
        unitType: 'zar_per_month',
        monthlyQuantityAllowance: null,
        monthlySubsidyCapZar: '95.00',
        ratesRebatePercentage: null,
        supportsAccountlessHouseholds: false,
        description: 'Illustrative monthly refuse collection billing credit for formal indigent accounts.',
      },
      {
        code: 'RATES-REBATE',
        name: 'Indigent Property Rates Rebate (Demonstration Schedule)',
        category: 'property_rates_rebate',
        unitType: 'percentage_rebate',
        monthlyQuantityAllowance: null,
        monthlySubsidyCapZar: '250.00',
        ratesRebatePercentage: '100.00',
        supportsAccountlessHouseholds: false,
        description: 'Illustrative 100% residential property rates rebate subject to policy valuation cap.',
      },
    ],
    benefitPackages: [
      {
        packageCode: `PKG-${metro}-FORMAL-V1`,
        name: `${metro} Formal Indigent Household Package (Demo FY2026/27)`,
        eligibilityTier: 'tier_1_full_indigent',
        description:
          'Demonstration Free Basic Services bundle for approved indigent households with direct municipal billing/prepaid meters.',
        supportsAccountlessHouseholds: false,
        entitlements: [
          {
            benefitTypeCode: 'FBW-WATER',
            monthlyQuantityOverride: '6.0000',
            monthlyValueCapZarOverride: '185.00',
            defaultAssociationMode: 'direct_municipal_account',
          },
          {
            benefitTypeCode: 'FBE-ELEC',
            monthlyQuantityOverride: '50.0000',
            monthlyValueCapZarOverride: '145.00',
            defaultAssociationMode: 'prepaid_electricity_meter',
          },
          {
            benefitTypeCode: 'FBS-SANITATION',
            monthlyValueCapZarOverride: '120.00',
            defaultAssociationMode: 'direct_municipal_account',
          },
          {
            benefitTypeCode: 'FBR-REFUSE',
            monthlyValueCapZarOverride: '95.00',
            defaultAssociationMode: 'direct_municipal_account',
          },
          {
            benefitTypeCode: 'RATES-REBATE',
            ratesRebatePctOverride: '100.00',
            monthlyValueCapZarOverride: '250.00',
            defaultAssociationMode: 'direct_municipal_account',
          },
        ],
      },
      {
        packageCode: `PKG-${metro}-INFORMAL-V1`,
        name: `${metro} Accountless / Informal Settlement Package (Demo FY2026/27)`,
        eligibilityTier: 'tier_1_accountless_informal',
        description:
          'Demonstration package accommodating approved residents without individual municipal billing accounts via communal standpipes and energy vouchers.',
        supportsAccountlessHouseholds: true,
        entitlements: [
          {
            benefitTypeCode: 'FBW-WATER',
            monthlyQuantityOverride: '6.0000',
            monthlyValueCapZarOverride: '185.00',
            defaultAssociationMode: 'shared_or_communal_meter',
          },
          {
            benefitTypeCode: 'FBE-ELEC',
            monthlyQuantityOverride: '50.0000',
            monthlyValueCapZarOverride: '145.00',
            defaultAssociationMode: 'informal_settlement_voucher',
          },
        ],
      },
    ],
    allocations: [
      {
        // Scenario #13 setup: water subsidy allocated on formal account, awaiting billing credit confirmation
        registrationRef: `REG-${metro}-2026-7001`,
        packageCode: `PKG-${metro}-FORMAL-V1`,
        benefitTypeCode: 'FBW-WATER',
        allocationRef: `ALLOC-${metro}-7001-WATER`,
        associationMode: 'direct_municipal_account',
        municipalAccountRef: `ACC-${metro}-IND-7001`,
        meterNumberRef: `MTR-${metro}-W-7001`,
        communalPointRef: null,
        allocatedMonthlyQuantity: '6.0000',
        allocatedMonthlyValueZar: '185.00',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
        deliveryState: 'allocated_pending_delivery',
        createdBy: 'indigent-intake-officer-1',
        authorisedBy: 'indigent-approver-1',
        notes:
          'Scenario #13 baseline: Free Basic Water allocated; Sprint 11 reconciles against billing credits.',
      },
      {
        // Scenario #12 setup: approved electricity benefit not yet allocated on prepaid vending
        registrationRef: `REG-${metro}-2026-7001`,
        packageCode: `PKG-${metro}-FORMAL-V1`,
        benefitTypeCode: 'FBE-ELEC',
        allocationRef: `ALLOC-${metro}-7001-ELEC`,
        associationMode: 'prepaid_electricity_meter',
        municipalAccountRef: `ACC-${metro}-IND-7001`,
        meterNumberRef: `PPM-${metro}-E-7001`,
        communalPointRef: null,
        allocatedMonthlyQuantity: '50.0000',
        allocatedMonthlyValueZar: '145.00',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
        deliveryState: 'approved_not_yet_allocated',
        createdBy: 'indigent-intake-officer-1',
        authorisedBy: 'indigent-approver-1',
        notes: 'Scenario #12 baseline: Approved 50 kWh FBE entitlement not yet allocated in vending system.',
      },
      {
        registrationRef: `REG-${metro}-2026-7001`,
        packageCode: `PKG-${metro}-FORMAL-V1`,
        benefitTypeCode: 'FBS-SANITATION',
        allocationRef: `ALLOC-${metro}-7001-SAN`,
        associationMode: 'direct_municipal_account',
        municipalAccountRef: `ACC-${metro}-IND-7001`,
        meterNumberRef: null,
        communalPointRef: null,
        allocatedMonthlyQuantity: null,
        allocatedMonthlyValueZar: '120.00',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
        deliveryState: 'billed_or_vended',
        createdBy: 'indigent-intake-officer-1',
        authorisedBy: 'indigent-approver-1',
        notes: 'Monthly sanitation subsidy reflected on municipal billing statement.',
      },
      {
        registrationRef: `REG-${metro}-2026-7001`,
        packageCode: `PKG-${metro}-FORMAL-V1`,
        benefitTypeCode: 'FBR-REFUSE',
        allocationRef: `ALLOC-${metro}-7001-REFUSE`,
        associationMode: 'direct_municipal_account',
        municipalAccountRef: `ACC-${metro}-IND-7001`,
        meterNumberRef: null,
        communalPointRef: null,
        allocatedMonthlyQuantity: null,
        allocatedMonthlyValueZar: '95.00',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
        deliveryState: 'billed_or_vended',
        createdBy: 'indigent-intake-officer-1',
        authorisedBy: 'indigent-approver-1',
        notes: 'Monthly refuse removal subsidy reflected on municipal billing statement.',
      },
      {
        // Accountless informal household: communal standpipe association (no municipal account required!)
        registrationRef: `REG-${metro}-2026-7002`,
        packageCode: `PKG-${metro}-INFORMAL-V1`,
        benefitTypeCode: 'FBW-WATER',
        allocationRef: `ALLOC-${metro}-7002-WATER-COMM`,
        associationMode: 'shared_or_communal_meter',
        municipalAccountRef: null,
        meterNumberRef: null,
        communalPointRef: `STANDPIPE-${metro}-W14-03`,
        allocatedMonthlyQuantity: '6.0000',
        allocatedMonthlyValueZar: '185.00',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
        deliveryState: 'billed_or_vended',
        createdBy: 'indigent-intake-officer-1',
        authorisedBy: 'indigent-approver-1',
        notes: 'Accountless informal household linked to Ward 14 communal metered standpipe.',
      },
      {
        // Accountless informal household: alternative energy voucher allocation (no municipal account or meter!)
        registrationRef: `REG-${metro}-2026-7002`,
        packageCode: `PKG-${metro}-INFORMAL-V1`,
        benefitTypeCode: 'FBE-ELEC',
        allocationRef: `ALLOC-${metro}-7002-ENERGY-VCH`,
        associationMode: 'informal_settlement_voucher',
        municipalAccountRef: null,
        meterNumberRef: null,
        communalPointRef: null,
        allocatedMonthlyQuantity: '50.0000',
        allocatedMonthlyValueZar: '145.00',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
        deliveryState: 'allocated_pending_delivery',
        createdBy: 'indigent-intake-officer-1',
        authorisedBy: 'indigent-approver-1',
        notes: 'Accountless informal household enrolled for monthly alternative energy voucher.',
      },
    ],
    debtReliefApplications: [
      {
        registrationRef: `REG-${metro}-2026-7001`,
        debtReliefRef: `DR-${metro}-2026-7001`,
        municipalAccountRef: `ACC-${metro}-IND-7001`,
        arrearsBalanceAsOfZar: '4850.00',
        requestedWriteOffZar: '4850.00',
        writeOffConditionSummary:
          'Once-off municipal indigent arrears write-off subject to 12-month active indigent compliance and external ERP journal posting (C3 read-only).',
        submittedBy: 'indigent-intake-officer-1',
        decision: {
          outcome: 'approved_for_erp_instruction',
          approvedWriteOffZar: '4500.00',
          decisionNote:
            'Independent approver authorised R 4 500.00 write-off instruction for municipal ERP execution (R 350.00 excluded under current-month charges).',
          decidedBy: 'indigent-approver-1',
        },
      },
      {
        registrationRef: `REG-${metro}-2026-7001`,
        debtReliefRef: `DR-${metro}-2026-7001-PEND`,
        municipalAccountRef: `ACC-${metro}-IND-7001`,
        arrearsBalanceAsOfZar: '1200.00',
        requestedWriteOffZar: '950.00',
        writeOffConditionSummary:
          'Supplementary historical water-leak arrears relief pending independent authorised review.',
        submittedBy: 'indigent-intake-officer-1',
      },
    ],
  };
}
