import { Module } from '@nestjs/common';

import { DocumentResolver } from './document.resolver.js';
import { DocumentService } from './document.service.js';
import { DocumentsController } from './documents.controller.js';

@Module({
  controllers: [DocumentsController],
  providers: [DocumentService, DocumentResolver],
  exports: [DocumentService],
})
export class DocumentModule {}
