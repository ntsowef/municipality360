import { Module } from '@nestjs/common';

import { ServiceAssuranceService } from './service-assurance.service.js';
import { ServiceControlTowerService } from './service-control-tower.service.js';
import { ServiceReportsController } from './service-reports.controller.js';
import { ServiceResolver } from './service.resolver.js';
import { ServiceDeliveryService } from './service.service.js';
import { ServiceSprint5Resolver } from './service-sprint5.resolver.js';
import { ServiceSprint6Resolver } from './service-sprint6.resolver.js';

@Module({
  controllers: [ServiceReportsController],
  providers: [
    ServiceDeliveryService,
    ServiceAssuranceService,
    ServiceControlTowerService,
    ServiceResolver,
    ServiceSprint5Resolver,
    ServiceSprint6Resolver,
  ],
  exports: [ServiceDeliveryService, ServiceAssuranceService, ServiceControlTowerService],
})
export class ServiceModule {}
