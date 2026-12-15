import { Module } from '@nestjs/common';

import { GovernanceCalculationResolver } from './governance-calculation.resolver.js';
import { GovernanceCalculationService } from './governance-calculation.service.js';
import { GovernanceEvidenceResolver } from './governance-evidence.resolver.js';
import { GovernanceEvidenceService } from './governance-evidence.service.js';
import { GovernanceSdbipResolver } from './governance-sdbip.resolver.js';
import { GovernanceSdbipService } from './governance-sdbip.service.js';
import { GovernanceStrategyService } from './governance-strategy.service.js';
import { GovernanceResolver } from './governance.resolver.js';

@Module({
  providers: [
    GovernanceStrategyService,
    GovernanceResolver,
    GovernanceSdbipService,
    GovernanceSdbipResolver,
    GovernanceCalculationService,
    GovernanceCalculationResolver,
    GovernanceEvidenceService,
    GovernanceEvidenceResolver,
  ],
  exports: [
    GovernanceStrategyService,
    GovernanceSdbipService,
    GovernanceCalculationService,
    GovernanceEvidenceService,
  ],
})
export class GovernanceModule {}
