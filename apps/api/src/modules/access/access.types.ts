import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { ScopeType } from '@m360/database';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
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

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

registerEnumType(ScopeType, {
  name: 'ScopeType',
  description:
    'Scope restriction dimension on a tenant role assignment (org_unit, geo_area, module, source_system).',
});

@ObjectType('Permission', {
  description: 'Platform-defined tenant permission assignable to custom municipal roles (SECURITY §5).',
})
export class PermissionType {
  @Field() code!: string;
  @Field() action!: string;
  @Field() subject!: string;
  @Field() category!: string;
  @Field() description!: string;
  @Field() sensitive!: boolean;
}

@ObjectType('PermissionEdge')
export class PermissionEdge {
  @Field() cursor!: string;
  @Field(() => PermissionType) node!: PermissionType;
}

@ObjectType('PermissionConnection')
export class PermissionConnection {
  @Field(() => [PermissionEdge]) edges!: PermissionEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('RoleDefinition', {
  description: 'Built-in platform role or tenant-defined custom role composed from allowed permissions.',
})
export class RoleDefinitionType {
  @Field(() => ID, { nullable: true, description: 'UUID for tenant custom roles; null for built-in roles.' })
  id!: string | null;
  @Field() code!: string;
  @Field() name!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => [String]) permissions!: string[];
  @Field({ description: 'True for built-in immutable platform roles; false for tenant custom roles.' })
  isSystem!: boolean;
  @Field() isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('RoleEdge')
export class RoleEdge {
  @Field() cursor!: string;
  @Field(() => RoleDefinitionType) node!: RoleDefinitionType;
}

@ObjectType('RoleConnection')
export class RoleConnection {
  @Field(() => [RoleEdge]) edges!: RoleEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('AssignmentScopeRecord')
export class AssignmentScopeRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ScopeType) scopeType!: ScopeType;
  @Field(() => ID) refId!: string;
}

@ObjectType('RoleAssignmentRecord')
export class RoleAssignmentRecordType {
  @Field(() => ID) id!: string;
  @Field() roleCode!: string;
  @Field() validFrom!: string;
  @Field(() => String, { nullable: true }) validTo!: string | null;
  @Field(() => [AssignmentScopeRecordType]) scopes!: AssignmentScopeRecordType[];
}

@ObjectType('TenantUser', {
  description:
    'Tenant-scoped user or service-account profile with role assignments and masked identifier (IAM-3..6).',
})
export class TenantUserType {
  @Field(() => ID) id!: string;
  @Field() oidcSubject!: string;
  @Field() displayName!: string;
  @Field(() => String, {
    nullable: true,
    description: 'Masked by default per IAM-5; use unmaskUserIdentifier (audited) if holding pii:unmask.',
  })
  emailHashMasked!: string | null;
  @Field() isServiceAccount!: boolean;
  @Field() isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => [RoleAssignmentRecordType]) roleAssignments!: RoleAssignmentRecordType[];
}

@ObjectType('TenantUserEdge')
export class TenantUserEdge {
  @Field() cursor!: string;
  @Field(() => TenantUserType) node!: TenantUserType;
}

@ObjectType('TenantUserConnection')
export class TenantUserConnection {
  @Field(() => [TenantUserEdge]) edges!: TenantUserEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('UnmaskedUserIdentifier', {
  description: 'Audited unmask response for a tenant user identifier hash (IAM-5, E3-5).',
})
export class UnmaskedUserIdentifierType {
  @Field(() => ID) userId!: string;
  @Field(() => String, { nullable: true }) emailHash!: string | null;
  @Field() auditEventId!: string;
}

@ArgsType()
export class PermissionListArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string | null;

  @Field(() => Int, { defaultValue: 50 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 50;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}

@ArgsType()
export class RoleListArgs {
  @Field(() => Int, { defaultValue: 50 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 50;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}

@ArgsType()
export class TenantUserListArgs {
  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  isServiceAccount?: boolean | null;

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

@InputType('CreateRoleInput')
export class CreateRoleInput {
  @Field()
  @IsString()
  @Matches(/^[a-z][a-z0-9_-]{1,63}$/, {
    message: 'code must be 2–64 lowercase letters, digits, underscores or hyphens',
  })
  code!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @Field(() => [String])
  @IsArray()
  @IsString({ each: true })
  permissions!: string[];
}

@InputType('UpdateRoleInput')
export class UpdateRoleInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissions?: string[];
}

@InputType('CreateTenantUserInput')
export class CreateTenantUserInput {
  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  oidcSubject!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  displayName!: string;

  @Field(() => String, {
    nullable: true,
    description: 'Optional keyed SHA-256 hash of email (never raw PII).',
  })
  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/i, { message: 'emailHash must be a 64-character hex digest' })
  emailHash?: string | null;

  @Field(() => Boolean, {
    defaultValue: false,
    description: 'True for client-credentials machine service accounts bound to this tenant (E3-6).',
  })
  @IsBoolean()
  isServiceAccount = false;
}

@InputType('UpdateTenantUserInput')
export class UpdateTenantUserInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  displayName?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/i, { message: 'emailHash must be a 64-character hex digest' })
  emailHash?: string | null;
}

@InputType('AssignmentScopeInput')
export class AssignmentScopeInput {
  @Field(() => ScopeType)
  @IsEnum(ScopeType)
  scopeType!: ScopeType;

  @Field(() => ID)
  @IsUUID()
  refId!: string;
}

@InputType('AssignUserRoleInput')
export class AssignUserRoleInput {
  @Field(() => ID)
  @IsUUID()
  userId!: string;

  @Field()
  @IsString()
  @Matches(/^[a-z][a-z0-9_-]{1,63}$/)
  roleCode!: string;

  @Field({ nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validFrom?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string | null;

  @Field(() => [AssignmentScopeInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AssignmentScopeInput)
  scopes?: AssignmentScopeInput[];
}

@InputType('SetRoleAssignmentScopesInput')
export class SetRoleAssignmentScopesInput {
  @Field(() => ID)
  @IsUUID()
  assignmentId!: string;

  @Field(() => [AssignmentScopeInput])
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AssignmentScopeInput)
  scopes!: AssignmentScopeInput[];
}

@InputType('UnmaskUserIdentifierInput')
export class UnmaskUserIdentifierInput {
  @Field(() => ID)
  @IsUUID()
  userId!: string;

  @Field({ description: 'Mandatory justification recorded in the append-only audit trail (IAM-5).' })
  @IsString()
  @MinLength(5)
  @MaxLength(400)
  reason!: string;
}
