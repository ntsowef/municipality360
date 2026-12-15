import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  DocumentVerificationStatus,
  EligibilityOutcome,
  FieldVerificationStatus,
  IncomeSourceType,
  SocioeconomicVulnerabilityBand,
  VerificationOutcome,
  VerificationProviderType,
  VerificationRequestStatus,
} from '@m360/database';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

registerEnumType(IncomeSourceType, {
  name: 'IncomeSourceType',
  description: 'Category of declared monthly household or member income (including undeclared / NULL != 0).',
});

registerEnumType(DocumentVerificationStatus, {
  name: 'DocumentVerificationStatus',
  description: 'Verification state of supporting or alternative evidence linked to an income declaration.',
});

registerEnumType(VerificationProviderType, {
  name: 'VerificationProviderType',
  description: 'Strictly simulated external or internal verification provider adapter type (AGENTS.md C12).',
});

registerEnumType(VerificationRequestStatus, {
  name: 'VerificationRequestStatus',
  description: 'Execution status of a verification request (including provider unavailability).',
});

registerEnumType(VerificationOutcome, {
  name: 'VerificationOutcome',
  description:
    'Outcome returned by an internal or simulated external verification adapter (never auto-rejects).',
});

registerEnumType(FieldVerificationStatus, {
  name: 'FieldVerificationStatus',
  description: 'Lifecycle status of an on-site or ward-office household field verification visit.',
});

registerEnumType(EligibilityOutcome, {
  name: 'EligibilityOutcome',
  description:
    'Indicator-only eligibility recommendation always requiring authorised human review (AGENTS.md C4).',
});

registerEnumType(SocioeconomicVulnerabilityBand, {
  name: 'SocioeconomicVulnerabilityBand',
  description: 'Transparent non-composite household socioeconomic vulnerability band.',
});

// =============================================================================
// Output DTOs (Explicit GraphQL Types — never expose raw Prisma models)
// =============================================================================

@ObjectType('IndigentAssessmentSummary')
export class IndigentAssessmentSummaryType {
  @Field(() => Int) totalIncomeDeclarations!: number;
  @Field(() => Int) undeclaredIncomeDeclarations!: number;
  @Field(() => Int) verifiedIncomeDeclarations!: number;
  @Field(() => Int) alternativeEvidenceDeclarations!: number;
  @Field(() => Int) totalSocioeconomicAssessments!: number;
  @Field(() => Int) totalEligibilityAssessments!: number;
  @Field(() => Int) meetsCriteriaCount!: number;
  @Field(() => Int) exceedsThresholdReviewCount!: number;
  @Field(() => Int) manualReviewRequiredCount!: number;
  @Field(() => Int) insufficientInformationCount!: number;
  @Field(() => Int) reviewedEligibilityAssessments!: number;
  @Field(() => Int) totalVerificationRequests!: number;
  @Field(() => Int) unavailableVerificationCount!: number;
  @Field(() => Int) totalFieldVerifications!: number;
  @Field(() => Int) completedConfirmedFieldVisits!: number;
  @Field(() => Int) scheduledFieldVisits!: number;
  @Field(() => Boolean) hasSyntheticData!: boolean;
}

@ObjectType('IndigentIncomeDeclaration')
export class IndigentIncomeDeclarationType {
  @Field(() => ID) id!: string;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID, { nullable: true }) householdMemberId!: string | null;
  @Field(() => String, { nullable: true }) memberRef!: string | null;
  @Field(() => String, { nullable: true }) memberNameMasked!: string | null;
  @Field(() => String) declarationRef!: string;
  @Field(() => IncomeSourceType) sourceType!: IncomeSourceType;
  @Field(() => String, { nullable: true }) declaredMonthlyAmountZar!: string | null;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => String, { nullable: true }) documentFilename!: string | null;
  @Field(() => DocumentVerificationStatus) documentVerificationStatus!: DocumentVerificationStatus;
  @Field(() => String, { nullable: true }) verifiedBy!: string | null;
  @Field(() => Date, { nullable: true }) verifiedAt!: Date | null;
  @Field(() => String, { nullable: true }) notes!: string | null;
  @Field(() => String) recordedBy!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
}

@ObjectType('IndigentSocioeconomicAssessment')
export class IndigentSocioeconomicAssessmentType {
  @Field(() => ID) id!: string;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) assessmentRef!: string;
  @Field(() => Int) declaredHouseholdSize!: number;
  @Field(() => Int) recordedMemberCount!: number;
  @Field(() => String, { nullable: true }) totalDeclaredMonthlyIncomeZar!: string | null;
  @Field(() => Int) undeclaredMemberCount!: number;
  @Field(() => Int) minorCount!: number;
  @Field(() => Int) pensionerCount!: number;
  @Field(() => Int) disabledCount!: number;
  @Field(() => Int) grantRecipientCount!: number;
  @Field(() => Int) workingAgeAdultCount!: number;
  @Field(() => String, { nullable: true }) dependencyRatio!: string | null;
  @Field(() => SocioeconomicVulnerabilityBand) vulnerabilityBand!: SocioeconomicVulnerabilityBand;
  @Field(() => [String]) vulnerabilityFactors!: string[];
  @Field(() => GraphQLJSON) dwellingAssessmentJson!: Record<string, unknown>;
  @Field(() => String) assessedBy!: string;
  @Field(() => Date) assessedAt!: Date;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentEligibilityCriterionResult')
