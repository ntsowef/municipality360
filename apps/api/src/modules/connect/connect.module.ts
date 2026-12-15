import { Module } from '@nestjs/common';

import { BusinessRulesService } from './business-rules.service.js';
import { CanonicalDataService } from './canonical-data.service.js';
import { ConnectController } from './connect.controller.js';
import { ConnectControlTowerService } from './connect-control-tower.service.js';
import { ConnectIngestionService } from './connect-ingestion.service.js';
import { ConnectResolver } from './connect.resolver.js';
import { ConnectSprint2Resolver } from './connect-sprint2.resolver.js';
import { ConnectSprint3Resolver } from './connect-sprint3.resolver.js';
import { ConnectSprint4Resolver } from './connect-sprint4.resolver.js';
import { ConnectSprint5Resolver } from './connect-sprint5.resolver.js';
import { ConnectSprint6Resolver } from './connect-sprint6.resolver.js';
import { ConnectorService } from './connector.service.js';
import { DataMappingService } from './data-mapping.service.js';
import { DataQualityService } from './data-quality.service.js';
import { ExceptionManagementService } from './exception-management.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { SchemaRegistryService } from './schema-registry.service.js';
import { SlaEscalationService } from './sla-escalation.service.js';
import { SourceSystemService } from './source-system.service.js';
import { WorkflowService } from './workflow.service.js';

@Module({
  controllers: [ConnectController],
  providers: [
    SourceSystemService,
    ConnectorService,
    ConnectIngestionService,
    SchemaRegistryService,
    DataMappingService,
    CanonicalDataService,
    DataQualityService,
    ReconciliationService,
    BusinessRulesService,
    ExceptionManagementService,
    WorkflowService,
    SlaEscalationService,
    ConnectControlTowerService,
    ConnectResolver,
    ConnectSprint2Resolver,
    ConnectSprint3Resolver,
    ConnectSprint4Resolver,
    ConnectSprint5Resolver,
    ConnectSprint6Resolver,
  ],
  exports: [
    SourceSystemService,
    ConnectorService,
    ConnectIngestionService,
    SchemaRegistryService,
    DataMappingService,
    CanonicalDataService,
    DataQualityService,
    ReconciliationService,
    BusinessRulesService,
    ExceptionManagementService,
    WorkflowService,
    SlaEscalationService,
    ConnectControlTowerService,
  ],
})
export class ConnectModule {}
