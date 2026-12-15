import { Module } from '@nestjs/common';

import { MunicipalityResolver } from './municipality.resolver.js';
import { MunicipalityService } from './municipality.service.js';

/** Public reference data shared by every tenant: municipalities now, Municipal Finance data in Phase 2. */
@Module({ providers: [MunicipalityResolver, MunicipalityService] })
export class ReferenceModule {}
