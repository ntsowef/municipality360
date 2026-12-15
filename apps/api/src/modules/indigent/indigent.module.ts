import { Module } from '@nestjs/common';

import { ConfigModule } from '../../config/config.module.js';
import { SecurityEventModule } from '../security-events/security-event.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { IndigentAssessmentResolver } from './indigent-assessment.resolver.js';
import { IndigentAssessmentService } from './indigent-assessment.service.js';
import { IndigentBenefitsResolver } from './indigent-benefits.resolver.js';
import { IndigentBenefitsService } from './indigent-benefits.service.js';
import { IndigentFoundationService } from './indigent-foundation.service.js';
import { IndigentLifecycleResolver } from './indigent-lifecycle.resolver.js';
import { IndigentLifecycleService } from './indigent-lifecycle.service.js';
import { IndigentResolver } from './indigent.resolver.js';

@Module({
  imports: [ConfigModule, TenancyModule, SecurityEventModule],
  providers: [
    IndigentFoundationService,
    IndigentResolver,
    IndigentAssessmentService,
    IndigentAssessmentResolver,
    IndigentLifecycleService,
    IndigentLifecycleResolver,
    IndigentBenefitsService,
    IndigentBenefitsResolver,
  ],
  exports: [
    IndigentFoundationService,
    IndigentAssessmentService,
    IndigentLifecycleService,
    IndigentBenefitsService,
  ],
})
export class IndigentModule {}
