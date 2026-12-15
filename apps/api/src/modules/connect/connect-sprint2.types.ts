import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  AssetOperationalStatus,
  CanonicalEntityType,
  CanonicalPriority,
  DataQualityDimension,
  MappingVersionStatus,
  SchemaCompatibilityMode,
  SchemaVersionStatus,
  ServiceRequestStatus,
  TenantRejectedRecordStatus,
  ValidationClassification,
  ValidationSeverity,
  WorkOrderStatus,
} from '@m360/database';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(SchemaCompatibilityMode, {
  name: 'SchemaCompatibilityMode',
  description: 'Schema evolution compatibility contract enforced prior to version activation.',
});
registerEnumType(SchemaVersionStatus, {
  name: 'SchemaVersionStatus',
  description: 'Lifecycle status of a source schema or schema version.',
});
registerEnumType(MappingVersionStatus, {
  name: 'MappingVersionStatus',
  description: 'Lifecycle status of a declarative data mapping definition or version.',
});
registerEnumType(CanonicalEntityType, {
  name: 'CanonicalEntityType',
  description: 'Canonical Municipal360 Silver entity type (Phase 3 Sprint 2 + Phase 4-7 extension slots).',
});
registerEnumType(CanonicalPriority, {
  name: 'CanonicalPriority',
  description: 'Normalised operational priority across canonical municipal records.',
});
registerEnumType(ServiceRequestStatus, {
  name: 'ServiceRequestStatus',
  description: 'Normalised lifecycle status of a canonical municipal service request.',
});
registerEnumType(WorkOrderStatus, {
  name: 'WorkOrderStatus',
  description: 'Normalised lifecycle status of a canonical municipal work order.',
});
registerEnumType(AssetOperationalStatus, {
  name: 'AssetOperationalStatus',
  description: 'Operational condition/status of a canonical municipal asset reference.',
});
registerEnumType(DataQualityDimension, {
  name: 'DataQualityDimension',
  description:
    'Eight operational data quality dimensions evaluated by the Data Quality Engine (Phase 3 §14).',
});
registerEnumType(ValidationSeverity, {
  name: 'ValidationSeverity',
  description: 'Severity level of a data quality validation rule.',
});
registerEnumType(ValidationClassification, {
  name: 'ValidationClassification',
  description: 'Data quality disposition classification for an evaluated record.',
});
registerEnumType(TenantRejectedRecordStatus, {
  name: 'TenantRejectedRecordStatus',
  description: 'Remediation workflow status of a quarantined or rejected record.',
});

// ===========================================================================
// Schema Registry Types
// ===========================================================================

@ObjectType('SchemaVersion')
export class SchemaVersionType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sourceSchemaId!: string;

  @Field(() => Int)
  versionNumber!: number;

  @Field()
  schemaHash!: string;

  @Field(() => GraphQLJSON)
  fieldsJson!: unknown;

  @Field(() => SchemaCompatibilityMode)
  compatibilityMode!: SchemaCompatibilityMode;

  @Field(() => GraphQLJSON, { nullable: true })
  compatibilityReportJson!: unknown;

  @Field(() => SchemaVersionStatus)
  status!: SchemaVersionStatus;

  @Field(() => Date)
  effectiveFrom!: Date;

  @Field(() => Date, { nullable: true })
  effectiveTo!: Date | null;

  @Field()
  createdBy!: string;

  @Field(() => String, { nullable: true })
  activatedBy!: string | null;

  @Field(() => Date, { nullable: true })
  activatedAt!: Date | null;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('SourceSchema')
export class SourceSchemaType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field()
  sourceSystemCode!: string;

  @Field()
  sourceSystemName!: string;

  @Field()
  code!: string;

  @Field()
  entityName!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => Int)
  activeVersionNumber!: number;

  @Field(() => SchemaVersionStatus)
  status!: SchemaVersionStatus;

  @Field()
  isSynthetic!: boolean;

  @Field(() => [SchemaVersionType])
  versions!: SchemaVersionType[];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('SourceSchemaConnection')
