import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  DocumentExtractionStatus,
  EvidenceSourceType,
  OpportunityDataAvailability,
  OpportunityEffort,
  OpportunityFeasibility,
  OpportunityProcurementStatus,
  OpportunityRecommendation,
  OpportunityStage,
  ResearchDocumentCategory,
  ResearchFindingDomain,
  ResearchFindingSeverity,
  ResearchVerificationStatus,
  TechLandscapeCategory,
  TechVerificationStatus,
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
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Decimal } from 'decimal.js';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(ResearchDocumentCategory, {
  name: 'ResearchDocumentCategory',
  description: 'Category of an authoritative municipal or national public research document (Phase 2 §16).',
});

registerEnumType(DocumentExtractionStatus, {
  name: 'DocumentExtractionStatus',
  description: 'Automated text extraction lifecycle state for a registered research document.',
});

registerEnumType(ResearchVerificationStatus, {
  name: 'ResearchVerificationStatus',
  description: 'Manual analyst verification status for documents, research findings, and evidence citations.',
});

registerEnumType(ResearchFindingDomain, {
  name: 'ResearchFindingDomain',
  description: 'Analytical domain of a documented research finding (indicator for review, AGENTS.md C4).',
});

registerEnumType(ResearchFindingSeverity, {
  name: 'ResearchFindingSeverity',
  description:
    'Analytical priority level of a research finding (never an adverse legal/conduct determination).',
});

registerEnumType(EvidenceSourceType, {
  name: 'EvidenceSourceType',
  description: 'Authoritative source kind backing a research finding evidence reference.',
});

registerEnumType(TechLandscapeCategory, {
  name: 'TechLandscapeCategory',
  description: 'ICT category for the municipal technology landscape register (Phase 2 §15).',
});

registerEnumType(TechVerificationStatus, {
  name: 'TechVerificationStatus',
  description:
    'Distinguishes confirmed public municipal technology investments from unverified research hypotheses (Phase 2 §15).',
});

registerEnumType(OpportunityStage, {
  name: 'OpportunityStage',
  description: 'Nine-stage internal Splitz Smart Solutions business opportunity lifecycle (Phase 2 §17).',
});

registerEnumType(OpportunityEffort, {
  name: 'OpportunityEffort',
  description: 'Estimated implementation effort band for an internal business opportunity.',
});

registerEnumType(OpportunityDataAvailability, {
  name: 'OpportunityDataAvailability',
  description: 'Assessment of data availability for a proposed municipal intervention.',
});

registerEnumType(OpportunityFeasibility, {
  name: 'OpportunityFeasibility',
  description: 'Internal commercial feasibility rating for an opportunity.',
});

registerEnumType(OpportunityProcurementStatus, {
  name: 'OpportunityProcurementStatus',
  description: 'Observed public procurement status linked to an internal opportunity.',
});

registerEnumType(OpportunityRecommendation, {
  name: 'OpportunityRecommendation',
  description: 'Internal Go / Hold / No-Go commercial recommendation on an opportunity assessment.',
});

@ObjectType('ExtractedDocumentPage')
export class ExtractedDocumentPageType {
  @Field(() => Int)
  pageNumber!: number;

  @Field()
  text!: string;

  @Field()
  needsManualOcrReview!: boolean;
}

@ObjectType('ResearchDocument')
export class ResearchDocumentType {
  @Field(() => ID)
  id!: string;

  @Field()
  title!: string;

  @Field(() => String, { nullable: true })
  demarcationCode!: string | null;

  @Field()
  publisher!: string;

  @Field(() => Int, { nullable: true })
  financialYearEnd!: number | null;

  @Field(() => Date, { nullable: true })
  publicationDate!: Date | null;

  @Field(() => ResearchDocumentCategory)
  documentCategory!: ResearchDocumentCategory;

  @Field()
  sourceUrl!: string;

  @Field()
  versionLabel!: string;

  @Field(() => String, { nullable: true })
  sha256!: string | null;

  @Field(() => String, { nullable: true })
  storageKey!: string | null;

  @Field(() => String, { nullable: true })
  mimeType!: string | null;

  @Field(() => String, { nullable: true })
  byteSize!: string | null;

  @Field(() => DocumentExtractionStatus)
  extractionStatus!: DocumentExtractionStatus;

  @Field(() => ResearchVerificationStatus)
  verificationStatus!: ResearchVerificationStatus;

  @Field(() => [ExtractedDocumentPageType])
  extractedPages!: ExtractedDocumentPageType[];

