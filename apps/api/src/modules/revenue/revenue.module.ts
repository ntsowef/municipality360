import { Module } from '@nestjs/common';

import { RevenueAssuranceService } from './revenue-assurance.service.js';
import { RevenueReconciliationService } from './revenue-reconciliation.service.js';
import { RevenueReportsController } from './revenue-reports.controller.js';
import { RevenueResolver } from './revenue.resolver.js';
import { RevenueService } from './revenue.service.js';
import { RevenueSprint2Resolver } from './revenue-sprint2.resolver.js';
import { RevenueSprint3Resolver } from './revenue-sprint3.resolver.js';

@Module({
  controllers: [RevenueReportsController],
  providers: [
    RevenueService,
    RevenueReconciliationService,
    RevenueAssuranceService,
    RevenueResolver,
    RevenueSprint2Resolver,
    RevenueSprint3Resolver,
  ],
  exports: [RevenueService, RevenueReconciliationService, RevenueAssuranceService],
})
export class RevenueModule {}