export class SourceSchemaConnection extends connectionOf(SourceSchemaType, 'SourceSchema') {}

@ArgsType()
export class SourceSchemasArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSystemId?: string;

  @Field(() => SchemaVersionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(SchemaVersionStatus)
  status?: SchemaVersionStatus;
}

@InputType()
export class CreateSourceSchemaInput {
  @Field(() => ID)
  @IsUUID()
  sourceSystemId!: string;

  @Field()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{1,62}$/)
  code!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  entityName!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @Field(() => [GraphQLJSON])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  fieldsJson!: Record<string, unknown>[];

  @Field(() => SchemaCompatibilityMode, { defaultValue: SchemaCompatibilityMode.backward })
  @IsOptional()
  @IsEnum(SchemaCompatibilityMode)
  compatibilityMode?: SchemaCompatibilityMode;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string | null;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  activateImmediately?: boolean;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class CreateSchemaVersionInput {
  @Field(() => ID)
  @IsUUID()
  sourceSchemaId!: string;

  @Field(() => [GraphQLJSON])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  fieldsJson!: Record<string, unknown>[];

  @Field(() => SchemaCompatibilityMode, { defaultValue: SchemaCompatibilityMode.backward })
  @IsOptional()
  @IsEnum(SchemaCompatibilityMode)
  compatibilityMode?: SchemaCompatibilityMode;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string | null;
}

@InputType()
export class ActivateSchemaVersionInput {
  @Field(() => ID)
  @IsUUID()
  schemaVersionId!: string;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  allowBreakingOverride?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  overrideReason?: string | null;
}

// ===========================================================================
// Declarative Data Mapping Engine Types
// ===========================================================================

@ObjectType('FieldMapping')
export class FieldMappingType {
  @Field(() => ID)
  id!: string;

  @Field(() => Int)
  sortOrder!: number;

  @Field(() => String, { nullable: true })
  sourcePath!: string | null;

  @Field()
  targetField!: string;

  @Field()
  targetType!: string;

  @Field()
  required!: boolean;

  @Field(() => String, { nullable: true })
  sourceTimezone!: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  defaultValueJson!: unknown;

  @Field()
  allowDefault!: boolean;

  @Field(() => GraphQLJSON, { nullable: true })
  transformJson!: unknown;

  @Field(() => String, { nullable: true })
  lookupDomain!: string | null;

  @Field(() => String, { nullable: true })
  valueMapField!: string | null;
}

@ObjectType('ValueMapping')
export class ValueMappingType {
  @Field(() => ID)
  id!: string;

  @Field()
  fieldName!: string;

  @Field()
  sourceValue!: string;

  @Field()
  targetValue!: string;

  @Field()
  isDefault!: boolean;
}

@ObjectType('MappingVersion')
export class MappingVersionType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  mappingDefinitionId!: string;

  @Field(() => Int)
  versionNumber!: number;

  @Field(() => ID, { nullable: true })
  sourceSchemaVersionId!: string | null;

  @Field(() => GraphQLJSON)
  configJson!: unknown;

  @Field()
  configSha256!: string;

  @Field(() => MappingVersionStatus)
  status!: MappingVersionStatus;

  @Field()
  createdBy!: string;

  @Field(() => String, { nullable: true })
  approvedBy!: string | null;

  @Field(() => Date, { nullable: true })
  approvedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  activatedAt!: Date | null;

  @Field(() => [FieldMappingType])
  fieldMappings!: FieldMappingType[];

  @Field(() => [ValueMappingType])
  valueMappings!: ValueMappingType[];

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('MappingDefinition')
export class MappingDefinitionType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field()
  sourceSystemCode!: string;

  @Field()
  sourceSystemName!: string;

  @Field(() => ID, { nullable: true })
  sourceSchemaId!: string | null;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field(() => CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => Int)
  activeVersionNumber!: number;

  @Field(() => MappingVersionStatus)
  status!: MappingVersionStatus;

  @Field()
  isSynthetic!: boolean;

  @Field(() => [MappingVersionType])
  versions!: MappingVersionType[];

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('MappingDefinitionConnection')
export class MappingDefinitionConnection extends connectionOf(MappingDefinitionType, 'MappingDefinition') {}

