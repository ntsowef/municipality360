import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { JobExecutionStatus } from '@m360/database';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

export enum DeadLetterQueue {
  domain_events = 'domain-events',
  notifications = 'notifications',
  platform = 'platform',
}

registerEnumType(DeadLetterQueue, {
  name: 'DeadLetterQueue',
  description: 'BullMQ queue whose failed set (dead letters) is inspected or replayed.',
});

registerEnumType(JobExecutionStatus, {
  name: 'JobExecutionStatus',
  description: 'Execution lifecycle state of a recorded background worker job.',
});

@ObjectType('DeadLetterJob', { description: 'Failed BullMQ job belonging to the active tenant (MSG-4).' })
export class DeadLetterJobType {
  @Field(() => ID) id!: string;
  @Field(() => DeadLetterQueue) queue!: DeadLetterQueue;
  @Field() name!: string;
  @Field(() => Int) attemptsMade!: number;
  @Field(() => String, { nullable: true }) failedReason!: string | null;
  @Field(() => Date, { nullable: true }) failedAt!: Date | null;
}

@ObjectType('DeadLetterJobEdge')
export class DeadLetterJobEdge {
  @Field() cursor!: string;
  @Field(() => DeadLetterJobType) node!: DeadLetterJobType;
}

@ObjectType('DeadLetterJobConnection')
export class DeadLetterJobConnection {
  @Field(() => [DeadLetterJobEdge]) edges!: DeadLetterJobEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class DeadLetterListArgs {
  @Field(() => DeadLetterQueue, { defaultValue: DeadLetterQueue.domain_events })
  @IsEnum(DeadLetterQueue)
  queue: DeadLetterQueue = DeadLetterQueue.domain_events;

  @Field(() => Int, { defaultValue: 20, description: 'Page size, 1 to 100.' })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;
}

@InputType('ReplayDeadLetterInput')
export class ReplayDeadLetterInput {
  @Field(() => DeadLetterQueue)
  @IsEnum(DeadLetterQueue)
  queue!: DeadLetterQueue;

  @Field(() => ID)
  @IsString()
  @MaxLength(200)
  jobId!: string;
}

@ObjectType('ReplayDeadLetterResult')
export class ReplayDeadLetterResultType {
  @Field(() => ID) jobId!: string;
  @Field(() => DeadLetterQueue) queue!: DeadLetterQueue;
  @Field() replayed!: boolean;
}

@ObjectType('JobExecutionRecord', {
  description: 'Tenant-scoped background worker job execution history entry (forced RLS).',
})
export class JobExecutionRecordType {
  @Field(() => ID) id!: string;
  @Field() queueName!: string;
  @Field() jobId!: string;
  @Field() jobName!: string;
  @Field(() => JobExecutionStatus) status!: JobExecutionStatus;
  @Field(() => Int) attempts!: number;
  @Field() startedAt!: Date;
  @Field(() => Date, { nullable: true }) finishedAt!: Date | null;
  @Field(() => Int, { nullable: true }) durationMs!: number | null;
  @Field(() => String, { nullable: true }) errorSummary!: string | null;
  @Field() correlationId!: string;
}

@ObjectType('JobExecutionEdge')
export class JobExecutionEdge {
  @Field() cursor!: string;
  @Field(() => JobExecutionRecordType) node!: JobExecutionRecordType;
}

@ObjectType('JobExecutionConnection')
export class JobExecutionConnection {
  @Field(() => [JobExecutionEdge]) edges!: JobExecutionEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class JobExecutionListArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  queueName?: string | null;

  @Field(() => JobExecutionStatus, { nullable: true })
  @IsOptional()
  @IsEnum(JobExecutionStatus)
  status?: JobExecutionStatus | null;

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