  @Field(() => Int)
  extractedPageCount!: number;

  @Field()
  extractionWarning!: string;

  @Field(() => String, { nullable: true })
  verifiedBy!: string | null;

  @Field(() => Date, { nullable: true })
  verifiedAt!: Date | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('ResearchDocumentConnection')
export class ResearchDocumentConnection extends connectionOf(ResearchDocumentType, 'ResearchDocument') {}

@ObjectType('ResearchEvidenceReference')
export class ResearchEvidenceReferenceType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  findingId!: string;

  @Field(() => ID, { nullable: true })
  documentId!: string | null;

  @Field(() => ID, { nullable: true })
  procurementProcessId!: string | null;

  @Field(() => EvidenceSourceType)
  sourceType!: EvidenceSourceType;

  @Field()
  sourceTitle!: string;

  @Field()
  sourceUrl!: string;

  @Field(() => Int, { nullable: true })
  pageNumber!: number | null;

  @Field(() => String, { nullable: true })
  excerpt!: string | null;

  @Field(() => ResearchVerificationStatus)
  verificationStatus!: ResearchVerificationStatus;

  @Field(() => String, { nullable: true })
  verifiedBy!: string | null;

  @Field(() => Date, { nullable: true })
  verifiedAt!: Date | null;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('ResearchFinding')
export class ResearchFindingType {
  @Field(() => ID)
  id!: string;

  @Field(() => String, { nullable: true })
  demarcationCode!: string | null;

  @Field(() => Int, { nullable: true })
  financialYearEnd!: number | null;

  @Field()
  title!: string;

  @Field()
  summary!: string;

  @Field(() => ResearchFindingDomain)
  domain!: ResearchFindingDomain;

  @Field(() => ResearchFindingSeverity)
  severity!: ResearchFindingSeverity;

  @Field(() => ResearchVerificationStatus)
  verificationStatus!: ResearchVerificationStatus;

  @Field()
  createdBy!: string;

  @Field(() => String, { nullable: true })
  verifiedBy!: string | null;

  @Field(() => Date, { nullable: true })
  verifiedAt!: Date | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => [ResearchEvidenceReferenceType])
  evidenceReferences!: ResearchEvidenceReferenceType[];

  @Field()
  analyticalIndicatorNotice!: string;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('ResearchFindingConnection')
export class ResearchFindingConnection extends connectionOf(ResearchFindingType, 'ResearchFinding') {}

@ObjectType('ResearchTechnologySystem')
export class ResearchTechnologySystemType {
  @Field(() => ID)
  id!: string;

  @Field()
  code!: string;

  @Field()
  productName!: string;

  @Field()
  vendorName!: string;

  @Field(() => TechLandscapeCategory)
  category!: TechLandscapeCategory;

  @Field()
  businessDomain!: string;

  @Field(() => String, { nullable: true })
  integrationCapabilities!: string | null;

  @Field()
  isSynthetic!: boolean;
}

@ObjectType('ResearchMunicipalTechInvestment')
export class ResearchMunicipalTechInvestmentType {
  @Field(() => ID)
  id!: string;

  @Field()
  demarcationCode!: string;

  @Field(() => ResearchTechnologySystemType)
  technologySystem!: ResearchTechnologySystemType;

  @Field(() => String, { nullable: true })
  implementationPartner!: string | null;

  @Field()
  businessDomain!: string;

  @Field(() => String, { nullable: true })
  contractReference!: string | null;

  @Field(() => ID, { nullable: true })
  procurementProcessId!: string | null;

  @Field(() => Decimal, { nullable: true })
  publishedContractValue!: Decimal | null;

  @Field(() => String, { nullable: true })
  publishedValueCurrency!: string | null;

  @Field(() => Date, { nullable: true })
  publishedStartDate!: Date | null;

  @Field(() => Date, { nullable: true })
  publishedEndDate!: Date | null;

  @Field(() => String, { nullable: true })
  integrationNotes!: string | null;

  @Field(() => GraphQLJSON)
  evidenceSources!: unknown;

  @Field(() => TechVerificationStatus)
  verificationStatus!: TechVerificationStatus;

  @Field(() => Date, { nullable: true })
  verificationDate!: Date | null;

  @Field(() => String, { nullable: true })
  verifiedBy!: string | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('ResearchTechInvestmentConnection')
export class ResearchTechInvestmentConnection extends connectionOf(
  ResearchMunicipalTechInvestmentType,
  'ResearchMunicipalTechInvestment',
) {}

@ObjectType('OpportunityActivityEntry')
export class OpportunityActivityEntryType {
  @Field()
  at!: string;

