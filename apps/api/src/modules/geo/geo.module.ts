import { Module } from '@nestjs/common';

import { TenancyModule } from '../tenancy/tenancy.module.js';
import { GeoAreaResolver } from './geo.resolver.js';
import { GeoAreaService } from './geo.service.js';

@Module({
  imports: [TenancyModule],
  providers: [GeoAreaService, GeoAreaResolver],
  exports: [GeoAreaService],
})
export class GeoModule {}