@ObjectType('MappingPreviewIssue')
export class MappingPreviewIssueType {
  @Field()
  targetField!: string;

  @Field()
  code!: string;

  @Field()
  message!: string;

  @Field()
  severity!: string;
}

@ObjectType('MappingPreviewRow')
export class MappingPreviewRowType {
  @Field(() => Int)
  recordIndex!: number;

  @Field()
  ok!: boolean;

  @Field(() => GraphQLJSON)
  mappedRecord!: unknown;

  @Field(() => [MappingPreviewIssueType])
  errors!: MappingPreviewIssueType[];

  @Field(() => [MappingPreviewIssueType])
  warnings!: MappingPreviewIssueType[];
}

@ObjectType('MappingPreviewResult')
export class MappingPreviewResultType {
  @Field(() => CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field()
  configValid!: boolean;

  @Field(() => [String])
  configIssues!: string[];

  @Field(() => Int)
  totalRecords!: number;

  @Field(() => Int)
  succeededCount!: number;

  @Field(() => Int)
  failedCount!: number;

  @Field(() => Int)
  warningCount!: number;

  @Field(() => [MappingPreviewRowType])
  rows!: MappingPreviewRowType[];
}

@ArgsType()
export class MappingDefinitionsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSystemId?: string;

  @Field(() => CanonicalEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(CanonicalEntityType)
  targetEntity?: CanonicalEntityType;

  @Field(() => MappingVersionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(MappingVersionStatus)
  status?: MappingVersionStatus;
}

@InputType()
export class CreateMappingDefinitionInput {
  @Field(() => ID)
  @IsUUID()
  sourceSystemId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSchemaId?: string | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSchemaVersionId?: string | null;

  @Field()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{1,62}$/)
  code!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @Field(() => CanonicalEntityType)
  @IsEnum(CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @Field(() => GraphQLJSON)
  @IsObject()
  configJson!: Record<string, unknown>;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  activateImmediately?: boolean;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@InputType()
export class CreateMappingVersionInput {
  @Field(() => ID)
  @IsUUID()
  mappingDefinitionId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  sourceSchemaVersionId?: string | null;

  @Field(() => GraphQLJSON)
  @IsObject()
  configJson!: Record<string, unknown>;
}

@InputType()
export class MappingPreviewInput {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  mappingVersionId?: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  @IsObject()
  configJson?: Record<string, unknown> | null;

  @Field(() => [GraphQLJSON])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  sampleRecords!: Record<string, unknown>[];
}

@InputType()
export class ActivateMappingVersionInput {
  @Field(() => ID)
  @IsUUID()
  mappingVersionId!: string;
}

// ===========================================================================
// Data Quality Engine & Rejected Records Types
// ===========================================================================

@ObjectType('ValidationRuleVersion')
export class ValidationRuleVersionType {
  @Field(() => ID)
  id!: string;

  @Field(() => Int)
  versionNumber!: number;

  @Field(() => GraphQLJSON)
  definitionJson!: unknown;

  @Field()
  definitionSha256!: string;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('ValidationRule')
export class ValidationRuleType {
  @Field(() => ID)
  id!: string;

  @Field()
  code!: string;

  @Field()
  name!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field(() => DataQualityDimension)
  dimension!: DataQualityDimension;

  @Field(() => ValidationSeverity)
  severity!: ValidationSeverity;

  @Field(() => ValidationClassification)
  failureOutcome!: ValidationClassification;

  @Field()
  isActive!: boolean;

  @Field(() => Int)
  version!: number;

  @Field()
  isSynthetic!: boolean;

  @Field(() => [ValidationRuleVersionType])
  versions!: ValidationRuleVersionType[];

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('ValidationRuleConnection')
export class ValidationRuleConnection extends connectionOf(ValidationRuleType, 'ValidationRule') {}

@ObjectType('QualityReport')
export class QualityReportType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID, { nullable: true })
  syncExecutionId!: string | null;

  @Field(() => ID, { nullable: true })
  connectorId!: string | null;

  @Field(() => CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field(() => Int)
  totalRecords!: number;

  @Field(() => Int)
  validCount!: number;

  @Field(() => Int)
  validWithWarningsCount!: number;

  @Field(() => Int)
  rejectedCount!: number;

  @Field(() => Int)
  quarantinedCount!: number;

  @Field(() => Int)
  pendingVerificationCount!: number;

  @Field(() => String, { nullable: true })
  completenessScore!: string | null;

  @Field(() => String, { nullable: true })
  validityScore!: string | null;

  @Field(() => String, { nullable: true })
  consistencyScore!: string | null;

  @Field(() => String, { nullable: true })
  uniquenessScore!: string | null;

  @Field(() => String, { nullable: true })
  timelinessScore!: string | null;

  @Field(() => String, { nullable: true })
  referentialIntegrityScore!: string | null;

  @Field(() => String, { nullable: true })
  geographicValidityScore!: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      'Explicitly null unless an authoritative external reference verified record accuracy (Phase 3 §14).',
  })
  accuracyScore!: string | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  generatedAt!: Date;
}

@ObjectType('DataQualitySummary')
export class DataQualitySummaryType {
  @Field(() => Int)
  totalReports!: number;

  @Field(() => Int)
  totalRecordsEvaluated!: number;

  @Field(() => Int)
  validCount!: number;

  @Field(() => Int)
  validWithWarningsCount!: number;

  @Field(() => Int)
  rejectedCount!: number;

  @Field(() => Int)
  quarantinedCount!: number;

  @Field(() => Int)
  pendingVerificationCount!: number;

  @Field(() => Int)
  openRejectedRecords!: number;

  @Field(() => String, { nullable: true })
  completenessScore!: string | null;

  @Field(() => String, { nullable: true })
  validityScore!: string | null;

  @Field(() => String, { nullable: true })
  consistencyScore!: string | null;

  @Field(() => String, { nullable: true })
  uniquenessScore!: string | null;

  @Field(() => String, { nullable: true })
  timelinessScore!: string | null;

  @Field(() => String, { nullable: true })
  referentialIntegrityScore!: string | null;

  @Field(() => String, { nullable: true })
  geographicValidityScore!: string | null;

  @Field(() => String, {
    nullable: true,
    description: 'Explicitly null when no authoritative reference exists (Phase 3 §14).',
  })
  accuracyScore!: string | null;

  @Field(() => [QualityReportType])
  recentReports!: QualityReportType[];
}

@ObjectType('ValidationResultRecord')
export class ValidationResultType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID, { nullable: true })
  syncExecutionId!: string | null;