  @Field()
  actor!: string;

  @Field()
  action!: string;

  @Field(() => OpportunityStage, { nullable: true })
  fromStage!: OpportunityStage | null;

  @Field(() => OpportunityStage, { nullable: true })
  toStage!: OpportunityStage | null;

  @Field(() => String, { nullable: true })
  note!: string | null;
}

@ObjectType('OpportunityAssessment')
export class OpportunityAssessmentType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  opportunityId!: string;

  @Field()
  assessedBy!: string;

  @Field(() => Date)
  assessedAt!: Date;

  @Field()
  commercialScoreNote!: string;

  @Field()
  riskSummary!: string;

  @Field(() => OpportunityRecommendation)
  goNoGoRecommendation!: OpportunityRecommendation;

  @Field()
  recommendedNextSteps!: string;
}

@ObjectType('BusinessOpportunity')
export class BusinessOpportunityType {
  @Field(() => ID)
  id!: string;

  @Field()
  code!: string;

  @Field()
  demarcationCode!: string;

  @Field()
  title!: string;

  @Field()
  operationalProblem!: string;

  @Field(() => GraphQLJSON, { nullable: true })
  supportingEvidence!: unknown;

  @Field(() => String, { nullable: true })
  existingTechSummary!: string | null;

  @Field()
  proposedIntervention!: string;

  @Field()
  targetProductCode!: string;

  @Field(() => String, { nullable: true })
  potentialSponsor!: string | null;

  @Field(() => OpportunityEffort)
  estimatedEffort!: OpportunityEffort;

  @Field(() => OpportunityDataAvailability)
  dataAvailability!: OpportunityDataAvailability;

  @Field(() => String, { nullable: true })
  integrationDependencies!: string | null;

  @Field(() => OpportunityFeasibility)
  commercialFeasibility!: OpportunityFeasibility;

  @Field(() => OpportunityProcurementStatus)
  procurementStatus!: OpportunityProcurementStatus;

  @Field(() => OpportunityStage)
  stage!: OpportunityStage;

  @Field(() => [OpportunityStage])
  allowedNextStages!: OpportunityStage[];

  @Field()
  ownerSubject!: string;

  @Field(() => String, { nullable: true })
  nextAction!: string | null;

  @Field(() => Date, { nullable: true })
  nextActionDueDate!: Date | null;

  @Field(() => [OpportunityActivityEntryType])
  activityHistory!: OpportunityActivityEntryType[];

  @Field(() => [OpportunityAssessmentType])
  assessments!: OpportunityAssessmentType[];

  @Field()
  isSynthetic!: boolean;

  @Field()
  confidentialityNotice!: string;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('BusinessOpportunityConnection')
export class BusinessOpportunityConnection extends connectionOf(
  BusinessOpportunityType,
  'BusinessOpportunity',
) {}

@ArgsType()
export class ResearchDocumentsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  search?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2005)
  @Max(2035)
  financialYearEnd?: number | null;

  @Field(() => ResearchDocumentCategory, { nullable: true })
  @IsOptional()
  @IsEnum(ResearchDocumentCategory)
  documentCategory?: ResearchDocumentCategory | null;

  @Field(() => ResearchVerificationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ResearchVerificationStatus)
  verificationStatus?: ResearchVerificationStatus | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  includeSynthetic = false;
}

@ArgsType()
export class ResearchFindingsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  search?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2005)
  @Max(2035)
  financialYearEnd?: number | null;

  @Field(() => ResearchFindingDomain, { nullable: true })
  @IsOptional()
  @IsEnum(ResearchFindingDomain)
  domain?: ResearchFindingDomain | null;

  @Field(() => ResearchFindingSeverity, { nullable: true })
  @IsOptional()
  @IsEnum(ResearchFindingSeverity)
  severity?: ResearchFindingSeverity | null;

  @Field(() => ResearchVerificationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ResearchVerificationStatus)
  verificationStatus?: ResearchVerificationStatus | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  includeSynthetic = false;
}

@ArgsType()
export class ResearchTechLandscapeArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode?: string | null;

  @Field(() => TechLandscapeCategory, { nullable: true })
  @IsOptional()
  @IsEnum(TechLandscapeCategory)
  category?: TechLandscapeCategory | null;

  @Field(() => TechVerificationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(TechVerificationStatus)
  verificationStatus?: TechVerificationStatus | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  search?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  includeSynthetic = false;
}

