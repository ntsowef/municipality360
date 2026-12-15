import { Module } from '@nestjs/common';

import { TenancyModule } from '../tenancy/tenancy.module.js';
import { AccessResolver } from './access.resolver.js';
import { AccessService } from './access.service.js';

@Module({
  imports: [TenancyModule],
  providers: [AccessService, AccessResolver],
  exports: [AccessService],
})
export class AccessModule {}