  @Field(() => ID, { nullable: true })
  validationRuleVersionId!: string | null;

  @Field(() => CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field()
  sourceRecordRef!: string;

  @Field(() => DataQualityDimension)
  dimension!: DataQualityDimension;

  @Field(() => ValidationClassification)
  classification!: ValidationClassification;

  @Field()
  passed!: boolean;

  @Field()
  ruleCode!: string;

  @Field()
  message!: string;

  @Field(() => GraphQLJSON, { nullable: true })
  evidenceJson!: unknown;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  evaluatedAt!: Date;
}

@ObjectType('ValidationResultConnection')
export class ValidationResultConnection extends connectionOf(ValidationResultType, 'ValidationResult') {}

@ObjectType('TenantRejectedRecord')
export class RejectedRecordType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID, { nullable: true })
  syncExecutionId!: string | null;

  @Field(() => ID, { nullable: true })
  connectorId!: string | null;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field(() => CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field()
  sourceRecordRef!: string;

  @Field(() => ValidationClassification)
  classification!: ValidationClassification;

  @Field(() => [String])
  reasonCodes!: string[];

  @Field(() => GraphQLJSON)
  validationEvidenceJson!: unknown;

  @Field(() => GraphQLJSON)
  rawPayloadJson!: unknown;

  @Field(() => GraphQLJSON, { nullable: true })
  correctedPayloadJson!: unknown;

  @Field(() => String, { nullable: true })
  bronzeStorageKey!: string | null;

  @Field(() => TenantRejectedRecordStatus)
  status!: TenantRejectedRecordStatus;

  @Field(() => Int)
  attemptCount!: number;

  @Field(() => ID, { nullable: true })
  reprocessedCanonicalId!: string | null;

  @Field(() => String, { nullable: true })
  reprocessedBy!: string | null;

  @Field(() => Date, { nullable: true })
  reprocessedAt!: Date | null;

  @Field(() => String, { nullable: true })
  dismissedReason!: string | null;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Date)
  createdAt!: Date;
}

