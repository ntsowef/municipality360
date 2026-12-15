import { ArgsType, Field, ID, InputType, Int, ObjectType } from '@nestjs/graphql';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

@ObjectType('AuditEvent', { description: 'Append-only, hash-chained tenant audit event (AUD-1..3).' })
export class AuditEventType {
  @Field(() => ID) id!: string;
  @Field(() => BigInt, { description: 'Monotonic per-tenant sequence number.' }) seq!: bigint;
  @Field({ description: 'Event timestamp in UTC.' }) at!: Date;
  @Field() actor!: string;
  @Field() action!: string;
  @Field() objectType!: string;
  @Field() objectId!: string;
  @Field(() => String, { nullable: true, description: 'Canonical JSON representation of the diff payload.' })
  diffJson!: string | null;
  @Field() correlationId!: string;
  @Field() prevHash!: string;
  @Field() hash!: string;
}

@ObjectType('AuditEventEdge')
export class AuditEventEdge {
  @Field() cursor!: string;
  @Field(() => AuditEventType) node!: AuditEventType;
}

@ObjectType('AuditEventConnection')
export class AuditEventConnection {
  @Field(() => [AuditEventEdge]) edges!: AuditEventEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@InputType('AuditEventFilter')
export class AuditEventFilter {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  action?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  objectType?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  actor?: string;
}

@ArgsType()
export class AuditEventListArgs {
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

  @Field(() => AuditEventFilter, { nullable: true })
  @IsOptional()
  filter?: AuditEventFilter;
}

@ObjectType('AuditChainStatus', {
  description: 'Cryptographic SHA-256 verification outcome for the tenant audit chain.',
})
export class AuditChainStatusType {
  @Field() valid!: boolean;
  @Field(() => Int) checkedCount!: number;
  @Field(() => BigInt, { nullable: true }) brokenAtSeq!: bigint | null;
  @Field(() => String, { nullable: true }) reason!: string | null;
}
