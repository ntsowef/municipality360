import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  AccountAssociationMode,
  ApplicationChannel,
  DwellingType,
  EligibilityCriteriaCategory,
  HouseholdMemberRelationship,
  HouseholdStatus,
  IdentityDocumentType,
  IndigentApplicationStatus,
  IndigentDeploymentMode,
  IndigentPolicyVersionStatus,
  MemberEmploymentStatus,
} from '@m360/database';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(IndigentDeploymentMode, {
  name: 'IndigentDeploymentMode',
  description: 'Deployment mode for M360 Indigent: full standalone management or assurance overlay.',
});

registerEnumType(IndigentPolicyVersionStatus, {
  name: 'IndigentPolicyVersionStatus',
  description: 'Approval lifecycle state of an effective-dated municipal indigent policy version.',
});

registerEnumType(EligibilityCriteriaCategory, {
  name: 'EligibilityCriteriaCategory',
  description: 'Configurable domain category for indigent eligibility criteria.',
});

registerEnumType(AccountAssociationMode, {
  name: 'AccountAssociationMode',
  description:
    'How a household relates to municipal billing accounts (explicitly supporting accountless & informal residents).',
});

registerEnumType(DwellingType, {
  name: 'DwellingType',
  description: 'Residential dwelling classification of an indigent household.',
});

registerEnumType(HouseholdStatus, {
  name: 'HouseholdStatus',
  description: 'Operational lifecycle status of a registered household.',
});

registerEnumType(HouseholdMemberRelationship, {
  name: 'HouseholdMemberRelationship',
  description: 'Relationship of a household member to the household head.',
});

registerEnumType(IdentityDocumentType, {
  name: 'IdentityDocumentType',
  description: 'Type of identity document or approved alternative sworn affidavit.',
});

registerEnumType(MemberEmploymentStatus, {
  name: 'MemberEmploymentStatus',
  description: 'Declared employment or grant category for a household member.',
});

registerEnumType(ApplicationChannel, {
  name: 'ApplicationChannel',
  description:
    'Intake channel for an indigent application (online, walk-in, assisted, outreach, or imported).',
});

registerEnumType(IndigentApplicationStatus, {
  name: 'IndigentApplicationStatus',
  description: 'Workflow status of an indigent application.',
});

// =============================================================================
// Output Types (Explicit GraphQL DTOs — never expose raw Prisma models)
// =============================================================================

@ObjectType('IndigentOverview')
export class IndigentOverviewType {
  @Field(() => Int) totalPolicies!: number;
  @Field(() => Int) approvedPolicyVersions!: number;
  @Field(() => Int) draftPolicyVersions!: number;
  @Field(() => Int) inReviewPolicyVersions!: number;
  @Field(() => Int) totalHouseholds!: number;
  @Field(() => Int) accountlessHouseholds!: number;
  @Field(() => Int) childHeadedHouseholds!: number;
  @Field(() => Int) pensionerHeadedHouseholds!: number;
  @Field(() => Int) disabledHeadedHouseholds!: number;
  @Field(() => Int) totalHouseholdMembers!: number;
  @Field(() => Int) totalApplications!: number;
  @Field(() => Int) draftApplications!: number;
  @Field(() => Int) submittedApplications!: number;
  @Field(() => Int) documentVerificationApplications!: number;
  @Field(() => Int) additionalInfoRequestedApplications!: number;
  @Field(() => Int) accountlessApplications!: number;
  @Field(() => Int) alternativeEvidenceApplications!: number;
  @Field(() => Boolean) usesDemonstrationPolicies!: boolean;
  @Field(() => Boolean) hasSyntheticData!: boolean;
}

@ObjectType('IndigentEligibilityCriteria')
export class IndigentEligibilityCriteriaType {
  @Field(() => ID) id!: string;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) criteriaCode!: string;
  @Field(() => EligibilityCriteriaCategory) category!: EligibilityCriteriaCategory;
  @Field(() => String) name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => GraphQLJSON) ruleDefinitionJson!: Record<string, unknown>;
  @Field(() => Boolean) isMandatory!: boolean;
  @Field(() => Boolean) allowAlternativeEvidence!: boolean;
  @Field(() => Int) displayOrder!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('IndigentPolicyVersionRecord')