@ObjectType('RejectedRecordConnection')
export class RejectedRecordConnection extends connectionOf(RejectedRecordType, 'RejectedRecord') {}

@ObjectType('ReprocessRejectedRecordResult')
export class ReprocessRejectedRecordResultType {
  @Field()
  succeeded!: boolean;

  @Field(() => ID, { nullable: true })
  canonicalEntityId!: string | null;

  @Field(() => RejectedRecordType)
  record!: RejectedRecordType;

  @Field(() => [String])
  diagnostics!: string[];
}

@ArgsType()
export class ValidationRulesArgs extends PageArgs {
  @Field(() => CanonicalEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(CanonicalEntityType)
  targetEntity?: CanonicalEntityType;

  @Field(() => DataQualityDimension, { nullable: true })
  @IsOptional()
  @IsEnum(DataQualityDimension)
  dimension?: DataQualityDimension;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@InputType()
export class CreateValidationRuleInput {
  @Field()
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9._-]{1,62}$/i)
  code!: string;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @Field(() => CanonicalEntityType)
  @IsEnum(CanonicalEntityType)
  targetEntity!: CanonicalEntityType;

  @Field(() => DataQualityDimension)
  @IsEnum(DataQualityDimension)
  dimension!: DataQualityDimension;

  @Field(() => ValidationSeverity, { defaultValue: ValidationSeverity.error })
  @IsOptional()
  @IsEnum(ValidationSeverity)
  severity?: ValidationSeverity;

  @Field(() => ValidationClassification, { defaultValue: ValidationClassification.quarantined })
  @IsOptional()
  @IsEnum(ValidationClassification)
  failureOutcome?: ValidationClassification;

  @Field(() => GraphQLJSON)
  @IsObject()
  definitionJson!: Record<string, unknown>;

