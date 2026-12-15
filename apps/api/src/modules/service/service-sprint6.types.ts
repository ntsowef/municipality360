import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  CitizenFeedbackChannel,
  CompletionEvidenceType,
  EvidenceReviewStatus,
  ExportFormat,
  ExportJobStatus,
  RepeatFailureStatus,
  ResolutionVerificationStatus,
  ServiceDomain,
} from '@m360/database';
import {
  IsBoolean,
  IsEnum,
  IsIn,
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

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(ResolutionVerificationStatus, {
  name: 'ResolutionVerificationStatus',
  description:
    'Independent verification lifecycle state distinguishing CRM reported completion from verified completion.',
});

registerEnumType(CompletionEvidenceType, {
  name: 'CompletionEvidenceType',
  description: 'Category of physical completion proof attached to a service resolution.',
});

registerEnumType(EvidenceReviewStatus, {
  name: 'EvidenceReviewStatus',
  description: 'Review disposition of an individual completion evidence item.',
});

registerEnumType(RepeatFailureStatus, {
  name: 'RepeatFailureStatus',
  description: 'Review lifecycle of a recurring infrastructure failure cluster indicator.',
});

registerEnumType(CitizenFeedbackChannel, {
  name: 'CitizenFeedbackChannel',
  description: 'Zero-PII intake channel for post-service citizen feedback.',
});

export enum ServiceReportDataset {
  service_control_tower_executive = 'service_control_tower_executive',
  service_ward_performance = 'service_ward_performance',
  service_verification_audit = 'service_verification_audit',
}

registerEnumType(ServiceReportDataset, {
  name: 'ServiceReportDataset',
  description: 'Available M360 Service Delivery Assurance CSV/XLSX report packs.',
});

// =============================================================================
// Sprint 6 Output Types
// =============================================================================

@ObjectType('CompletionEvidenceRecord')
export class CompletionEvidenceRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ID) serviceResolutionId!: string;
  @Field(() => ID, { nullable: true }) workOrderId!: string | null;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => String, { nullable: true }) documentFilename!: string | null;
  @Field(() => CompletionEvidenceType) evidenceType!: CompletionEvidenceType;
  @Field(() => String) title!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => String, { nullable: true }) externalReference!: string | null;
  @Field(() => String, { nullable: true }) evidenceSha256!: string | null;
  @Field(() => Date) capturedAt!: Date;
  @Field(() => String) capturedBy!: string;
  @Field(() => Float, { nullable: true }) latitude!: number | null;
  @Field(() => Float, { nullable: true }) longitude!: number | null;
  @Field(() => EvidenceReviewStatus) reviewStatus!: EvidenceReviewStatus;
  @Field(() => String, { nullable: true }) reviewedBy!: string | null;
  @Field(() => Date, { nullable: true }) reviewedAt!: Date | null;
  @Field(() => String, { nullable: true }) reviewNote!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('ServiceResolutionRecord')
export class ServiceResolutionRecordType {
  @Field(() => ID) id!: string;
  @Field(() => String) resolutionRef!: string;
  @Field(() => ID) serviceRequestId!: string;
  @Field(() => String) serviceRequestRef!: string;
  @Field(() => String) serviceCategory!: string;
  @Field(() => String, { nullable: true }) serviceSubcategory!: string | null;
  @Field(() => String, { nullable: true }) ward!: string | null;
  @Field(() => String, { nullable: true }) department!: string | null;
  @Field(() => ID, { nullable: true }) workOrderId!: string | null;
  @Field(() => String, { nullable: true }) workOrderRef!: string | null;
  @Field(() => Date) reportedResolutionAt!: Date;
  @Field(() => String) reportedBy!: string;
  @Field(() => String) reportedSummary!: string;
  @Field(() => String, { nullable: true }) contractorRef!: string | null;
  @Field(() => String, { nullable: true }) contractorName!: string | null;
  @Field(() => ResolutionVerificationStatus) verificationStatus!: ResolutionVerificationStatus;
  @Field(() => Boolean) isVerifiedResolution!: boolean;
  @Field(() => String, { nullable: true }) verifiedBy!: string | null;
  @Field(() => Date, { nullable: true }) verifiedAt!: Date | null;
  @Field(() => String, { nullable: true }) verificationNote!: string | null;
  @Field(() => Int) acceptedEvidenceCount!: number;
  @Field(() => Int) totalEvidenceCount!: number;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [CompletionEvidenceRecordType]) evidence!: CompletionEvidenceRecordType[];
}

