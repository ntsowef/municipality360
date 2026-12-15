import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  BenefitAllocationStatus,
  BenefitAssociationMode,
  BenefitCategory,
  BenefitDeliveryState,
  BenefitUnitType,
  DebtReliefStatus,
} from '@m360/database';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(BenefitCategory, {
  name: 'BenefitCategory',
  description: 'South African municipal Free Basic Services benefit category (AGENTS.md C1/C9).',
});

registerEnumType(BenefitUnitType, {
  name: 'BenefitUnitType',
  description: 'Unit basis for a Free Basic Service monthly entitlement schedule.',
});

registerEnumType(BenefitAssociationMode, {
  name: 'BenefitAssociationMode',
  description:
    'How a beneficiary benefit allocation is delivered (supports account-linked, prepaid, communal standpipes & informal vouchers).',
});

registerEnumType(BenefitAllocationStatus, {
  name: 'BenefitAllocationStatus',
  description:
    'Authorisation & lifecycle status of a benefit allocation (never triggers automatic service disconnection; AGENTS.md C4).',
});

registerEnumType(BenefitDeliveryState, {
  name: 'BenefitDeliveryState',
  description:
    'Operational delivery stage distinguishing approved vs allocated vs billed/vended Free Basic Services (Phase 4 §11).',
});

registerEnumType(DebtReliefStatus, {
  name: 'DebtReliefStatus',
  description:
    'Workflow status for indigent arrears write-off applications (strictly read-only ERP instruction; AGENTS.md C3 & C5).',
});

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_ZAR_REGEX = /^\d{1,14}(\.\d{1,2})?$/;
const DECIMAL_QTY_REGEX = /^\d{1,10}(\.\d{1,4})?$/;
const DECIMAL_PCT_REGEX = /^\d{1,3}(\.\d{1,2})?$/;

// =============================================================================
// Output DTOs (Explicit GraphQL Types — never expose raw Prisma models)
// =============================================================================

@ObjectType('IndigentBenefitsSummary')
export class IndigentBenefitsSummaryType {
  @Field(() => Int) totalBenefitTypes!: number;
  @Field(() => Int) activeBenefitTypes!: number;
  @Field(() => Int) accountlessBenefitTypes!: number;
  @Field(() => Int) totalBenefitPackages!: number;
  @Field(() => Int) activeBenefitPackages!: number;
  @Field(() => Int) accountlessBenefitPackages!: number;
  @Field(() => Int) totalBenefitAllocations!: number;
  @Field(() => Int) activeBenefitAllocations!: number;
  @Field(() => Int) pendingAuthorisationAllocations!: number;
  @Field(() => Int) accountlessOrCommunalAllocations!: number;
  @Field(() => Int) approvedNotYetAllocatedCount!: number;
  @Field(() => Int) allocatedPendingDeliveryCount!: number;
  @Field(() => Int) billedOrVendedCount!: number;
  @Field(() => Int) deliveryDiscrepancyCount!: number;
  @Field(() => String) totalAllocatedMonthlyValueZar!: string;
  @Field(() => Int) totalDebtReliefApplications!: number;
  @Field(() => Int) pendingDebtReliefCount!: number;
  @Field(() => Int) approvedForErpCount!: number;
  @Field(() => Int) verifiedAppliedDebtReliefCount!: number;
  @Field(() => String) totalRequestedWriteOffZar!: string;
  @Field(() => String) totalApprovedWriteOffZar!: string;
  @Field(() => String) totalVerifiedAppliedZar!: string;
  @Field(() => Boolean) hasSyntheticData!: boolean;
}

@ObjectType('IndigentBenefitTypeRecord')
export class IndigentBenefitTypeRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => BenefitCategory) category!: BenefitCategory;
  @Field(() => BenefitUnitType) unitType!: BenefitUnitType;
  @Field(() => String, { nullable: true }) monthlyQuantityAllowance!: string | null;
  @Field(() => String, { nullable: true }) monthlySubsidyCapZar!: string | null;
  @Field(() => String, { nullable: true }) ratesRebatePercentage!: string | null;
  @Field(() => Boolean) supportsAccountlessHouseholds!: boolean;
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field(() => Boolean) isDemonstrationSchedule!: boolean;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentBenefitPackageEntitlement')
export class IndigentBenefitPackageEntitlementType {
  @Field(() => String) benefitTypeCode!: string;
  @Field(() => String, { nullable: true }) monthlyQuantityOverride!: string | null;
  @Field(() => String, { nullable: true }) monthlyValueCapZarOverride!: string | null;
  @Field(() => String, { nullable: true }) ratesRebatePctOverride!: string | null;
  @Field(() => BenefitAssociationMode) defaultAssociationMode!: BenefitAssociationMode;
}

