import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  AccountAssociationMode,
  AppealDecisionOutcome,
  AppealStatus,
  ApplicationChannel,
  ApplicationDecisionOutcome,
  BeneficiaryStatus,
  IdentityDocumentType,
  IndigentApplicationStatus,
  IndigentRegistrationStatus,
  ReassessmentStatus,
  ReassessmentTriggerType,
  RenewalApplicationStatus,
} from '@m360/database';
import {
  ArrayMaxSize,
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
} from 'class-validator';
import { DECLINE_REASON_CODES, type DeclineReasonCode } from '@m360/indigent-engine';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(BeneficiaryStatus, {
  name: 'BeneficiaryStatus',
  description: 'Operational status of a registered indigent beneficiary.',
});

registerEnumType(IndigentRegistrationStatus, {
  name: 'IndigentRegistrationStatus',
  description:
    'Effective lifecycle status of an indigent registration (never triggers automatic service disconnection; AGENTS.md C4).',
});

registerEnumType(ApplicationDecisionOutcome, {
  name: 'ApplicationDecisionOutcome',
  description: 'Authorised human decision outcome for an indigent application (requires SoD).',
});

registerEnumType(RenewalApplicationStatus, {
  name: 'RenewalApplicationStatus',
  description: 'Lifecycle status of an indigent renewal application.',
});

registerEnumType(ReassessmentTriggerType, {
  name: 'ReassessmentTriggerType',
  description: 'Reason a household indigent reassessment was initiated.',
});

registerEnumType(ReassessmentStatus, {
  name: 'ReassessmentStatus',
  description: 'Verification lifecycle status of a household indigent reassessment.',
});

registerEnumType(AppealStatus, {
  name: 'AppealStatus',
  description: 'Lifecycle status of an indigent appeal (Scenario #15).',
});

registerEnumType(AppealDecisionOutcome, {
  name: 'AppealDecisionOutcome',
  description: 'Independent appeals officer determination outcome (requires dual DB SoD).',
});

// =============================================================================
// Output DTOs (Explicit GraphQL Types — never expose raw Prisma models)
// =============================================================================

@ObjectType('IndigentLifecycleSummary')
export class IndigentLifecycleSummaryType {
  @Field(() => Int) totalBeneficiaries!: number;
  @Field(() => Int) activeBeneficiaries!: number;
  @Field(() => Int) accountlessBeneficiaries!: number;
  @Field(() => Int) totalRegistrations!: number;
  @Field(() => Int) activeRegistrations!: number;
  @Field(() => Int) renewalDueRegistrations!: number;
  @Field(() => Int) expiredRegistrations!: number;
  @Field(() => Int) suspendedRegistrations!: number;
  @Field(() => Int) deregisteredRegistrations!: number;
  @Field(() => Int) reinstatedOnAppealRegistrations!: number;
  @Field(() => Int) totalRenewalApplications!: number;
  @Field(() => Int) pendingRenewalApplications!: number;
  @Field(() => Int) totalReassessments!: number;
  @Field(() => Int) openReassessments!: number;
  @Field(() => Int) totalAppeals!: number;
  @Field(() => Int) openAppeals!: number;
  @Field(() => Int) overturnedAppeals!: number;
  @Field(() => Int) remittedAppeals!: number;
  @Field(() => Boolean) hasSyntheticData!: boolean;
}

@ObjectType('IndigentBeneficiary')
export class IndigentBeneficiaryType {
  @Field(() => ID) id!: string;
  @Field(() => String) beneficiaryRef!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => ID, { nullable: true }) householdMemberId!: string | null;
  @Field(() => String) primaryNameDisplay!: string;
  @Field(() => Boolean) isMasked!: boolean;
  @Field(() => IdentityDocumentType) idType!: IdentityDocumentType;
  @Field(() => String) idDisplayMasked!: string;
  @Field(() => AccountAssociationMode) accountAssociationMode!: AccountAssociationMode;
  @Field(() => Boolean) hasMunicipalAccount!: boolean;
  @Field(() => String, { nullable: true }) municipalAccountRef!: string | null;
  @Field(() => String) wardCode!: string;
  @Field(() => BeneficiaryStatus) status!: BeneficiaryStatus;
  @Field(() => Int) registrationCount!: number;
  @Field(() => String) registeredBy!: string;
  @Field(() => Date) registeredAt!: Date;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

export const IndigentBeneficiaryConnection = connectionOf(IndigentBeneficiaryType, 'IndigentBeneficiary');

