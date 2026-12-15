import { ArgsType, Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { SecurityEventCategory, SecurityEventOutcome, SecurityEventSeverity } from '@m360/database';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { GraphQLJSON } from 'graphql-scalars';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

registerEnumType(SecurityEventSeverity, {
  name: 'SecurityEventSeverity',
  description: 'Severity level for tenant security events (info, warning, critical).',
});

registerEnumType(SecurityEventCategory, {
  name: 'SecurityEventCategory',
  description:
    'Security event domain category (auth, authorisation, tenancy, pii_access, privilege, entitlement).',
});

registerEnumType(SecurityEventOutcome, {
  name: 'SecurityEventOutcome',
  description: 'Enforcement outcome of the security event (allowed, denied, failed).',
});

@ObjectType('SecurityEvent', {
  description: 'Append-only tenant security event log entry (never stores credentials or raw PII).',
})
export class SecurityEventType {
  @Field(() => ID) id!: string;
  @Field() at!: Date;
  @Field(() => SecurityEventSeverity) severity!: SecurityEventSeverity;
  @Field(() => SecurityEventCategory) category!: SecurityEventCategory;
  @Field() eventType!: string;
  @Field() actor!: string;
  @Field(() => SecurityEventOutcome) outcome!: SecurityEventOutcome;
  @Field(() => String, { nullable: true }) resource!: string | null;
  @Field() correlationId!: string;
  @Field(() => GraphQLJSON, { nullable: true }) details!: unknown;
}

@ObjectType('SecurityEventEdge')
export class SecurityEventEdge {
  @Field() cursor!: string;
  @Field(() => SecurityEventType) node!: SecurityEventType;
}

@ObjectType('SecurityEventConnection')
export class SecurityEventConnection {
  @Field(() => [SecurityEventEdge]) edges!: SecurityEventEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class SecurityEventListArgs {
  @Field(() => SecurityEventCategory, { nullable: true })
  @IsOptional()
  @IsEnum(SecurityEventCategory)
  category?: SecurityEventCategory | null;

  @Field(() => SecurityEventSeverity, { nullable: true })
  @IsOptional()
  @IsEnum(SecurityEventSeverity)
  severity?: SecurityEventSeverity | null;

  @Field(() => SecurityEventOutcome, { nullable: true })
  @IsOptional()
  @IsEnum(SecurityEventOutcome)
  outcome?: SecurityEventOutcome | null;

  @Field(() => Int, { defaultValue: 25 })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 25;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string | null;
}
