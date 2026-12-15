import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { ConfigApprovalDecision, ConfigProvenance, ConfigVersionStatus } from '@m360/database';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';
import { GraphQLJSON } from '../../common/graphql/scalars/index.js';

registerEnumType(ConfigVersionStatus, {
  name: 'ConfigVersionStatus',
  description: 'Lifecycle state of an effective-dated configuration version (CFG-1..3).',
});

registerEnumType(ConfigApprovalDecision, {
  name: 'ConfigApprovalDecision',
  description: 'Maker-checker approval decision recorded on a configuration version (CFG-3).',
});

registerEnumType(ConfigProvenance, {
  name: 'ConfigProvenance',
  description:
    'Provenance of a configuration value (national prescribed, municipal policy, or M360 suggested).',
});

@ObjectType('ConfigSchema', {
  description: 'Registered configuration JSON Schema (Draft 2020-12 generated from Zod, CFG-1).',
})
export class ConfigSchemaType {
  @Field() schemaRef!: string;
  @Field() domain!: string;
  @Field(() => Int) version!: number;
  @Field() title!: string;
  @Field() description!: string;
  @Field(() => GraphQLJSON) jsonSchema!: Record<string, unknown>;
}

@ObjectType('ConfigSchemaEdge')
export class ConfigSchemaEdge {
  @Field() cursor!: string;
  @Field(() => ConfigSchemaType) node!: ConfigSchemaType;
}

@ObjectType('ConfigSchemaConnection')
export class ConfigSchemaConnection {
  @Field(() => [ConfigSchemaEdge]) edges!: ConfigSchemaEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('ConfigApproval', {
  description: 'Append-only maker-checker decision record for a configuration version (CFG-3).',
})
export class ConfigApprovalType {
  @Field(() => ID) id!: string;
  @Field() approverSubject!: string;
  @Field(() => ConfigApprovalDecision) decision!: ConfigApprovalDecision;
  @Field() reason!: string;
  @Field(() => Date) at!: Date;
}

@ObjectType('ConfigVersion', {
  description: 'Versioned, schema-validated, effective-dated municipal configuration document (ADR-0005).',
})
export class ConfigVersionType {
  @Field(() => ID) id!: string;
  @Field(() => ID) configItemId!: string;
  @Field() domain!: string;
  @Field() key!: string;
  @Field(() => Int) version!: number;
  @Field() schemaRef!: string;
  @Field(() => GraphQLJSON) body!: unknown;
  @Field({ description: 'SHA-256 hex digest of canonical JSON body (CFG-4).' }) bodySha256!: string;
  @Field(() => ConfigProvenance) provenance!: ConfigProvenance;
  @Field(() => String, { nullable: true }) sourceCitation!: string | null;
  @Field({ description: 'Effective start date (YYYY-MM-DD, inclusive).' }) effectiveFrom!: string;
  @Field(() => String, {
    nullable: true,
    description: 'Effective end date (YYYY-MM-DD, exclusive; null = open-ended).',
  })
  effectiveTo!: string | null;
  @Field(() => ConfigVersionStatus) status!: ConfigVersionStatus;
  @Field() createdBy!: string;
  @Field(() => String, { nullable: true }) submittedBy!: string | null;
  @Field(() => Date, { nullable: true }) submittedAt!: Date | null;
  @Field() isSynthetic!: boolean;
  @Field(() => Date) createdAt!: Date;
  @Field(() => Date) updatedAt!: Date;
  @Field(() => Int, { description: 'Optimistic concurrency token required on transitions.' })
  rowVersion!: number;
  @Field(() => [ConfigApprovalType]) approvals!: ConfigApprovalType[];
}

@ObjectType('ConfigItem', {
  description: 'Logical municipal configuration item keyed by (domain, key) with its versions.',
})
export class ConfigItemType {
  @Field(() => ID) id!: string;
  @Field() domain!: string;
  @Field() key!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => [ConfigVersionType]) versions!: ConfigVersionType[];
}

@ObjectType('ConfigItemEdge')
export class ConfigItemEdge {
  @Field() cursor!: string;
  @Field(() => ConfigItemType) node!: ConfigItemType;
}