  @Field({ defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic?: boolean;
}

@ArgsType()
export class DataQualitySummaryArgs {
  @Field(() => CanonicalEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(CanonicalEntityType)
  targetEntity?: CanonicalEntityType;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  connectorId?: string;
}

@ArgsType()
export class ValidationResultsArgs extends PageArgs {
  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  syncExecutionId?: string;

  @Field(() => CanonicalEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(CanonicalEntityType)
  targetEntity?: CanonicalEntityType;

  @Field(() => DataQualityDimension, { nullable: true })
  @IsOptional()
  @IsEnum(DataQualityDimension)
  dimension?: DataQualityDimension;

  @Field(() => ValidationClassification, { nullable: true })
  @IsOptional()
  @IsEnum(ValidationClassification)
  classification?: ValidationClassification;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  passed?: boolean;
}

@ArgsType()
export class RejectedRecordsArgs extends PageArgs {
  @Field(() => TenantRejectedRecordStatus, { nullable: true })
  @IsOptional()
  @IsEnum(TenantRejectedRecordStatus)
  status?: TenantRejectedRecordStatus;

  @Field(() => ValidationClassification, { nullable: true })
  @IsOptional()
  @IsEnum(ValidationClassification)
  classification?: ValidationClassification;

  @Field(() => CanonicalEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(CanonicalEntityType)
  targetEntity?: CanonicalEntityType;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  connectorId?: string;
}

@InputType()
export class ReprocessRejectedRecordInput {
  @Field(() => ID)
  @IsUUID()
  rejectedRecordId!: string;

  @Field(() => GraphQLJSON)
  @IsObject()
  correctedPayloadJson!: Record<string, unknown>;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  correctionNote?: string | null;
}

@InputType()
export class DismissRejectedRecordInput {
  @Field(() => ID)
  @IsUUID()
  rejectedRecordId!: string;

  @Field()
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

// ===========================================================================
// Canonical Silver Municipal Entity Types
// ===========================================================================

@ObjectType('CanonicalServiceRequest')
export class CanonicalServiceRequestType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field(() => ID, { nullable: true })
  orgUnitId!: string | null;

  @Field(() => String, { nullable: true })
  municipalEntity!: string | null;

  @Field(() => String, { nullable: true })
  department!: string | null;

  @Field()
  externalReference!: string;

  @Field()
  serviceCategory!: string;

  @Field(() => String, { nullable: true })
  serviceSubcategory!: string | null;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => CanonicalPriority)
  priority!: CanonicalPriority;

  @Field(() => ServiceRequestStatus)
  normalisedStatus!: ServiceRequestStatus;

  @Field(() => String, { nullable: true })
  originalSourceStatus!: string | null;

  @Field(() => Date)
  reportedAt!: Date;

  @Field(() => Date, { nullable: true })
  sourceUpdatedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  resolvedAt!: Date | null;

  @Field(() => Float, { nullable: true })
  latitude!: number | null;

  @Field(() => Float, { nullable: true })
  longitude!: number | null;

  @Field(() => String, { nullable: true })
  ward!: string | null;

  @Field(() => String, { nullable: true })
  region!: string | null;

  @Field(() => ID)
  lineageBatchId!: string;

  @Field()
  sourceRecordRef!: string;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  recordVersion!: number;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('CanonicalServiceRequestConnection')
export class CanonicalServiceRequestConnection extends connectionOf(
  CanonicalServiceRequestType,
  'CanonicalServiceRequest',
) {}

@ObjectType('CanonicalWorkOrder')
export class CanonicalWorkOrderType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field()
  externalWorkOrderRef!: string;

  @Field(() => ID, { nullable: true })
  serviceRequestId!: string | null;

  @Field(() => [String])
  relatedServiceRequestRefs!: string[];

  @Field(() => ID, { nullable: true })
  assetReferenceId!: string | null;

  @Field(() => String, { nullable: true })
  responsibleDepartment!: string | null;

  @Field(() => String, { nullable: true })
  assignedTeamRef!: string | null;

  @Field()
  workCategory!: string;

  @Field(() => CanonicalPriority)
  priority!: CanonicalPriority;

  @Field(() => WorkOrderStatus)
  normalisedStatus!: WorkOrderStatus;

  @Field(() => String, { nullable: true })
  originalSourceStatus!: string | null;

  @Field(() => Date, { nullable: true })
  scheduledAt!: Date | null;

  @Field(() => Date, { nullable: true })
  startedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  completedAt!: Date | null;

  @Field(() => Date, { nullable: true })
  sourceUpdatedAt!: Date | null;

  @Field(() => String, { nullable: true })
  resolutionSummary!: string | null;

  @Field(() => [String])
  completionEvidenceRefs!: string[];

  @Field(() => ID)
  lineageBatchId!: string;

  @Field()
  sourceRecordRef!: string;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  recordVersion!: number;

  @Field(() => Date)
  createdAt!: Date;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('CanonicalWorkOrderConnection')
export class CanonicalWorkOrderConnection extends connectionOf(
  CanonicalWorkOrderType,
  'CanonicalWorkOrder',
) {}

@ObjectType('CanonicalAssetReference')
export class CanonicalAssetReferenceType {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sourceSystemId!: string;

  @Field()
  externalAssetRef!: string;

  @Field()
  assetCategory!: string;

  @Field()
  assetName!: string;

  @Field(() => String, { nullable: true })
  locationDescription!: string | null;

  @Field(() => Float, { nullable: true })
  latitude!: number | null;

  @Field(() => Float, { nullable: true })
  longitude!: number | null;

  @Field(() => String, { nullable: true })
  ward!: string | null;

  @Field(() => String, { nullable: true })
  region!: string | null;

  @Field(() => String, { nullable: true })
  responsibleDepartment!: string | null;

  @Field(() => AssetOperationalStatus)
  operationalStatus!: AssetOperationalStatus;

  @Field(() => ID)
  lineageBatchId!: string;

  @Field()
  sourceRecordRef!: string;

  @Field()
  isSynthetic!: boolean;

  @Field(() => Int)
  recordVersion!: number;

  @Field(() => Date)
  updatedAt!: Date;
}

@ObjectType('CanonicalAssetReferenceConnection')
export class CanonicalAssetReferenceConnection extends connectionOf(
  CanonicalAssetReferenceType,
  'CanonicalAssetReference',
) {}

@ObjectType('CanonicalServiceEvent')
export class CanonicalServiceEventType {
  @Field(() => ID)
  id!: string;

  @Field(() => CanonicalEntityType)
  entityType!: CanonicalEntityType;

  @Field(() => ID)
  canonicalEntityId!: string;

  @Field()
  eventType!: string;

  @Field(() => String, { nullable: true })
  previousStatus!: string | null;

  @Field()
  newStatus!: string;

  @Field(() => Date)
  sourceEventAt!: Date;

  @Field(() => Date)
  ingestedAt!: Date;

  @Field(() => Date)
  processedAt!: Date;

  @Field()
  sourceReference!: string;

  @Field(() => Int)
  eventVersion!: number;

  @Field()
  outOfOrderIgnored!: boolean;

  @Field()
  isReopening!: boolean;

  @Field()
  isStatusReversal!: boolean;

  @Field()
  isSynthetic!: boolean;
}

@ObjectType('CanonicalServiceEventConnection')
export class CanonicalServiceEventConnection extends connectionOf(
  CanonicalServiceEventType,
  'CanonicalServiceEvent',
) {}

@ArgsType()
export class CanonicalServiceRequestsArgs extends PageArgs {
  @Field(() => ServiceRequestStatus, { nullable: true })
  @IsOptional()
  @IsEnum(ServiceRequestStatus)
  status?: ServiceRequestStatus;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceCategory?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  ward?: string;
}

@ArgsType()
export class CanonicalWorkOrdersArgs extends PageArgs {
  @Field(() => WorkOrderStatus, { nullable: true })
  @IsOptional()
  @IsEnum(WorkOrderStatus)
  status?: WorkOrderStatus;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  serviceRequestId?: string;
}

@ArgsType()
export class CanonicalAssetReferencesArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  assetCategory?: string;

  @Field(() => AssetOperationalStatus, { nullable: true })
  @IsOptional()
  @IsEnum(AssetOperationalStatus)
  operationalStatus?: AssetOperationalStatus;
}

@ArgsType()
export class CanonicalServiceEventsArgs extends PageArgs {
  @Field(() => CanonicalEntityType, { nullable: true })
  @IsOptional()
  @IsEnum(CanonicalEntityType)
  entityType?: CanonicalEntityType;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  canonicalEntityId?: string;
}

@InputType()
export class RunBronzeToSilverTransformInput {
  @Field(() => ID)
  @IsUUID()
  syncExecutionId!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  mappingVersionId?: string | null;
}

@ObjectType('BronzeToSilverRunResult')
export class BronzeToSilverRunResultType {
  @Field()
  queued!: boolean;

  @Field(() => ID)
  syncExecutionId!: string;

  @Field(() => ID)
  outboxEventId!: string;

  @Field()
  message!: string;
}