@ObjectType('ServiceRepeatFailure')
export class ServiceRepeatFailureType {
  @Field(() => ID) id!: string;
  @Field(() => String) clusterKey!: string;
  @Field(() => ID, { nullable: true }) serviceCategoryId!: string | null;
  @Field(() => String) serviceCategoryCode!: string;
  @Field(() => ServiceDomain) serviceDomain!: ServiceDomain;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => ID, { nullable: true }) assetReferenceId!: string | null;
  @Field(() => String, { nullable: true }) ward!: string | null;
  @Field(() => String, { nullable: true }) region!: string | null;
  @Field(() => Int) occurrenceCount!: number;
  @Field(() => Date) firstReportedAt!: Date;
  @Field(() => Date) lastReportedAt!: Date;
  @Field(() => Float, { nullable: true }) centroidLat!: number | null;
  @Field(() => Float, { nullable: true }) centroidLng!: number | null;
  @Field(() => Int) radiusMeters!: number;
  @Field(() => [String]) relatedRequestRefs!: string[];
  @Field(() => [String]) relatedWorkOrderRefs!: string[];
  @Field(() => String) severity!: string;
  @Field(() => RepeatFailureStatus) status!: RepeatFailureStatus;
  @Field(() => String) summary!: string;
  @Field(() => Boolean) indicatorOnly!: boolean;
  @Field(() => String, { nullable: true }) reviewedBy!: string | null;
  @Field(() => Date, { nullable: true }) reviewedAt!: Date | null;
  @Field(() => String, { nullable: true }) reviewNote!: string | null;
  @Field(() => Int) version!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('ServicePerformanceRow')
export class ServicePerformanceRowType {
  @Field(() => ID) id!: string;
  @Field(() => String) periodCode!: string;
  @Field(() => String) scopeType!: string;
  @Field(() => String) scopeKey!: string;
  @Field(() => String) scopeLabel!: string;
  @Field(() => String, { nullable: true }) contractorRef!: string | null;
  @Field(() => Int) totalRequests!: number;
  @Field(() => Int) openBacklogCount!: number;
  @Field(() => Int) resolvedCount!: number;
  @Field(() => Int) reportedResolvedCount!: number;
  @Field(() => Int) verifiedResolvedCount!: number;
  @Field(() => String, { nullable: true }) verificationRatePct!: string | null;
  @Field(() => Int) slaEvaluatedCount!: number;
  @Field(() => Int) slaMetCount!: number;
  @Field(() => String, { nullable: true }) slaCompliancePct!: string | null;
  @Field(() => String, { nullable: true }) avgResolutionMinutes!: string | null;
  @Field(() => Int) reopenedCount!: number;
  @Field(() => String, { nullable: true }) reopenRatePct!: string | null;
  @Field(() => Int) repeatFailureCount!: number;
  @Field(() => Int) missingEvidenceCount!: number;
  @Field(() => String, { nullable: true }) avgCitizenRating!: string | null;
  @Field(() => Int) citizenFeedbackCount!: number;
  @Field(() => String, { nullable: true }) citizenConfirmationRatePct!: string | null;
  @Field(() => Boolean) isDemonstrationStandards!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Date) computedAt!: Date;
}