@ObjectType('IndigentRegistrationRecord')
export class IndigentRegistrationRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) registrationRef!: string;
  @Field(() => ID) beneficiaryId!: string;
  @Field(() => String) beneficiaryRef!: string;
  @Field(() => String) beneficiaryNameMasked!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) wardCode!: string;
  @Field(() => Boolean) hasMunicipalAccount!: boolean;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => String) policySnapshotSha256!: string;
  @Field(() => ID, { nullable: true }) eligibilityAssessmentId!: string | null;
  @Field(() => IndigentRegistrationStatus) status!: IndigentRegistrationStatus;
  @Field(() => IndigentRegistrationStatus) derivedExpiryStatus!: IndigentRegistrationStatus;
  @Field(() => Int) daysUntilExpiry!: number;
  @Field(() => Boolean) isRenewalDue!: boolean;
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String) effectiveTo!: string;
  @Field(() => String) renewalDueDate!: string;
  @Field(() => String) submittedBy!: string;
  @Field(() => String) approvedBy!: string;
  @Field(() => Date) approvedAt!: Date;
  @Field(() => String, { nullable: true }) approvalNote!: string | null;
  @Field(() => String) decisionSnapshotSha256!: string;
  @Field(() => String, { nullable: true }) suspensionReason!: string | null;
  @Field(() => String, { nullable: true }) suspendedBy!: string | null;
  @Field(() => Date, { nullable: true }) suspendedAt!: Date | null;
  @Field(() => String, { nullable: true }) deregistrationReason!: string | null;
  @Field(() => String, { nullable: true }) deregisteredBy!: string | null;
  @Field(() => Date, { nullable: true }) deregisteredAt!: Date | null;
  @Field(() => Boolean) essentialServicesProtected!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

export const IndigentRegistrationConnection = connectionOf(
  IndigentRegistrationRecordType,
  'IndigentRegistrationRecord',
);

@ObjectType('IndigentApplicationDecisionResult')
export class IndigentApplicationDecisionResultType {
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => IndigentApplicationStatus) applicationStatus!: IndigentApplicationStatus;
  @Field(() => String, { nullable: true }) decisionBy!: string | null;
  @Field(() => Date, { nullable: true }) decisionAt!: Date | null;
  @Field(() => String, { nullable: true }) declineReasonCode!: string | null;
  @Field(() => String, { nullable: true }) decisionNote!: string | null;
  @Field(() => String, { nullable: true }) decisionSnapshotSha256!: string | null;
  @Field(() => ID, { nullable: true }) beneficiaryId!: string | null;
  @Field(() => String, { nullable: true }) beneficiaryRef!: string | null;
  @Field(() => IndigentRegistrationRecordType, { nullable: true })
  registration!: IndigentRegistrationRecordType | null;
}

@ObjectType('IndigentRenewalApplication')
export class IndigentRenewalApplicationType {
  @Field(() => ID) id!: string;
  @Field(() => String) renewalRef!: string;
  @Field(() => ID) registrationId!: string;
  @Field(() => String) registrationRef!: string;
  @Field(() => ID) beneficiaryId!: string;
  @Field(() => String) beneficiaryRef!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => ApplicationChannel) channel!: ApplicationChannel;
  @Field(() => String, { nullable: true }) declaredGrossMonthlyIncomeZar!: string | null;
  @Field(() => Boolean) hasHouseholdChanges!: boolean;
  @Field(() => String, { nullable: true }) changeSummary!: string | null;
  @Field(() => [String]) supportingDocumentIds!: string[];
  @Field(() => Boolean) alternativeEvidenceUsed!: boolean;
  @Field(() => RenewalApplicationStatus) status!: RenewalApplicationStatus;
  @Field(() => String) submittedBy!: string;
  @Field(() => Date) submittedAt!: Date;
  @Field(() => String, { nullable: true }) decidedBy!: string | null;
  @Field(() => Date, { nullable: true }) decidedAt!: Date | null;
  @Field(() => String, { nullable: true }) decisionReason!: string | null;
  @Field(() => String, { nullable: true }) newEffectiveFrom!: string | null;
  @Field(() => String, { nullable: true }) newEffectiveTo!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentReassessment')