export class IndigentPolicyVersionRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ID) indigentPolicyId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => String) policyName!: string;
  @Field(() => IndigentDeploymentMode) deploymentMode!: IndigentDeploymentMode;
  @Field(() => Int) versionNumber!: number;
  @Field(() => String) title!: string;
  @Field(() => IndigentPolicyVersionStatus) status!: IndigentPolicyVersionStatus;
  @Field(() => String) effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => String) incomeThresholdZar!: string;
  @Field(() => String, { nullable: true }) propertyValueThresholdZar!: string | null;
  @Field(() => Int) registrationValidityMonths!: number;
  @Field(() => Int) renewalNoticeDays!: number;
  @Field(() => Int) appealWindowDays!: number;
  @Field(() => Boolean) allowAccountlessHouseholds!: boolean;
  @Field(() => Boolean) allowAlternativeEvidence!: boolean;
  @Field(() => [String]) requiredDocumentTypes!: string[];
  @Field(() => [String]) alternativeEvidenceTypes!: string[];
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field(() => Boolean) isDemonstrationPolicy!: boolean;
  @Field(() => String) policySnapshotSha256!: string;
  @Field(() => String, { nullable: true }) approvalNotes!: string | null;
  @Field(() => String) createdBy!: string;
  @Field(() => String, { nullable: true }) submittedBy!: string | null;
  @Field(() => Date, { nullable: true }) submittedAt!: Date | null;
  @Field(() => String, { nullable: true }) approvedBy!: string | null;
  @Field(() => Date, { nullable: true }) approvedAt!: Date | null;
  @Field(() => Int) applicationCount!: number;
  @Field(() => Int) rowVersion!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [IndigentEligibilityCriteriaType]) criteria!: IndigentEligibilityCriteriaType[];
}

@ObjectType('IndigentPolicyRecord')
export class IndigentPolicyRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => IndigentDeploymentMode) deploymentMode!: IndigentDeploymentMode;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => String) createdBy!: string;
  @Field(() => Date) createdAt!: Date;
  @Field(() => [IndigentPolicyVersionRecordType]) versions!: IndigentPolicyVersionRecordType[];
}

@ObjectType('IndigentHouseholdMember')
export class IndigentHouseholdMemberType {
  @Field(() => ID) id!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) memberRef!: string;
  @Field(() => HouseholdMemberRelationship) relationshipToHead!: HouseholdMemberRelationship;
  @Field(() => String) fullNameDisplay!: string;
  @Field(() => Boolean) isMasked!: boolean;
  @Field(() => IdentityDocumentType) idType!: IdentityDocumentType;
  @Field(() => String) idDisplay!: string;
  @Field(() => Int, { nullable: true }) birthYear!: number | null;
  @Field(() => Boolean) isMinor!: boolean;
  @Field(() => Boolean) isPensioner!: boolean;
  @Field(() => Boolean) isDisabled!: boolean;
  @Field(() => Boolean) isPrimaryApplicant!: boolean;
  @Field(() => MemberEmploymentStatus) employmentStatus!: MemberEmploymentStatus;
  @Field(() => String, { nullable: true }) declaredMonthlyIncomeZar!: string | null;
  @Field(() => Boolean) receivesSocialGrant!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('IndigentHousehold')
export class IndigentHouseholdType {
  @Field(() => ID) id!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) primaryAddressDisplay!: string;
  @Field(() => Boolean) isMasked!: boolean;
  @Field(() => String, { nullable: true }) suburb!: string | null;
  @Field(() => String) wardCode!: string;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => ID, { nullable: true }) propertyReferenceId!: string | null;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => AccountAssociationMode) accountAssociationMode!: AccountAssociationMode;
  @Field(() => DwellingType) dwellingType!: DwellingType;
  @Field(() => Boolean) isChildHeaded!: boolean;
  @Field(() => Boolean) isPensionerHeaded!: boolean;
  @Field(() => Boolean) isDisabledHeaded!: boolean;
  @Field(() => Int) declaredHouseholdSize!: number;
  @Field(() => Int) recordedMemberCount!: number;
  @Field(() => String, { nullable: true }) declaredGrossMonthlyIncomeZar!: string | null;
  @Field(() => Boolean) hasUndeclaredMemberIncome!: boolean;
  @Field(() => HouseholdStatus) status!: HouseholdStatus;
  @Field(() => Int) applicationCount!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => [IndigentHouseholdMemberType]) members!: IndigentHouseholdMemberType[];
}

