import { Inject } from '@nestjs/common';
import { Field, ObjectType, Query, Resolver } from '@nestjs/graphql';

import { API_CONFIG, type ApiConfig } from '../../config/api-config.js';
import { Public } from '../identity/decorators.js';

@ObjectType('PlatformInfo')
export class PlatformInfoType {
  @Field() name!: string;
  @Field({ description: 'Deployment environment, e.g. local, demo, pilot.' }) environment!: string;
  @Field() apiVersion!: string;
  @Field({ description: 'Current server time (UTC). Display in Africa/Johannesburg.' }) serverTime!: Date;
  @Field({ description: 'Shown so no screen implies government endorsement (AGENTS.md C10).' })
  disclaimer!: string;
}

@Public()
@Resolver(() => PlatformInfoType)
export class PlatformResolver {
  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  @Query(() => PlatformInfoType, { description: 'Public platform metadata. No tenant data.' })
  platformInfo(): PlatformInfoType {
    return {
      name: 'Municipal360',
      environment: this.config.environment,
      apiVersion: 'v1',
      serverTime: new Date(),
      disclaimer:
        'Municipal360 is not endorsed or certified by National Treasury, the Auditor-General or any other government body.',
    };
  }
}
