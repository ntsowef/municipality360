import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { NotificationChannel, NotificationStatus } from '@m360/database';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';

registerEnumType(NotificationChannel, {
  name: 'NotificationChannel',
  description: 'Delivery channel for a tenant notification (in_app or email).',
});

registerEnumType(NotificationStatus, {
  name: 'NotificationStatus',
  description: 'Delivery/read status of a notification (pending, sent, failed, read).',
});

@ObjectType('Notification', {
  description: 'Tenant-scoped in-app or email notification dispatched via the transactional outbox.',
})
export class NotificationType {
  @Field(() => ID) id!: string;
  @Field() recipientSubject!: string;
  @Field(() => NotificationChannel) channel!: NotificationChannel;
  @Field() category!: string;
  @Field() title!: string;
  @Field() body!: string;
  @Field(() => NotificationStatus) status!: NotificationStatus;
  @Field(() => Date, { nullable: true }) readAt!: Date | null;
  @Field(() => Date, { nullable: true }) sentAt!: Date | null;
  @Field(() => String, { nullable: true }) failureReason!: string | null;
  @Field() correlationId!: string;
  @Field() createdAt!: Date;
}

@ObjectType('NotificationEdge')
export class NotificationEdge {
  @Field() cursor!: string;
  @Field(() => NotificationType) node!: NotificationType;
}

@ObjectType('NotificationConnection')
export class NotificationConnection {
  @Field(() => [NotificationEdge]) edges!: NotificationEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ObjectType('NotificationPreference')
export class NotificationPreferenceType {
  @Field(() => ID) id!: string;
  @Field() category!: string;
  @Field() inAppEnabled!: boolean;
  @Field() emailEnabled!: boolean;
}

@ArgsType()
export class NotificationListArgs {
  @Field(() => NotificationChannel, { nullable: true })
  @IsOptional()
  @IsEnum(NotificationChannel)
  channel?: NotificationChannel | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsBoolean()
  unreadOnly = false;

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

@InputType('SendNotificationInput')
export class SendNotificationInput {
  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  recipientSubject!: string;

  @Field(() => String, {
    nullable: true,
    description: 'Optional email destination for email channel delivery (never recorded in logs).',
  })
  @IsOptional()
  @IsEmail()
  recipientEmail?: string | null;

  @Field(() => NotificationChannel, { defaultValue: NotificationChannel.in_app })
  @IsEnum(NotificationChannel)
  channel: NotificationChannel = NotificationChannel.in_app;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  category!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(5000)
  body!: string;
}

@InputType('UpdateNotificationPreferenceInput')
export class UpdateNotificationPreferenceInput {
  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  category!: string;

  @Field(() => Boolean)
  @IsBoolean()
  inAppEnabled!: boolean;

  @Field(() => Boolean)
  @IsBoolean()
  emailEnabled!: boolean;
}