@ObjectType('ConfigItemConnection')
export class ConfigItemConnection {
  @Field(() => [ConfigItemEdge]) edges!: ConfigItemEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('ResolvedConfiguration', {
  description:
    'Approved configuration snapshot resolved as of a business date with version and hash stamp (CFG-4).',
})
export class ResolvedConfigurationType {
  @Field(() => ID) configItemId!: string;
  @Field(() => ID) configVersionId!: string;
  @Field() domain!: string;
  @Field() key!: string;
  @Field(() => Int) version!: number;
  @Field() schemaRef!: string;
  @Field(() => GraphQLJSON) body!: unknown;
  @Field() bodySha256!: string;
  @Field(() => ConfigProvenance) provenance!: ConfigProvenance;
  @Field(() => String, { nullable: true }) sourceCitation!: string | null;
  @Field() effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field() isSynthetic!: boolean;
  @Field({ description: 'True when served from the tenant-namespaced Valkey cache.' }) fromCache!: boolean;
}

@ObjectType('ConfigDiffChange')
export class ConfigDiffChangeType {
  @Field() path!: string;
  @Field() kind!: string;
  @Field(() => GraphQLJSON, { nullable: true }) before!: unknown;
  @Field(() => GraphQLJSON, { nullable: true }) after!: unknown;
}

@ObjectType('ConfigDryRunResult', {
  description: 'Dry-run validation, structural diff, and effective-period impact preview (E5-7, CFG-5).',
})
export class ConfigDryRunResultType {
  @Field(() => ID) configVersionId!: string;
  @Field() valid!: boolean;
  @Field(() => [String]) schemaIssues!: string[];
  @Field(() => [ID]) overlappingApprovedVersionIds!: string[];
  @Field(() => ID, { nullable: true }) comparedToVersionId!: string | null;
  @Field(() => Int, { nullable: true }) comparedToVersionNumber!: number | null;
  @Field() hasChanges!: boolean;
  @Field(() => Int) addedCount!: number;
  @Field(() => Int) removedCount!: number;
  @Field(() => Int) changedCount!: number;
  @Field(() => [ConfigDiffChangeType]) changes!: ConfigDiffChangeType[];
  @Field(() => [String]) warnings!: string[];
}

@ObjectType('ConfigPackExport', {
  description:
    'Exported YAML configuration pack of approved versions with canonical SHA-256 integrity hash (CFG-6).',
})
export class ConfigPackExportType {
  @Field() packId!: string;
  @Field() title!: string;
  @Field() generatedAt!: string;
  @Field() itemsSha256!: string;
  @Field(() => Int) itemCount!: number;
  @Field() yaml!: string;
}

@ObjectType('ConfigPackImportResult', {
  description:
    'Result of importing a YAML configuration pack (creates drafts only; never auto-activates, CFG-6).',
})
export class ConfigPackImportResultType {
  @Field() packId!: string;
  @Field() itemsSha256!: string;
  @Field(() => Int) draftsCreated!: number;
  @Field(() => [ConfigVersionType]) versions!: ConfigVersionType[];
}

@ArgsType()
export class ConfigSchemaListArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  domain?: string | null;

  @Field(() => Int, { defaultValue: 20 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}

@ArgsType()
export class ConfigItemListArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  domain?: string | null;

  @Field(() => Int, { defaultValue: 20 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  after?: string | null;
}

@InputType('CreateConfigVersionInput')
export class CreateConfigVersionInput {
  @Field()
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,63}$/, { message: 'domain must be lowercase letters, digits or underscores' })
  domain!: string;

  @Field()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{1,159}$/, {
    message: 'key must be 2–160 lowercase chars, digits, dots, underscores or hyphens',
  })
  key!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @Field()
  @IsString()
  @MaxLength(120)
  schemaRef!: string;

  @Field(() => GraphQLJSON)
  @IsObject()
  body!: Record<string, unknown>;

  @Field(() => ConfigProvenance, { defaultValue: ConfigProvenance.municipal_policy })
  @IsEnum(ConfigProvenance)
  provenance: ConfigProvenance = ConfigProvenance.municipal_policy;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  sourceCitation?: string | null;

  @Field({ description: 'Effective start date (YYYY-MM-DD, inclusive).' })
  @IsISO8601({ strict: true })
  effectiveFrom!: string;

  @Field(() => String, {
    nullable: true,
    description: 'Optional effective end date (YYYY-MM-DD, exclusive).',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  effectiveTo?: string | null;
}

@InputType('SubmitConfigVersionInput')
export class SubmitConfigVersionInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedRowVersion!: number;
}

@InputType('DecideConfigVersionInput')
export class DecideConfigVersionInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedRowVersion!: number;

  @Field(() => ConfigApprovalDecision)
  @IsEnum(ConfigApprovalDecision)
  decision!: ConfigApprovalDecision;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

@InputType('RetireConfigVersionInput')
export class RetireConfigVersionInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedRowVersion!: number;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

@InputType('ImportConfigPackInput')
export class ImportConfigPackInput {
  @Field({ description: 'YAML configuration pack content. Imported as draft versions only (CFG-6).' })
  @IsString()
  @MinLength(10)
  @MaxLength(200_000)
  yaml!: string;
}

@ArgsType()
export class ExportConfigPackArgs {
  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  domains?: string[] | null;
}