@ObjectType('ServiceCitizenFeedback')
export class ServiceCitizenFeedbackType {
  @Field(() => ID) id!: string;
  @Field(() => String) feedbackRef!: string;
  @Field(() => ID) serviceRequestId!: string;
  @Field(() => String) serviceRequestRef!: string;
  @Field(() => String) serviceCategory!: string;
  @Field(() => ID, { nullable: true }) serviceResolutionId!: string | null;
  @Field(() => String, { nullable: true }) resolutionRef!: string | null;
  @Field(() => CitizenFeedbackChannel) channel!: CitizenFeedbackChannel;
  @Field(() => Int) rating!: number;
  @Field(() => Boolean, { nullable: true }) resolutionConfirmedByCitizen!: boolean | null;
  @Field(() => String, { nullable: true }) commentRedacted!: string | null;
  @Field(() => String, { nullable: true }) ward!: string | null;
  @Field(() => String, { nullable: true }) region!: string | null;
  @Field(() => Date) submittedAt!: Date;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('ServiceGeographicWardFeature')
export class ServiceGeographicWardFeatureType {
  @Field(() => String) ward!: string;
  @Field(() => String) region!: string;
  @Field(() => ID, { nullable: true }) geoAreaId!: string | null;
  @Field(() => Float, { nullable: true }) centroidLat!: number | null;
  @Field(() => Float, { nullable: true }) centroidLng!: number | null;
  @Field(() => Int, { nullable: true }) totalRequests!: number | null;
  @Field(() => Int, { nullable: true }) openBacklogCount!: number | null;
  @Field(() => Int, { nullable: true }) breachedSlaCount!: number | null;
  @Field(() => Int, { nullable: true }) repeatFailureCount!: number | null;
  @Field(() => Int, { nullable: true }) verifiedResolutionCount!: number | null;
  @Field(() => Boolean) suppressedSmallCount!: boolean;
  @Field(() => String) hotSpotLevel!: string;
}

@ObjectType('ServiceGeographicIntelligence')
export class ServiceGeographicIntelligenceType {
  @Field(() => Int) suppressionThreshold!: number;
  @Field(() => Boolean) smallCountSuppressionApplied!: boolean;
  @Field(() => Int) suppressedWardCount!: number;
  @Field(() => String) privacyNotice!: string;
  @Field(() => [ServiceGeographicWardFeatureType]) wards!: ServiceGeographicWardFeatureType[];
}

@ObjectType('ServiceIndicatorMethodology')
export class ServiceIndicatorMethodologyType {
  @Field(() => String) code!: string;
  @Field(() => String) name!: string;
  @Field(() => String) formula!: string;
  @Field(() => String) numerator!: string;
  @Field(() => String) denominator!: string;
  @Field(() => String) exclusionsAndNullRule!: string;
  @Field(() => String) c9Notice!: string;
}

@ObjectType('ServiceControlTower')
export class ServiceControlTowerType {
  @Field(() => String) periodCode!: string;
  @Field(() => String) asOf!: string;
  @Field(() => Int) totalRequests!: number;
  @Field(() => Int) openBacklogCount!: number;
  @Field(() => Int) resolvedCount!: number;
  @Field(() => Int) reportedResolvedCount!: number;
  @Field(() => Int) verifiedResolvedCount!: number;
  @Field(() => Int) pendingVerificationCount!: number;
  @Field(() => Int) rejectedVerificationCount!: number;
  @Field(() => Int) reopenedAfterVerificationCount!: number;
  @Field(() => String, { nullable: true }) verificationRatePct!: string | null;
  @Field(() => Int) slaEvaluatedCount!: number;
  @Field(() => Int) slaMetCount!: number;
  @Field(() => Int) slaBreachedCount!: number;
  @Field(() => String, { nullable: true }) slaCompliancePct!: string | null;
  @Field(() => String, { nullable: true }) avgResolutionMinutes!: string | null;
  @Field(() => Int) reopenedCount!: number;
  @Field(() => String, { nullable: true }) reopenRatePct!: string | null;
  @Field(() => Int) activeRepeatFailureCount!: number;
  @Field(() => Int) missingEvidenceCount!: number;
  @Field(() => Int) activeEscalationCount!: number;
  @Field(() => Int) citizenFeedbackCount!: number;
  @Field(() => String, { nullable: true }) avgCitizenRating!: string | null;
  @Field(() => String, { nullable: true }) citizenConfirmationRatePct!: string | null;
  @Field(() => Boolean) usesDemonstrationStandards!: boolean;
  @Field(() => Boolean) hasSyntheticData!: boolean;
  @Field(() => [ServicePerformanceRowType]) wardPerformance!: ServicePerformanceRowType[];
  @Field(() => [ServicePerformanceRowType]) regionalPerformance!: ServicePerformanceRowType[];
  @Field(() => [ServicePerformanceRowType]) departmentalPerformance!: ServicePerformanceRowType[];
  @Field(() => [ServicePerformanceRowType]) contractorPerformance!: ServicePerformanceRowType[];
  @Field(() => [ServicePerformanceRowType]) categoryPerformance!: ServicePerformanceRowType[];
  @Field(() => [ServiceRepeatFailureType]) repeatFailures!: ServiceRepeatFailureType[];
  @Field(() => ServiceGeographicIntelligenceType) geographicIntelligence!: ServiceGeographicIntelligenceType;
  @Field(() => [ServiceIndicatorMethodologyType]) methodology!: ServiceIndicatorMethodologyType[];
}

@ObjectType('ServiceReportJob')
export class ServiceReportJobType {
  @Field(() => ID) id!: string;
  @Field(() => String) dataset!: string;
  @Field(() => ExportFormat) format!: ExportFormat;
  @Field(() => ExportJobStatus) status!: ExportJobStatus;
  @Field(() => String) requestedBy!: string;
  @Field(() => ID, { nullable: true }) documentId!: string | null;
  @Field(() => Int, { nullable: true }) rowCount!: number | null;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field(() => String, { nullable: true }) downloadPath!: string | null;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date, { nullable: true }) completedAt!: Date | null;
}