@ObjectType('IndigentBenefitPackageRecord')
export class IndigentBenefitPackageRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => String) packageCode!: string;
  @Field(() => String) name!: string;
  @Field(() => String) eligibilityTier!: string;
  @Field(() => Boolean) supportsAccountlessHouseholds!: boolean;
  @Field(() => [IndigentBenefitPackageEntitlementType])
  entitlements!: IndigentBenefitPackageEntitlementType[];
  @Field(() => String) packageSnapshotSha256!: string;
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field(() => Boolean) isDemonstrationPackage!: boolean;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentBenefitAllocationRecord')
export class IndigentBenefitAllocationRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) allocationRef!: string;
  @Field(() => ID) registrationId!: string;
  @Field(() => String) registrationRef!: string;
  @Field(() => ID) beneficiaryId!: string;
  @Field(() => String) beneficiaryRef!: string;
  @Field(() => String) beneficiaryNameMasked!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) wardCode!: string;
  @Field(() => ID) benefitPackageId!: string;
  @Field(() => String) packageCode!: string;
  @Field(() => ID) benefitTypeId!: string;
  @Field(() => String) benefitTypeCode!: string;
  @Field(() => String) benefitTypeName!: string;
  @Field(() => BenefitCategory) benefitCategory!: BenefitCategory;
  @Field(() => BenefitUnitType) unitType!: BenefitUnitType;
  @Field(() => BenefitAssociationMode) associationMode!: BenefitAssociationMode;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) municipalAccountRef!: string | null;
  @Field(() => ID, { nullable: true }) meterId!: string | null;
  @Field(() => String, { nullable: true }) meterNumberRef!: string | null;
  @Field(() => String, { nullable: true }) communalPointRef!: string | null;
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String) effectiveTo!: string;
  @Field(() => String, { nullable: true }) allocatedMonthlyQuantity!: string | null;
  @Field(() => String, { nullable: true }) allocatedMonthlyValueZar!: string | null;
  @Field(() => BenefitAllocationStatus) allocationStatus!: BenefitAllocationStatus;
  @Field(() => BenefitDeliveryState) deliveryState!: BenefitDeliveryState;
  @Field(() => Boolean) essentialServicesProtected!: boolean;
  @Field(() => String, { nullable: true }) notes!: string | null;
  @Field(() => String, { nullable: true }) statusReason!: string | null;
  @Field(() => String) createdBy!: string;
  @Field(() => String, { nullable: true }) authorisedBy!: string | null;
  @Field(() => Date, { nullable: true }) authorisedAt!: Date | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

export const IndigentBenefitAllocationConnection = connectionOf(
  IndigentBenefitAllocationRecordType,
  'IndigentBenefitAllocation',
);

@ObjectType('IndigentDebtReliefRecord')
export class IndigentDebtReliefRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) debtReliefRef!: string;
  @Field(() => ID) registrationId!: string;
  @Field(() => String) registrationRef!: string;
  @Field(() => ID) beneficiaryId!: string;
  @Field(() => String) beneficiaryRef!: string;
  @Field(() => String) beneficiaryNameMasked!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) wardCode!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) municipalAccountRef!: string | null;
  @Field(() => String) arrearsBalanceAsOfZar!: string;
  @Field(() => String) requestedWriteOffZar!: string;
  @Field(() => String, { nullable: true }) approvedWriteOffZar!: string | null;
  @Field(() => String, { nullable: true }) verifiedAppliedZar!: string | null;
  @Field(() => String) writeOffConditionSummary!: string;
  @Field(() => Boolean) requiresExternalErpExecution!: boolean;
  @Field(() => String, { nullable: true }) erpJournalRef!: string | null;
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field(() => [String]) supportingDocumentIds!: string[];
  @Field(() => DebtReliefStatus) status!: DebtReliefStatus;
  @Field(() => String) submittedBy!: string;
  @Field(() => Date) submittedAt!: Date;
  @Field(() => String, { nullable: true }) decidedBy!: string | null;
  @Field(() => Date, { nullable: true }) decidedAt!: Date | null;
  @Field(() => String, { nullable: true }) decisionNote!: string | null;
  @Field(() => String, { nullable: true }) decisionSnapshotSha256!: string | null;
  @Field(() => String, { nullable: true }) verifiedBy!: string | null;
  @Field(() => Date, { nullable: true }) verifiedAt!: Date | null;
  @Field(() => String, { nullable: true }) verificationNote!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