export class IndigentEligibilityCriterionResultType {
  @Field(() => String) criteriaCode!: string;
  @Field(() => String) category!: string;
  @Field(() => String) name!: string;
  @Field(() => Boolean) isMandatory!: boolean;
  @Field(() => String) status!: string;
  @Field(() => String) detail!: string;
}

@ObjectType('IndigentEligibilityAssessment')
export class IndigentEligibilityAssessmentType {
  @Field(() => ID) id!: string;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => String) assessmentRef!: string;
  @Field(() => String) policySnapshotSha256!: string;
  @Field(() => String) assessmentSnapshotSha256!: string;
  @Field(() => String, { nullable: true }) totalAssessedMonthlyIncomeZar!: string | null;
  @Field(() => String) policyIncomeThresholdZar!: string;
  @Field(() => String, { nullable: true }) propertyMarketValuationZar!: string | null;
  @Field(() => String, { nullable: true }) policyPropertyValueThresholdZar!: string | null;
  @Field(() => Boolean) hasMissingIncomeData!: boolean;
  @Field(() => Boolean) hasUnavailableExternalVerification!: boolean;
  @Field(() => [IndigentEligibilityCriterionResultType])
  criteriaResults!: IndigentEligibilityCriterionResultType[];
  @Field(() => EligibilityOutcome) recommendedOutcome!: EligibilityOutcome;
  @Field(() => String) summaryReason!: string;
  @Field(() => Boolean) requiresAuthorisedReview!: boolean;
  @Field(() => Boolean) indicatorOnly!: boolean;
  @Field(() => String) assessedBy!: string;
  @Field(() => Date) assessedAt!: Date;
  @Field(() => String, { nullable: true }) reviewedBy!: string | null;
  @Field(() => Date, { nullable: true }) reviewedAt!: Date | null;
  @Field(() => String, { nullable: true }) reviewNote!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentVerificationResult')
export class IndigentVerificationResultType {
  @Field(() => ID) id!: string;
  @Field(() => ID) verificationRequestId!: string;
  @Field(() => VerificationOutcome) outcome!: VerificationOutcome;
  @Field(() => Boolean) providerAvailable!: boolean;
  @Field(() => Boolean) autoRejectionProhibited!: boolean;
  @Field(() => String) summaryMessage!: string;
  @Field(() => GraphQLJSON) evidencePayloadJson!: Record<string, unknown>;
  @Field(() => Date) receivedAt!: Date;
  @Field(() => String, { nullable: true }) reviewedBy!: string | null;
  @Field(() => Date, { nullable: true }) reviewedAt!: Date | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('IndigentVerificationRequest')
export class IndigentVerificationRequestType {
  @Field(() => ID) id!: string;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID, { nullable: true }) subjectMemberId!: string | null;
  @Field(() => String) requestRef!: string;
  @Field(() => VerificationProviderType) providerType!: VerificationProviderType;
  @Field(() => String) subjectRefMasked!: string;
  @Field(() => String) authorisationBasis!: string;
  @Field(() => Boolean) isSimulatedAdapter!: boolean;
  @Field(() => VerificationRequestStatus) status!: VerificationRequestStatus;
  @Field(() => String) requestedBy!: string;
  @Field(() => Date) requestedAt!: Date;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
  @Field(() => String) correlationId!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [IndigentVerificationResultType]) results!: IndigentVerificationResultType[];
}

@ObjectType('IndigentFieldVerification')
export class IndigentFieldVerificationType {
  @Field(() => ID) id!: string;
  @Field(() => ID) applicationId!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) visitRef!: string;
  @Field(() => String) assignedOfficer!: string;
  @Field(() => String) scheduledDate!: string;
  @Field(() => Date, { nullable: true }) visitedAt!: Date | null;
  @Field(() => String) wardCode!: string;
  @Field(() => FieldVerificationStatus) status!: FieldVerificationStatus;
  @Field(() => Float, { nullable: true }) latitude!: number | null;
  @Field(() => Float, { nullable: true }) longitude!: number | null;
  @Field(() => Boolean, { nullable: true }) residencyConfirmed!: boolean | null;
  @Field(() => Boolean, { nullable: true }) dwellingConfirmed!: boolean | null;
  @Field(() => Boolean, { nullable: true }) householdCompositionConfirmed!: boolean | null;
  @Field(() => [String]) evidenceDocumentIds!: string[];
  @Field(() => String, { nullable: true }) fieldNotes!: string | null;
  @Field(() => String, { nullable: true }) completedBy!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentSprint8SyntheticImportResult')
