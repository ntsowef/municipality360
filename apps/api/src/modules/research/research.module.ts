import { Module } from '@nestjs/common';

import { ExportsController } from './exports.controller.js';
import { ResearchKnowledgeResolver } from './research-knowledge.resolver.js';
import { ResearchKnowledgeService } from './research-knowledge.service.js';
import { ResearchResolver } from './research.resolver.js';
import { ResearchService } from './research.service.js';

@Module({
  controllers: [ExportsController],
  providers: [ResearchService, ResearchResolver, ResearchKnowledgeService, ResearchKnowledgeResolver],
  exports: [ResearchService, ResearchKnowledgeService],
})
export class ResearchModule {}
