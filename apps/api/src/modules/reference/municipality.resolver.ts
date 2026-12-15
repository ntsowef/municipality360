import { Args, Query, Resolver } from '@nestjs/graphql';

import { GeoPointInput } from '../../common/graphql/geo.types.js';
import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { Public } from '../identity/decorators.js';
import { MunicipalityService } from './municipality.service.js';
import { MunicipalityConnection, MunicipalityListArgs, MunicipalityType } from './municipality.types.js';

/** Public reference data (no tenant data, no personal information). Thin: delegates to MunicipalityService. */
@Public()
@Resolver(() => MunicipalityType)
export class MunicipalityResolver {
  constructor(private readonly service: MunicipalityService) {}

  @Query(() => MunicipalityConnection, {
    description: 'Municipality catalogue, ordered by demarcation code.',
    complexity: connectionComplexity,
  })
  municipalities(@Args() args: MunicipalityListArgs): Promise<Connection<MunicipalityType>> {
    return this.service.list(args.first, args.after, args.filter);
  }

  @Query(() => MunicipalityType, { nullable: true })
  municipality(@Args('demarcationCode') demarcationCode: string): Promise<MunicipalityType | null> {
    return this.service.byDemarcationCode(demarcationCode);
  }

  @Query(() => MunicipalityType, {
    nullable: true,
    description:
      'Municipality whose official boundary covers the point (PostGIS). Null where no boundary is loaded.',
  })
  municipalityAt(
    @Args('location', { type: () => GeoPointInput }) location: GeoPointInput,
  ): Promise<MunicipalityType | null> {
    return this.service.coveringPoint(location);
  }
}