export class IndigentSprint8SyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) incomeDeclarationsImported!: number;
  @Field(() => Int) verificationRequestsImported!: number;
  @Field(() => Int) fieldVerificationsImported!: number;
  @Field(() => Int) socioeconomicAssessmentsComputed!: number;
  @Field(() => Int) eligibilityAssessmentsComputed!: number;
  @Field(() => String) asOf!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class IndigentByApplicationArgs {
  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  applicationId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class IndigentEligibilityAssessmentsArgs extends IndigentByApplicationArgs {
  @IsOptional()
  @IsEnum(EligibilityOutcome)
  @Field(() => EligibilityOutcome, { nullable: true })
  outcome?: EligibilityOutcome | null;
}

@ArgsType()
export class IndigentVerificationRequestsArgs extends IndigentByApplicationArgs {
  @IsOptional()
  @IsEnum(VerificationProviderType)
  @Field(() => VerificationProviderType, { nullable: true })
  providerType?: VerificationProviderType | null;

  @IsOptional()
  @IsEnum(VerificationRequestStatus)
  @Field(() => VerificationRequestStatus, { nullable: true })
  status?: VerificationRequestStatus | null;
}

@ArgsType()
export class IndigentFieldVerificationsArgs extends IndigentByApplicationArgs {
  @IsOptional()
  @IsEnum(FieldVerificationStatus)
  @Field(() => FieldVerificationStatus, { nullable: true })
  status?: FieldVerificationStatus | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Field(() => String, { nullable: true })
  wardCode?: string | null;
}

@InputType('RecordIncomeDeclarationInput')
export class RecordIncomeDeclarationInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  householdMemberId?: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  declarationRef!: string;

  @IsEnum(IncomeSourceType)
  @Field(() => IncomeSourceType)
  sourceType!: IncomeSourceType;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String, { nullable: true })
  declaredMonthlyAmountZar?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  documentId?: string | null;

  @IsOptional()
  @IsEnum(DocumentVerificationStatus)
  @Field(() => DocumentVerificationStatus, { defaultValue: DocumentVerificationStatus.pending })
  documentVerificationStatus: DocumentVerificationStatus = DocumentVerificationStatus.pending;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  notes?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('VerifyApplicationDocumentInput')
export class VerifyApplicationDocumentInput {
  @IsUUID()
  @Field(() => ID)
  incomeDeclarationId!: string;

  @IsEnum(DocumentVerificationStatus)
  @Field(() => DocumentVerificationStatus)
  documentVerificationStatus!: DocumentVerificationStatus;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  documentId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  notes?: string | null;
}

@InputType('RunIndigentAssessmentInput')
export class RunIndigentAssessmentInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Field(() => String, { nullable: true })
  assessmentRef?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('ReviewEligibilityAssessmentInput')
export class ReviewEligibilityAssessmentInput {
  @IsUUID()
  @Field(() => ID)
  assessmentId!: string;

  @IsInt()
  @Min(1)
  @Field(() => Int)
  expectedVersion!: number;

  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  @Field(() => String)
  reviewNote!: string;
}

@InputType('RequestExternalVerificationInput')
export class RequestExternalVerificationInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  subjectMemberId?: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  requestRef!: string;

  @IsEnum(VerificationProviderType)
  @Field(() => VerificationProviderType)
  providerType!: VerificationProviderType;

  @IsString()
  @MinLength(5)
  @MaxLength(300)
  @Field(() => String)
  authorisationBasis!: string;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  simulateUnavailable = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  simulateDiscrepancy = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('ScheduleFieldVerificationInput')
export class ScheduleFieldVerificationInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  visitRef!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  @Field(() => String)
  assignedOfficer!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String)
  scheduledDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Field(() => String, { nullable: true })
  wardCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Field(() => String, { nullable: true })
  fieldNotes?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('CompleteFieldVerificationInput')
export class CompleteFieldVerificationInput {
  @IsUUID()
  @Field(() => ID)
  fieldVerificationId!: string;

  @IsInt()
  @Min(1)
  @Field(() => Int)
  expectedVersion!: number;

  @IsEnum(FieldVerificationStatus)
  @Field(() => FieldVerificationStatus)
  status!: FieldVerificationStatus;

  @IsOptional()
  @IsNumber()
  @Min(-35.5)
  @Max(-22.0)
  @Field(() => Float, { nullable: true })
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(16.0)
  @Max(33.5)
  @Field(() => Float, { nullable: true })
  longitude?: number | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { nullable: true })
  residencyConfirmed?: boolean | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { nullable: true })
  dwellingConfirmed?: boolean | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { nullable: true })
  householdCompositionConfirmed?: boolean | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  @Field(() => [String], { defaultValue: [] })
  evidenceDocumentIds: string[] = [];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Field(() => String, { nullable: true })
  fieldNotes?: string | null;
}

@InputType('ImportSyntheticIndigentSprint8Input')
export class ImportSyntheticIndigentSprint8Input {
  @IsOptional()
  @IsString()
  @MaxLength(12)
  @Field(() => String, { nullable: true })
  metroCode?: string | null;
}
