import { Global, Module } from '@nestjs/common';

import { SecurityEventResolver } from './security-event.resolver.js';
import { SecurityEventService } from './security-event.service.js';

@Global()
@Module({
  providers: [SecurityEventService, SecurityEventResolver],
  exports: [SecurityEventService],
})
export class SecurityEventModule {}