export class IndigentReassessmentType {
  @Field(() => ID) id!: string;
  @Field(() => String) reassessmentRef!: string;
  @Field(() => ID) registrationId!: string;
  @Field(() => String) registrationRef!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => ReassessmentTriggerType) triggerType!: ReassessmentTriggerType;
  @Field(() => String) triggerReason!: string;
  @Field(() => String, { nullable: true }) reassessedMonthlyIncomeZar!: string | null;
  @Field(() => String) policyIncomeThresholdZar!: string;
  @Field(() => Boolean) hasMissingIncomeData!: boolean;
  @Field(() => String) recommendedAction!: string;
  @Field(() => Boolean) requiresAuthorisedReview!: boolean;
  @Field(() => ReassessmentStatus) status!: ReassessmentStatus;
  @Field(() => String) initiatedBy!: string;
  @Field(() => Date) initiatedAt!: Date;
  @Field(() => String, { nullable: true }) verifiedBy!: string | null;
  @Field(() => Date, { nullable: true }) verifiedAt!: Date | null;
  @Field(() => String, { nullable: true }) verificationNote!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentAppealDecisionRecord')
export class IndigentAppealDecisionRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) decisionRef!: string;
  @Field(() => ID) appealId!: string;
  @Field(() => Int) decisionRound!: number;
  @Field(() => AppealDecisionOutcome) outcome!: AppealDecisionOutcome;
  @Field(() => String) decisionRationale!: string;
  @Field(() => String) policyVersionSnapshotSha256!: string;
  @Field(() => String) decisionSnapshotSha256!: string;
  @Field(() => String) originalDecisionBy!: string;
  @Field(() => String) lodgedBy!: string;
  @Field(() => String) decidedBy!: string;
  @Field(() => Date) decidedAt!: Date;
  @Field(() => ID, { nullable: true }) resultingRegistrationId!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('IndigentAppealRecord')
export class IndigentAppealRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) appealRef!: string;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID, { nullable: true }) registrationId!: string | null;
  @Field(() => String, { nullable: true }) registrationRef!: string | null;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => String) appealGrounds!: string;
  @Field(() => [String]) supportingDocumentIds!: string[];
  @Field(() => String, { nullable: true }) declineDecisionRef!: string | null;
  @Field(() => String) originalDecisionBy!: string;
  @Field(() => String) appealWindowDeadline!: string;
  @Field(() => Boolean) isWithinWindow!: boolean;
  @Field(() => String, { nullable: true }) lateSubmissionJustification!: string | null;
  @Field(() => AppealStatus) status!: AppealStatus;
  @Field(() => String) lodgedBy!: string;
  @Field(() => Date) lodgedAt!: Date;
  @Field(() => [IndigentAppealDecisionRecordType]) decisions!: IndigentAppealDecisionRecordType[];
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentSprint9SyntheticImportResult')
export class IndigentSprint9SyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) decisionsApplied!: number;
  @Field(() => Int) beneficiariesImported!: number;
  @Field(() => Int) registrationsImported!: number;
  @Field(() => Int) renewalsImported!: number;
  @Field(() => Int) reassessmentsImported!: number;
  @Field(() => Int) appealsImported!: number;
  @Field(() => Int) appealDecisionsImported!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class IndigentBeneficiariesArgs extends PageArgs {
  @IsOptional()
  @IsEnum(BeneficiaryStatus)
  @Field(() => BeneficiaryStatus, { nullable: true })
  status?: BeneficiaryStatus | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Field(() => String, { nullable: true })
  wardCode?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { nullable: true })
  hasMunicipalAccount?: boolean | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  search?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  includeUnmasked = false;
}

@ArgsType()
export class IndigentRegistrationsArgs extends PageArgs {
  @IsOptional()
  @IsEnum(IndigentRegistrationStatus)
  @Field(() => IndigentRegistrationStatus, { nullable: true })
  status?: IndigentRegistrationStatus | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  householdId?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  beneficiaryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  search?: string | null;
}

@ArgsType()
export class IndigentRenewalsArgs {
  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  registrationId?: string | null;

  @IsOptional()
  @IsEnum(RenewalApplicationStatus)
  @Field(() => RenewalApplicationStatus, { nullable: true })
  status?: RenewalApplicationStatus | null;
}

@ArgsType()
export class IndigentReassessmentsArgs {
  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  registrationId?: string | null;

  @IsOptional()
  @IsEnum(ReassessmentStatus)
  @Field(() => ReassessmentStatus, { nullable: true })
  status?: ReassessmentStatus | null;

  @IsOptional()
  @IsEnum(ReassessmentTriggerType)
  @Field(() => ReassessmentTriggerType, { nullable: true })
  triggerType?: ReassessmentTriggerType | null;
}