@ArgsType()
export class BusinessOpportunitiesArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode?: string | null;

  @Field(() => OpportunityStage, { nullable: true })
  @IsOptional()
  @IsEnum(OpportunityStage)
  stage?: OpportunityStage | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[a-z0-9_-]{2,32}$/)
  targetProductCode?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  ownerSubject?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  includeSynthetic = false;
}

@InputType()
export class RegisterResearchDocumentInput {
  @Field()
  @IsString()
  @Length(3, 240)
  title!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode?: string | null;

  @Field()
  @IsString()
  @Length(2, 160)
  publisher!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2005)
  @Max(2035)
  financialYearEnd?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  publicationDate?: string | null;

  @Field(() => ResearchDocumentCategory)
  @IsEnum(ResearchDocumentCategory)
  documentCategory!: ResearchDocumentCategory;

  @Field()
  @IsString()
  @Length(8, 1000)
  @Matches(/^https?:\/\/.+/)
  sourceUrl!: string;

  @Field(() => String, { defaultValue: '1.0' })
  @IsOptional()
  @IsString()
  @Length(1, 32)
  versionLabel?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 180)
  filename?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(3, 120)
  mimeType?: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      'Optional base64-encoded document bytes (max 8 MiB decoded). Stored in Bronze object storage and queued for safe page-referenced text extraction.',
  })
  @IsOptional()
  @IsString()
  contentBase64?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class VerifyResearchDocumentInput {
  @Field(() => ID)
  @IsUUID()
  documentId!: string;

  @Field(() => ResearchVerificationStatus)
  @IsEnum(ResearchVerificationStatus)
  status!: ResearchVerificationStatus;
}

@InputType()
export class ResearchEvidenceReferenceInput {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  documentId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  procurementProcessId?: string | null;

  @Field(() => EvidenceSourceType)
  @IsEnum(EvidenceSourceType)
  sourceType!: EvidenceSourceType;

  @Field()
  @IsString()
  @Length(2, 240)
  sourceTitle!: string;

  @Field()
  @IsString()
  @Length(8, 1000)
  @Matches(/^https?:\/\/.+/)
  sourceUrl!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  pageNumber?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  excerpt?: string | null;
}