export const IndigentHouseholdConnection = connectionOf(IndigentHouseholdType, 'IndigentHousehold');

@ObjectType('IndigentApplicationRecord')
export class IndigentApplicationRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) applicationRef!: string;
  @Field(() => ID) householdId!: string;
  @Field(() => String) householdRef!: string;
  @Field(() => String) householdWardCode!: string;
  @Field(() => AccountAssociationMode) accountAssociationMode!: AccountAssociationMode;
  @Field(() => ID) policyVersionId!: string;
  @Field(() => String) policyCode!: string;
  @Field(() => Int) policyVersionNumber!: number;
  @Field(() => String) policyVersionTitle!: string;
  @Field(() => ID, { nullable: true }) applicantMemberId!: string | null;
  @Field(() => String, { nullable: true }) applicantNameDisplay!: string | null;
  @Field(() => Boolean) isMasked!: boolean;
  @Field(() => ApplicationChannel) channel!: ApplicationChannel;
  @Field(() => String, { nullable: true }) assistedByOfficer!: string | null;
  @Field(() => Boolean) hasMunicipalAccount!: boolean;
  @Field(() => String, { nullable: true }) municipalAccountRef!: string | null;
  @Field(() => String, { nullable: true }) declaredGrossMonthlyIncomeZar!: string | null;
  @Field(() => Boolean) hasUndeclaredMemberIncome!: boolean;
  @Field(() => IndigentApplicationStatus) status!: IndigentApplicationStatus;
  @Field(() => Date, { nullable: true }) submittedAt!: Date | null;
  @Field(() => String, { nullable: true }) incompleteReason!: string | null;
  @Field(() => String, { nullable: true }) additionalInfoRequestedNote!: string | null;
  @Field(() => [String]) supportingDocumentIds!: string[];
  @Field(() => Boolean) alternativeEvidenceUsed!: boolean;
  @Field(() => String, { nullable: true }) alternativeEvidenceNote!: string | null;
  @Field(() => GraphQLJSON) policySnapshotJson!: Record<string, unknown>;
  @Field(() => String, { nullable: true }) decisionBy!: string | null;
  @Field(() => Date, { nullable: true }) decisionAt!: Date | null;
  @Field(() => String, { nullable: true }) declineReasonCode!: string | null;
  @Field(() => String, { nullable: true }) decisionNote!: string | null;
  @Field(() => String, { nullable: true }) decisionSnapshotSha256!: string | null;
  @Field(() => String) createdBy!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => Date) createdAt!: Date;
}

export const IndigentApplicationConnection = connectionOf(
  IndigentApplicationRecordType,
  'IndigentApplicationRecord',
);

@ObjectType('IndigentSyntheticImportResult')
export class IndigentSyntheticImportResultType {
  @Field(() => String) metroCode!: string;
  @Field(() => Int) policiesImported!: number;
  @Field(() => Int) policyVersionsImported!: number;
  @Field(() => Int) criteriaImported!: number;
  @Field(() => Int) householdsImported!: number;
  @Field(() => Int) membersImported!: number;
  @Field(() => Int) applicationsImported!: number;
  @Field(() => String) asOf!: string;
  @Field(() => Boolean) isSynthetic!: boolean;
}

// =============================================================================
// Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class IndigentPoliciesArgs {
  @IsOptional()
  @IsEnum(IndigentDeploymentMode)
  @Field(() => IndigentDeploymentMode, { nullable: true })
  deploymentMode?: IndigentDeploymentMode | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  activeOnly = false;
}

