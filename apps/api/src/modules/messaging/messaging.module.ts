import { Module } from '@nestjs/common';

import { MessagingResolver } from './messaging.resolver.js';
import { MessagingService } from './messaging.service.js';

@Module({
  providers: [MessagingService, MessagingResolver],
  exports: [MessagingService],
})
export class MessagingModule {}