@InputType()
export class CreateResearchFindingInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2005)
  @Max(2035)
  financialYearEnd?: number | null;

  @Field()
  @IsString()
  @Length(3, 240)
  title!: string;

  @Field()
  @IsString()
  @Length(10, 4000)
  summary!: string;

  @Field(() => ResearchFindingDomain)
  @IsEnum(ResearchFindingDomain)
  domain!: ResearchFindingDomain;

  @Field(() => ResearchFindingSeverity, { defaultValue: ResearchFindingSeverity.info })
  @IsOptional()
  @IsEnum(ResearchFindingSeverity)
  severity: ResearchFindingSeverity = ResearchFindingSeverity.info;

  @Field(() => [ResearchEvidenceReferenceInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ResearchEvidenceReferenceInput)
  evidence?: ResearchEvidenceReferenceInput[] | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class AddResearchEvidenceInput extends ResearchEvidenceReferenceInput {
  @Field(() => ID)
  @IsUUID()
  findingId!: string;
}

@InputType()
export class VerifyResearchEvidenceInput {
  @Field(() => ID)
  @IsUUID()
  evidenceId!: string;

  @Field(() => ResearchVerificationStatus)
  @IsEnum(ResearchVerificationStatus)
  status!: ResearchVerificationStatus;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  alsoVerifyFinding = false;
}

@InputType()
export class UpsertTechnologySystemInput {
  @Field()
  @IsString()
  @Matches(/^[a-z0-9_-]{2,64}$/)
  code!: string;

  @Field()
  @IsString()
  @Length(2, 160)
  productName!: string;

  @Field()
  @IsString()
  @Length(2, 160)
  vendorName!: string;

  @Field(() => TechLandscapeCategory)
  @IsEnum(TechLandscapeCategory)
  category!: TechLandscapeCategory;

  @Field()
  @IsString()
  @Length(2, 120)
  businessDomain!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  integrationCapabilities?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpsertMunicipalTechInvestmentInput {
  @Field()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode!: string;

  @Field(() => ID)
  @IsUUID()
  technologySystemId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 160)
  implementationPartner?: string | null;

  @Field()
  @IsString()
  @Length(2, 120)
  businessDomain!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  contractReference?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  procurementProcessId?: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Published contract value as exact decimal string (leave null when undisclosed).',
  })
  @IsOptional()
  @Matches(/^\d+(\.\d{1,2})?$/)
  publishedContractValue?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  publishedValueCurrency?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  publishedStartDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  publishedEndDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  integrationNotes?: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  evidenceSources?: unknown;

  @Field(() => TechVerificationStatus, { defaultValue: TechVerificationStatus.research_hypothesis })
  @IsOptional()
  @IsEnum(TechVerificationStatus)
  verificationStatus: TechVerificationStatus = TechVerificationStatus.research_hypothesis;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class CreateBusinessOpportunityInput {
  @Field()
  @Matches(/^[A-Za-z0-9_-]{3,40}$/)
  code!: string;

  @Field()
  @Matches(/^[A-Za-z0-9_-]{2,16}$/)
  demarcationCode!: string;

  @Field()
  @IsString()
  @Length(3, 240)
  title!: string;

  @Field()
  @IsString()
  @Length(10, 4000)
  operationalProblem!: string;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  supportingEvidence?: unknown;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  existingTechSummary?: string | null;

  @Field()
  @IsString()
  @Length(10, 4000)
  proposedIntervention!: string;

  @Field()
  @Matches(/^[a-z0-9_-]{2,32}$/)
  targetProductCode!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 180)
  potentialSponsor?: string | null;

  @Field(() => OpportunityEffort, { defaultValue: OpportunityEffort.medium })
  @IsOptional()
  @IsEnum(OpportunityEffort)
  estimatedEffort: OpportunityEffort = OpportunityEffort.medium;

  @Field(() => OpportunityDataAvailability, { defaultValue: OpportunityDataAvailability.public_only })
  @IsOptional()
  @IsEnum(OpportunityDataAvailability)
  dataAvailability: OpportunityDataAvailability = OpportunityDataAvailability.public_only;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  integrationDependencies?: string | null;

  @Field(() => OpportunityFeasibility, { defaultValue: OpportunityFeasibility.unassessed })
  @IsOptional()
  @IsEnum(OpportunityFeasibility)
  commercialFeasibility: OpportunityFeasibility = OpportunityFeasibility.unassessed;

  @Field(() => OpportunityProcurementStatus, { defaultValue: OpportunityProcurementStatus.no_active_tender })
  @IsOptional()
  @IsEnum(OpportunityProcurementStatus)
  procurementStatus: OpportunityProcurementStatus = OpportunityProcurementStatus.no_active_tender;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 160)
  ownerSubject?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  nextAction?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  nextActionDueDate?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpdateBusinessOpportunityInput {
  @Field(() => ID)
  @IsUUID()
  opportunityId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(3, 240)
  title?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(10, 4000)
  operationalProblem?: string;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  supportingEvidence?: unknown;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  existingTechSummary?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(10, 4000)
  proposedIntervention?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[a-z0-9_-]{2,32}$/)
  targetProductCode?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 180)
  potentialSponsor?: string | null;

  @Field(() => OpportunityEffort, { nullable: true })
  @IsOptional()
  @IsEnum(OpportunityEffort)
  estimatedEffort?: OpportunityEffort;

  @Field(() => OpportunityDataAvailability, { nullable: true })
  @IsOptional()
  @IsEnum(OpportunityDataAvailability)
  dataAvailability?: OpportunityDataAvailability;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 2000)
  integrationDependencies?: string | null;

  @Field(() => OpportunityFeasibility, { nullable: true })
  @IsOptional()
  @IsEnum(OpportunityFeasibility)
  commercialFeasibility?: OpportunityFeasibility;

  @Field(() => OpportunityProcurementStatus, { nullable: true })
  @IsOptional()
  @IsEnum(OpportunityProcurementStatus)
  procurementStatus?: OpportunityProcurementStatus;

  @Field(() => OpportunityStage, { nullable: true })
  @IsOptional()
  @IsEnum(OpportunityStage)
  stage?: OpportunityStage;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 160)
  ownerSubject?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  nextAction?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  nextActionDueDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 1000)
  activityNote?: string | null;
}

@InputType()
export class RecordOpportunityAssessmentInput {
  @Field(() => ID)
  @IsUUID()
  opportunityId!: string;

  @Field()
  @IsString()
  @Length(5, 2000)
  commercialScoreNote!: string;

  @Field()
  @IsString()
  @Length(5, 2000)
  riskSummary!: string;

  @Field(() => OpportunityRecommendation)
  @IsEnum(OpportunityRecommendation)
  goNoGoRecommendation!: OpportunityRecommendation;

  @Field()
  @IsString()
  @Length(5, 2000)
  recommendedNextSteps!: string;
}