export const ServiceReportJobConnection = connectionOf(ServiceReportJobType, 'ServiceReportJob');

// =============================================================================
// Sprint 6 Query Args & Mutation Inputs
// =============================================================================

@ArgsType()
export class ServiceControlTowerArgs {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/)
  @Field(() => String, { nullable: true })
  periodCode?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: true })
  applySmallCountSuppression = true;
}

@ArgsType()
export class ServiceResolutionsArgs {
  @IsOptional()
  @IsEnum(ResolutionVerificationStatus)
  @Field(() => ResolutionVerificationStatus, { nullable: true })
  verificationStatus?: ResolutionVerificationStatus | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  contractorRef?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Field(() => String, { nullable: true })
  search?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class ServiceRepeatFailuresArgs {
  @IsOptional()
  @IsEnum(RepeatFailureStatus)
  @Field(() => RepeatFailureStatus, { nullable: true })
  status?: RepeatFailureStatus | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  ward?: string | null;

  @IsOptional()
  @IsEnum(ServiceDomain)
  @Field(() => ServiceDomain, { nullable: true })
  serviceDomain?: ServiceDomain | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class ServicePerformanceRollupsArgs {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/)
  @Field(() => String, { nullable: true })
  periodCode?: string | null;

  @IsOptional()
  @IsIn(['municipality', 'region', 'ward', 'department', 'contractor', 'service_category'])
  @Field(() => String, { nullable: true })
  scopeType?: 'municipality' | 'region' | 'ward' | 'department' | 'contractor' | 'service_category' | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class ServiceCitizenFeedbackArgs {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  ward?: string | null;

  @IsOptional()
  @IsEnum(CitizenFeedbackChannel)
  @Field(() => CitizenFeedbackChannel, { nullable: true })
  channel?: CitizenFeedbackChannel | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Field(() => Int, { defaultValue: 100 })
  limit = 100;
}

@ArgsType()
export class ServiceReportsArgs extends PageArgs {
  @IsOptional()
  @IsEnum(ExportJobStatus)
  @Field(() => ExportJobStatus, { nullable: true })
  status?: ExportJobStatus | null;
}

@InputType('RecordServiceResolutionInput')
export class RecordServiceResolutionInput {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  resolutionRef!: string;

  @IsUUID()
  @Field(() => ID)
  serviceRequestId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  workOrderId?: string | null;

  @IsString()
  @MaxLength(40)
  @Field(() => String)
  reportedResolutionAt!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  @Field(() => String)
  reportedSummary!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  contractorRef?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Field(() => String, { nullable: true })
  contractorName?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('AttachServiceCompletionEvidenceInput')
export class AttachServiceCompletionEvidenceInput {
  @IsUUID()
  @Field(() => ID)
  serviceResolutionId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  workOrderId?: string | null;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  documentId?: string | null;

  @IsEnum(CompletionEvidenceType)
  @Field(() => CompletionEvidenceType)
  evidenceType!: CompletionEvidenceType;

  @IsString()
  @MinLength(2)
  @MaxLength(240)
  @Field(() => String)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Field(() => String, { nullable: true })
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Field(() => String, { nullable: true })
  externalReference?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-f]{64}$/i)
  @Field(() => String, { nullable: true })
  evidenceSha256?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  capturedAt?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  @Field(() => Float, { nullable: true })
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  @Field(() => Float, { nullable: true })
  longitude?: number | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('ReviewServiceCompletionEvidenceInput')
export class ReviewServiceCompletionEvidenceInput {
  @IsUUID()
  @Field(() => ID)
  evidenceId!: string;

  @IsIn(['accepted', 'rejected'])
  @Field(() => EvidenceReviewStatus)
  reviewStatus!: 'accepted' | 'rejected';

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  @Field(() => String)
  reviewNote!: string;
}

@InputType('VerifyServiceResolutionInput')
export class VerifyServiceResolutionInput {
  @IsUUID()
  @Field(() => ID)
  resolutionId!: string;

  @IsInt()
  @Min(1)
  @Field(() => Int)
  expectedVersion!: number;

  @IsIn(['verified', 'rejected_insufficient_evidence', 'reopened_after_verification'])
  @Field(() => ResolutionVerificationStatus)
  targetStatus!: 'verified' | 'rejected_insufficient_evidence' | 'reopened_after_verification';

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  @Field(() => String)
  verificationNote!: string;
}

@InputType('UpdateServiceRepeatFailureStatusInput')
export class UpdateServiceRepeatFailureStatusInput {
  @IsUUID()
  @Field(() => ID)
  repeatFailureId!: string;

  @IsInt()
  @Min(1)
  @Field(() => Int)
  expectedVersion!: number;

  @IsEnum(RepeatFailureStatus)
  @Field(() => RepeatFailureStatus)
  status!: RepeatFailureStatus;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  @Field(() => String)
  reviewNote!: string;
}

@InputType('ComputeServicePerformanceRollupsInput')
export class ComputeServicePerformanceRollupsInput {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/)
  @Field(() => String, { nullable: true })
  periodCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Field(() => String, { nullable: true })
  asOf?: string | null;
}

@InputType('RecordServiceCitizenFeedbackInput')
export class RecordServiceCitizenFeedbackInput {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Field(() => String)
  feedbackRef!: string;

  @IsUUID()
  @Field(() => ID)
  serviceRequestId!: string;

  @IsOptional()
  @IsUUID()
  @Field(() => ID, { nullable: true })
  serviceResolutionId?: string | null;

  @IsEnum(CitizenFeedbackChannel)
  @Field(() => CitizenFeedbackChannel)
  channel!: CitizenFeedbackChannel;

  @IsInt()
  @Min(1)
  @Max(5)
  @Field(() => Int)
  rating!: number;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { nullable: true })
  resolutionConfirmedByCitizen?: boolean | null;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  @Field(() => String, { nullable: true })
  commentRedacted?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Field(() => String, { nullable: true })
  ward?: string | null;

  @IsOptional()
  @IsBoolean()
  @Field(() => Boolean, { defaultValue: false })
  isSynthetic = false;
}

@InputType('RequestServiceReportInput')
export class RequestServiceReportInput {
  @IsEnum(ServiceReportDataset)
  @Field(() => ServiceReportDataset)
  dataset!: ServiceReportDataset;

  @IsEnum(ExportFormat)
  @Field(() => ExportFormat)
  format!: ExportFormat;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}$/)
  @Field(() => String, { nullable: true })
  periodCode?: string | null;
}