export const IndigentDebtReliefConnection = connectionOf(
  IndigentDebtReliefRecordType,
  'IndigentDebtRelief',
);

@ObjectType('IndigentSprint10SyntheticImportResult')
export class IndigentSprint10SyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) benefitTypesImported!: number;
  @Field(() => Int) benefitTypesSkipped!: number;
  @Field(() => Int) benefitPackagesImported!: number;
  @Field(() => Int) benefitPackagesSkipped!: number;
  @Field(() => Int) allocationsImported!: number;
  @Field(() => Int) allocationsSkipped!: number;
  @Field(() => Int) debtReliefImported!: number;
  @Field(() => Int) debtReliefSkipped!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Query Args
// =============================================================================

@ArgsType()
export class IndigentBenefitTypesArgs {
  @Field(() => BenefitCategory, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitCategory)
  category?: BenefitCategory | null;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean | null;
}

@ArgsType()
export class IndigentBenefitPackagesArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  policyVersionId?: string | null;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean | null;
}

@ArgsType()
export class IndigentBenefitAllocationsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  registrationId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  beneficiaryId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  benefitTypeId?: string | null;

  @Field(() => BenefitAllocationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitAllocationStatus)
  allocationStatus?: BenefitAllocationStatus | null;

  @Field(() => BenefitDeliveryState, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitDeliveryState)
  deliveryState?: BenefitDeliveryState | null;

  @Field(() => BenefitAssociationMode, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitAssociationMode)
  associationMode?: BenefitAssociationMode | null;
}

@ArgsType()
export class IndigentDebtReliefApplicationsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  registrationId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  beneficiaryId?: string | null;

  @Field(() => DebtReliefStatus, { nullable: true })
  @IsOptional()
  @IsEnum(DebtReliefStatus)
  status?: DebtReliefStatus | null;
}

// =============================================================================
// Mutation Inputs
// =============================================================================

@InputType('UpsertIndigentBenefitTypeInput')
export class UpsertIndigentBenefitTypeInput {
  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  code!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @Field(() => BenefitCategory)
  @IsEnum(BenefitCategory)
  category!: BenefitCategory;

  @Field(() => BenefitUnitType)
  @IsEnum(BenefitUnitType)
  unitType!: BenefitUnitType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_QTY_REGEX)
  monthlyQuantityAllowance?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_ZAR_REGEX)
  monthlySubsidyCapZar?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_PCT_REGEX)
  ratesRebatePercentage?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  supportsAccountlessHouseholds?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  councilResolutionRef?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationSchedule?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  description?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType('IndigentBenefitPackageEntitlementInput')
export class IndigentBenefitPackageEntitlementInput {
  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  benefitTypeCode!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_QTY_REGEX)
  monthlyQuantityOverride?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_ZAR_REGEX)
  monthlyValueCapZarOverride?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_PCT_REGEX)
  ratesRebatePctOverride?: string | null;

  @Field(() => BenefitAssociationMode)
  @IsEnum(BenefitAssociationMode)
  defaultAssociationMode!: BenefitAssociationMode;
}

@InputType('UpsertIndigentBenefitPackageInput')
export class UpsertIndigentBenefitPackageInput {
  @Field(() => ID)
  @IsUUID()
  policyVersionId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  packageCode!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  eligibilityTier!: string;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  supportsAccountlessHouseholds?: boolean;