@ArgsType()
export class IndigentHouseholdsArgs extends PageArgs {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Field(() => String, { nullable: true })
  wardCode?: string | null;

  @IsOptional()
  @IsEnum(AccountAssociationMode)
  @Field(() => AccountAssociationMode, { nullable: true })
  accountAssociationMode?: AccountAssociationMode | null;

  @IsOptional()
  @IsEnum(DwellingType)
  @Field(() => DwellingType, { nullable: true })
  dwellingType?: DwellingType | null;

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
export class IndigentApplicationsArgs extends PageArgs {
  @IsOptional()
  @IsEnum(IndigentApplicationStatus)
  @Field(() => IndigentApplicationStatus, { nullable: true })
  status?: IndigentApplicationStatus | null;

  @IsOptional()
  @IsEnum(ApplicationChannel)
  @Field(() => ApplicationChannel, { nullable: true })
  channel?: ApplicationChannel | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { nullable: true })
  hasMunicipalAccount?: boolean | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  householdId?: string | null;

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

@InputType('IndigentEligibilityCriteriaInput')
export class IndigentEligibilityCriteriaGqlInput {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  @Field(() => String)
  criteriaCode!: string;

  @IsEnum(EligibilityCriteriaCategory)
  @Field(() => EligibilityCriteriaCategory)
  category!: EligibilityCriteriaCategory;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  @Field(() => String)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  description?: string | null;

  @IsOptional()
  @Field(() => GraphQLJSON, { nullable: true })
  ruleDefinitionJson?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isMandatory = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  allowAlternativeEvidence = true;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  @Field(() => Int, { defaultValue: 1 })
  displayOrder = 1;
}

@InputType('CreateIndigentPolicyInput')
export class CreateIndigentPolicyInput {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Field(() => String)
  code!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  @Field(() => String)
  name!: string;

  @IsOptional()
  @IsEnum(IndigentDeploymentMode)
  @Field(() => IndigentDeploymentMode, { defaultValue: IndigentDeploymentMode.full_management })
  deploymentMode: IndigentDeploymentMode = IndigentDeploymentMode.full_management;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Field(() => String, { nullable: true })
  description?: string | null;

  @IsString()
  @MinLength(3)
  @MaxLength(240)
  @Field(() => String)
  initialVersionTitle!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String)
  effectiveFrom!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  effectiveTo?: string | null;

  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String)
  incomeThresholdZar!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String, { nullable: true })
  propertyValueThresholdZar?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  @Field(() => Int, { defaultValue: 12 })
  registrationValidityMonths = 12;

  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(180)
  @Field(() => Int, { defaultValue: 60 })
  renewalNoticeDays = 60;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(180)
  @Field(() => Int, { defaultValue: 30 })
  appealWindowDays = 30;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  allowAccountlessHouseholds = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  allowAlternativeEvidence = true;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Field(() => [String], { defaultValue: [] })
  requiredDocumentTypes: string[] = [];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Field(() => [String], { defaultValue: [] })
  alternativeEvidenceTypes: string[] = [];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  councilResolutionRef?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isDemonstrationPolicy = true;

  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => IndigentEligibilityCriteriaGqlInput)
  @Field(() => [IndigentEligibilityCriteriaGqlInput])
  criteria!: IndigentEligibilityCriteriaGqlInput[];

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('CreateIndigentPolicyVersionInput')
export class CreateIndigentPolicyVersionInput {
  @IsUUID()
  @Field(() => ID)
  indigentPolicyId!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(240)
  @Field(() => String)
  title!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String)
  effectiveFrom!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @Field(() => String, { nullable: true })
  effectiveTo?: string | null;

  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String)
  incomeThresholdZar!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String, { nullable: true })
  propertyValueThresholdZar?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  @Field(() => Int, { defaultValue: 12 })
  registrationValidityMonths = 12;

  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(180)
  @Field(() => Int, { defaultValue: 60 })
  renewalNoticeDays = 60;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(180)
  @Field(() => Int, { defaultValue: 30 })
  appealWindowDays = 30;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  allowAccountlessHouseholds = true;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  allowAlternativeEvidence = true;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Field(() => [String], { defaultValue: [] })
  requiredDocumentTypes: string[] = [];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Field(() => [String], { defaultValue: [] })
  alternativeEvidenceTypes: string[] = [];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  councilResolutionRef?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  isDemonstrationPolicy = true;

  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => IndigentEligibilityCriteriaGqlInput)
  @Field(() => [IndigentEligibilityCriteriaGqlInput])
  criteria!: IndigentEligibilityCriteriaGqlInput[];

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('ApproveIndigentPolicyVersionInput')
export class ApproveIndigentPolicyVersionInput {
  @IsUUID()
  @Field(() => ID)
  policyVersionId!: string;

