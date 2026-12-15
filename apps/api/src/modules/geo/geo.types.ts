import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { GeoAreaKind } from '@m360/database';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { GeoPointInput } from '../../common/graphql/geo.types.js';
import { MAX_PAGE_SIZE, PageInfo } from '../../common/graphql/pagination.js';
import { GeoJsonToken, type GeoJsonGeometry } from '../../common/graphql/scalars/index.js';

registerEnumType(GeoAreaKind, {
  name: 'GeoAreaKind',
  description: 'Spatial hierarchy kind inside a municipality (region, ward, service_area, dma, zone).',
});

@ObjectType('GeoArea', {
  description:
    'Tenant-scoped PostGIS spatial area (protected by forced RLS and CASL geo_area scopes, CORE-6).',
})
export class GeoAreaType {
  @Field(() => ID) id!: string;
  @Field(() => ID, { nullable: true }) parentId!: string | null;
  @Field(() => GeoAreaKind) kind!: GeoAreaKind;
  @Field() code!: string;
  @Field() name!: string;
  @Field(() => String, {
    nullable: true,
    description: 'Official MDB ward code once boundary licence is confirmed (D-09).',
  })
  officialCode!: string | null;
  @Field(() => GeoJsonToken, {
    nullable: true,
    description: 'Boundary as WGS 84 (EPSG:4326) GeoJSON MultiPolygon (optionally simplified server-side).',
  })
  geoJson!: GeoJsonGeometry | null;
  @Field(() => String, { nullable: true }) source!: string | null;
  @Field({ description: 'Effective start date (YYYY-MM-DD).' }) validFrom!: string;
  @Field(() => String, { nullable: true }) validTo!: string | null;
  @Field({ description: 'True for synthetic demonstration shapes only (AGENTS.md C7).' })
  isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

@ObjectType('GeoAreaEdge')
export class GeoAreaEdge {
  @Field() cursor!: string;
  @Field(() => GeoAreaType) node!: GeoAreaType;
}

@ObjectType('GeoAreaConnection')
export class GeoAreaConnection {
  @Field(() => [GeoAreaEdge]) edges!: GeoAreaEdge[];
  @Field(() => PageInfo) pageInfo!: PageInfo;
}

@ArgsType()
export class GeoAreaListArgs {
  @Field(() => GeoAreaKind, { nullable: true })
  @IsOptional()
  @IsEnum(GeoAreaKind)
  kind?: GeoAreaKind | null;

  @Field(() => Int, { defaultValue: 20, description: 'Page size, 1 to 100.' })
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  first = 20;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  after?: string | null;

  @Field(() => Float, {
    nullable: true,
    description: 'Optional ST_SimplifyPreserveTopology tolerance in degrees (0..0.1).',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(0.1)
  simplifyTolerance?: number;
}

@ArgsType()
export class GeoAreasAtArgs {
  @Field(() => GeoPointInput)
  @ValidateNested()
  @Type(() => GeoPointInput)
  location!: GeoPointInput;

  @Field(() => GeoAreaKind, { nullable: true })
  @IsOptional()
  @IsEnum(GeoAreaKind)
  kind?: GeoAreaKind | null;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(0.1)
  simplifyTolerance?: number;
}

@InputType('CreateGeoAreaInput')
export class CreateGeoAreaInput {
  @Field(() => GeoAreaKind)
  @IsEnum(GeoAreaKind)
  kind!: GeoAreaKind;

  @Field()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, {
    message: 'code must be 1–64 alphanumeric characters, dots, underscores or hyphens',
  })
  code!: string;

  @Field()
  @IsString()
  @MaxLength(200)
  name!: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  officialCode?: string | null;

  @Field(() => GeoJsonToken, {
    nullable: true,
    description:
      'Optional WGS 84 GeoJSON Polygon or MultiPolygon boundary (validated by PostGIS ST_IsValid).',
  })
  @IsOptional()
  geoJson?: GeoJsonGeometry | null;

  @Field(() => String, {
    nullable: true,
    description: 'Required when geoJson is supplied (e.g. "synthetic-demo" or municipal GIS source).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string | null;

  @Field({ nullable: true, description: 'Effective start date (YYYY-MM-DD). Defaults to today (UTC).' })
  @IsOptional()
  @IsISO8601({ strict: true })
  validFrom?: string;
}

@InputType('UpdateGeoAreaInput')
export class UpdateGeoAreaInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  officialCode?: string | null;

  @Field(() => GeoJsonToken, { nullable: true })
  @IsOptional()
  geoJson?: GeoJsonGeometry | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string | null;
}

@InputType('RetireGeoAreaInput')
export class RetireGeoAreaInput {
  @Field(() => ID)
  @IsUUID()
  id!: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @Field({ nullable: true, description: 'Retirement date (YYYY-MM-DD). Defaults to today (UTC).' })
  @IsOptional()
  @IsISO8601({ strict: true })
  validTo?: string;
}
