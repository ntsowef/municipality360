import { Field, ObjectType } from '@nestjs/graphql';

/** Every value derived from an external source says where it came from and when (AGENTS.md C6). */
@ObjectType('SourceAttribution')
export class SourceAttributionType {
  @Field({ description: 'URL of the published source.' }) url!: string;
  @Field({ description: 'When Municipal360 retrieved the source (UTC).' }) retrievedAt!: Date;
  @Field({ description: 'Periodic published data, never live operational data.' }) isRealTime!: boolean;
}