  @IsInt()
  @Min(1)
  @Field(() => Int)
  expectedRowVersion!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  councilResolutionRef?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  approvalNotes?: string | null;
}

@InputType('UpsertIndigentHouseholdInput')
export class UpsertIndigentHouseholdInput {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Field(() => String)
  householdRef!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(300)
  @Field(() => String)
  primaryAddressDisplay!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  suburb?: string | null;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Field(() => String)
  wardCode!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  geoAreaId?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  propertyReferenceId?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  customerAccountId?: string | null;

  @IsEnum(AccountAssociationMode)
  @Field(() => AccountAssociationMode)
  accountAssociationMode!: AccountAssociationMode;

  @IsEnum(DwellingType)
  @Field(() => DwellingType)
  dwellingType!: DwellingType;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isChildHeaded = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isPensionerHeaded = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isDisabledHeaded = false;

  @IsInt()
  @Min(1)
  @Max(50)
  @Field(() => Int)
  declaredHouseholdSize!: number;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('UpsertHouseholdMemberInput')
export class UpsertHouseholdMemberInput {
  @IsUUID()
  @Field(() => ID)
  householdId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Field(() => String)
  memberRef!: string;

  @IsEnum(HouseholdMemberRelationship)
  @Field(() => HouseholdMemberRelationship)
  relationshipToHead!: HouseholdMemberRelationship;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  @Field(() => String)
  fullNameDisplay!: string;

  @IsEnum(IdentityDocumentType)
  @Field(() => IdentityDocumentType)
  idType!: IdentityDocumentType;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  rawIdNumber?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  @Field(() => Int, { nullable: true })
  birthYear?: number | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isMinor = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isPensioner = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isDisabled = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isPrimaryApplicant = false;

  @IsEnum(MemberEmploymentStatus)
  @Field(() => MemberEmploymentStatus)
  employmentStatus!: MemberEmploymentStatus;

  @IsOptional()
  @IsString()
  @Matches(/^\d{1,14}(\.\d{1,2})?$/)
  @Field(() => String, { nullable: true })
  declaredMonthlyIncomeZar?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  receivesSocialGrant = false;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('CreateIndigentApplicationInput')
export class CreateIndigentApplicationInput {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  applicationRef!: string;

  @IsUUID()
  @Field(() => ID)
  householdId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  policyVersionId?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  applicantMemberId?: string | null;

  @IsEnum(ApplicationChannel)
  @Field(() => ApplicationChannel)
  channel!: ApplicationChannel;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Field(() => String, { nullable: true })
  assistedByOfficer?: string | null;

  @IsBoolean()
  @Field(() => Boolean)
  hasMunicipalAccount!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Field(() => String, { nullable: true })
  municipalAccountRef?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  @Field(() => [String], { defaultValue: [] })
  supportingDocumentIds: string[] = [];

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  alternativeEvidenceUsed = false;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Field(() => String, { nullable: true })
  alternativeEvidenceNote?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('SubmitIndigentApplicationInput')
export class SubmitIndigentApplicationInput {
  @IsUUID()
  @Field(() => ID)
  applicationId!: string;

  @IsInt()
  @Min(1)
  @Field(() => Int)
  expectedVersion!: number;
}

@InputType('ImportSyntheticIndigentBaselineInput')
export class ImportSyntheticIndigentBaselineInput {
  @IsOptional()
  @IsString()
  @MaxLength(12)
  @Field(() => String, { nullable: true })
  metroCode?: string | null;
}