  @Field(() => [IndigentBenefitPackageEntitlementInput])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => IndigentBenefitPackageEntitlementInput)
  entitlements!: IndigentBenefitPackageEntitlementInput[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  councilResolutionRef?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isDemonstrationPackage?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  description?: string | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType('CreateIndigentBenefitAllocationInput')
export class CreateIndigentBenefitAllocationInput {
  @Field(() => ID)
  @IsUUID()
  registrationId!: string;

  @Field(() => ID)
  @IsUUID()
  benefitPackageId!: string;

  @Field(() => ID)
  @IsUUID()
  benefitTypeId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  allocationRef!: string;

  @Field(() => BenefitAssociationMode)
  @IsEnum(BenefitAssociationMode)
  associationMode!: BenefitAssociationMode;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  customerAccountId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  municipalAccountRef?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  meterId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  meterNumberRef?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  communalPointRef?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_QTY_REGEX)
  allocatedMonthlyQuantity?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_ZAR_REGEX)
  allocatedMonthlyValueZar?: string | null;

  @Field(() => String)
  @Matches(ISO_DATE_REGEX)
  effectiveFrom!: string;

  @Field(() => String)
  @Matches(ISO_DATE_REGEX)
  effectiveTo!: string;

  @Field(() => BenefitDeliveryState, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitDeliveryState)
  deliveryState?: BenefitDeliveryState | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  notes?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType('AuthoriseIndigentBenefitAllocationInput')
export class AuthoriseIndigentBenefitAllocationInput {
  @Field(() => ID)
  @IsUUID()
  allocationId!: string;

  @Field(() => BenefitDeliveryState, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitDeliveryState)
  deliveryState?: BenefitDeliveryState | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  notes?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

@InputType('UpdateIndigentBenefitAllocationStatusInput')
export class UpdateIndigentBenefitAllocationStatusInput {
  @Field(() => ID)
  @IsUUID()
  allocationId!: string;

  @Field(() => BenefitAllocationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitAllocationStatus)
  targetStatus?: BenefitAllocationStatus | null;

  @Field(() => BenefitDeliveryState, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitDeliveryState)
  deliveryState?: BenefitDeliveryState | null;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  reason!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

@InputType('LinkBenefitAllocationAccountMeterInput')
export class LinkBenefitAllocationAccountMeterInput {
  @Field(() => ID)
  @IsUUID()
  allocationId!: string;

  @Field(() => BenefitAssociationMode, { nullable: true })
  @IsOptional()
  @IsEnum(BenefitAssociationMode)
  associationMode?: BenefitAssociationMode | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  customerAccountId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  municipalAccountRef?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  meterId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  meterNumberRef?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  communalPointRef?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

@InputType('CreateIndigentDebtReliefApplicationInput')
export class CreateIndigentDebtReliefApplicationInput {
  @Field(() => ID)
  @IsUUID()
  registrationId!: string;

  @Field(() => String)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  debtReliefRef!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  customerAccountId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  municipalAccountRef?: string | null;

  @Field(() => String)
  @Matches(DECIMAL_ZAR_REGEX)
  arrearsBalanceAsOfZar!: string;

  @Field(() => String)
  @Matches(DECIMAL_ZAR_REGEX)
  requestedWriteOffZar!: string;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  writeOffConditionSummary!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  councilResolutionRef?: string | null;

  @Field(() => [ID], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID(undefined, { each: true })
  supportingDocumentIds?: string[] | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType('DecideIndigentDebtReliefApplicationInput')
export class DecideIndigentDebtReliefApplicationInput {
  @Field(() => ID)
  @IsUUID()
  debtReliefApplicationId!: string;

  @Field(() => String, {
    description: 'Authorised decision outcome: approved_for_erp_instruction or declined.',
  })
  @IsIn(['approved_for_erp_instruction', 'declined'])
  outcome!: 'approved_for_erp_instruction' | 'declined';

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(DECIMAL_ZAR_REGEX)
  approvedWriteOffZar?: string | null;

  @Field(() => String)
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  decisionNote!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

@InputType('ConfirmIndigentDebtReliefAppliedInput')
export class ConfirmIndigentDebtReliefAppliedInput {
  @Field(() => ID)
  @IsUUID()
  debtReliefApplicationId!: string;

  @Field(() => String)
  @Matches(DECIMAL_ZAR_REGEX)
  verifiedAppliedZar!: string;

  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  erpJournalRef!: string;

  @Field(() => String)
  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  verificationNote!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number | null;
}

@InputType('ImportSyntheticIndigentSprint10Input')
export class ImportSyntheticIndigentSprint10Input {
  @Field(() => String)
  @IsString()
  @MinLength(3)
  @MaxLength(10)
  metroCode!: string;
}
