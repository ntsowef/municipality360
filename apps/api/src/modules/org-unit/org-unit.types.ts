import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { OrgUnitKind, OrgUnitMembershipRole } from '@m360/database';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

registerEnumType(OrgUnitKind, {
  name: 'OrgUnitKind',
  description:
    'Organisational unit kind inside a municipality (municipal_entity, directorate, department, business_unit, team, depot).',
});

registerEnumType(OrgUnitMembershipRole, {
  name: 'OrgUnitMembershipRole',
  description: 'Role held by a user inside a team or organisational unit (member or lead).',
});

@ObjectType('OrgUnit', {
  description: 'Tenant-scoped municipal organisational unit (protected by forced RLS).',
})
export class OrgUnitType {
  @Field(() => ID) id!: string;
  @Field(() => ID, { nullable: true }) parentId!: string | null;
  @Field(() => OrgUnitKind) kind!: OrgUnitKind;
  @Field() code!: string;
  @Field() name!: string;
  @Field({ description: 'Effective start date (YYYY-MM-DD).' }) validFrom!: string;
  @Field(() => String, { nullable: true, description: 'Optional effective end date (YYYY-MM-DD).' })
  validTo!: string | null;
  @Field({ description: 'True for synthetic demonstration data only (AGENTS.md C7).' }) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('OrgUnitEdge')
export class OrgUnitEdge {
  @Field() cursor!: string;
  @Field(() => OrgUnitType) node!: OrgUnitType;
}

@ObjectType('OrgUnitConnection')
export class OrgUnitConnection {
  @Field(() => [OrgUnitEdge]) edges!: OrgUnitEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class OrgUnitListArgs {
  @Field(() => OrgUnitKind, { nullable: true })
  @IsOptional()
  @IsEnum(OrgUnitKind)
  kind?: OrgUnitKind | null;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  includeRetired = false;

  @Field(() => Int, { defaultValue: 20, description: 'Page size, 1 to 100.' })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;

  @Field(() => String, { nullable: true, description: 'Opaque cursor from pageInfo.endCursor.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}

/** Input for creating an organisational unit. Tenant ownership always comes from the validated context, never input. */
@InputType('CreateOrgUnitInput')
export class CreateOrgUnitInput {
  @Field()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/, {
    message: 'code must be 1–50 alphanumeric characters, dots, underscores or hyphens',
  })
  code!: string;

  @Field()
  @IsString()
  @MaxLength(200)
  name!: string;

  @Field(() => OrgUnitKind)
  @IsEnum(OrgUnitKind)
  kind!: OrgUnitKind;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @Field({ nullable: true, description: 'Effective start date (YYYY-MM-DD). Defaults to today (UTC).' })
  @IsOptional()
  @IsISO8601({ strict: true })
  validFrom?: string;
}

@InputType('UpdateOrgUnitInput')
export class UpdateOrgUnitInput {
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
  @MaxLength(200)
  name?: string;

  @Field(() => OrgUnitKind, { nullable: true })
  @IsOptional()
  @IsEnum(OrgUnitKind)
  kind?: OrgUnitKind;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

@InputType('RetireOrgUnitInput')
export class RetireOrgUnitInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field({ nullable: true, description: 'Retirement date (YYYY-MM-DD). Defaults to today (UTC).' })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string;
}

@ObjectType('OrgUnitMember', {
  description: 'User membership inside a team, business unit, or department (forced RLS).',
})
export class OrgUnitMemberType {
  @Field(() => ID) id!: string;
  @Field(() => ID) orgUnitId!: string;
  @Field(() => ID) userId!: string;
  @Field() oidcSubject!: string;
  @Field() displayName!: string;
  @Field(() => OrgUnitMembershipRole) membershipRole!: OrgUnitMembershipRole;
  @Field() validFrom!: string;
  @Field(() => String, { nullable: true }) validTo!: string | null;
}

@ObjectType('OrgUnitMemberEdge')
export class OrgUnitMemberEdge {
  @Field() cursor!: string;
  @Field(() => OrgUnitMemberType) node!: OrgUnitMemberType;
}

@ObjectType('OrgUnitMemberConnection')
export class OrgUnitMemberConnection {
  @Field(() => [OrgUnitMemberEdge]) edges!: OrgUnitMemberEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class OrgUnitMembersArgs {
  @Field(() => ID)
  @IsUUID()
  orgUnitId!: string;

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

@InputType('AddOrgUnitMemberInput')
export class AddOrgUnitMemberInput {
  @Field(() => ID)
  @IsUUID()
  orgUnitId!: string;

  @Field(() => ID)
  @IsUUID()
  userId!: string;

  @Field(() => OrgUnitMembershipRole, { defaultValue: OrgUnitMembershipRole.member })
  @IsEnum(OrgUnitMembershipRole)
  membershipRole: OrgUnitMembershipRole = OrgUnitMembershipRole.member;

  @Field({ nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true })
  validFrom?: string;
}

@InputType('RemoveOrgUnitMemberInput')
export class RemoveOrgUnitMemberInput {
  @Field(() => ID)
  @IsUUID()
  orgUnitId!: string;

  @Field(() => ID)
  @IsUUID()
  userId!: string;
}