@ArgsType()
export class IndigentAppealsArgs {
  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  applicationId?: string | null;

  @IsOptional()
  @IsEnum(AppealStatus)
  @Field(() => AppealStatus, { nullable: true })
  status?: AppealStatus | null;
}

@InputType('DecideIndigentApplicationInput')
export class DecideIndigentApplicationInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsEnum(ApplicationDecisionOutcome)
  @Field(() => ApplicationDecisionOutcome)
  outcome!: ApplicationDecisionOutcome;

  @IsOptional()
  @IsIn(DECLINE_REASON_CODES as readonly string[])
  @Field(() => String, { nullable: true })
  declineReasonCode?: DeclineReasonCode | null;

  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  @Field(() => String)
  decisionNote!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  effectiveFrom?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  eligibilityAssessmentId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Field(() => Int, { nullable: true })
  expectedVersion?: number | null;
}

@InputType('UpdateIndigentRegistrationStatusInput')
export class UpdateIndigentRegistrationStatusInput {
  @IsUUID()
  @Field(() => ID)
  registrationId!: string;

  @IsIn(['active', 'suspended', 'deregistered', 'reinstated_on_appeal'])
  @Field(() => IndigentRegistrationStatus)
  targetStatus!: IndigentRegistrationStatus;

  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  @Field(() => String)
  reason!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Field(() => Int, { nullable: true })
  expectedVersion?: number | null;
}

@InputType('SubmitIndigentRenewalInput')
export class SubmitIndigentRenewalInput {
  @IsUUID()
  @Field(() => ID)
  registrationId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  renewalRef!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  policyVersionId?: string | null;

  @IsEnum(ApplicationChannel)
  @Field(() => ApplicationChannel)
  channel!: ApplicationChannel;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String, { nullable: true })
  declaredGrossMonthlyIncomeZar?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  hasHouseholdChanges = false;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  changeSummary?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  @Field(() => [ID], { defaultValue: [] })
  supportingDocumentIds: string[] = [];

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  alternativeEvidenceUsed = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('DecideIndigentRenewalInput')
export class DecideIndigentRenewalInput {
  @IsUUID()
  @Field(() => ID)
  renewalApplicationId!: string;

  @IsIn(['approved', 'declined'])
  @Field(() => RenewalApplicationStatus)
  outcome!: RenewalApplicationStatus;

  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  @Field(() => String)
  decisionReason!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  effectiveFrom?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Field(() => Int, { nullable: true })
  expectedVersion?: number | null;
}

@InputType('CreateIndigentReassessmentInput')
export class CreateIndigentReassessmentInput {
  @IsUUID()
  @Field(() => ID)
  registrationId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  reassessmentRef!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  policyVersionId?: string | null;

  @IsEnum(ReassessmentTriggerType)
  @Field(() => ReassessmentTriggerType)
  triggerType!: ReassessmentTriggerType;

  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  @Field(() => String)
  triggerReason!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String, { nullable: true })
  reassessedMonthlyIncomeZar?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('VerifyIndigentReassessmentInput')
export class VerifyIndigentReassessmentInput {
  @IsUUID()
  @Field(() => ID)
  reassessmentId!: string;

  @IsIn(['completed_retained', 'completed_revised', 'completed_deregistration_recommended'])
  @Field(() => ReassessmentStatus)
  outcomeStatus!: ReassessmentStatus;

  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  @Field(() => String)
  verificationNote!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Field(() => Int, { nullable: true })
  expectedVersion?: number | null;
}

@InputType('LodgeIndigentAppealInput')
export class LodgeIndigentAppealInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  registrationId?: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  appealRef!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(2500)
  @Field(() => String)
  appealGrounds!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  @Field(() => [ID], { defaultValue: [] })
  supportingDocumentIds: string[] = [];

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  lateSubmissionJustification?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('DecideIndigentAppealInput')
export class DecideIndigentAppealInput {
  @IsUUID()
  @Field(() => ID)
  appealId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  decisionRef!: string;

  @IsEnum(AppealDecisionOutcome)
  @Field(() => AppealDecisionOutcome)
  outcome!: AppealDecisionOutcome;

  @IsString()
  @MinLength(10)
  @MaxLength(2500)
  @Field(() => String)
  decisionRationale!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  effectiveFrom?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Field(() => Int, { nullable: true })
  expectedVersion?: number | null;
}

@InputType('ImportSyntheticIndigentSprint9Input')
export class ImportSyntheticIndigentSprint9Input {
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  @Field(() => String)
  metroCode!: string;
}
