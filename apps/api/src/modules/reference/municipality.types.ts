import { ArgsType, Field, ID, InputType, ObjectType, registerEnumType } from '@nestjs/graphql';
import { MunicipalCategory } from '@m360/database';
import { Type } from 'class-transformer';
import { IsEnum, IsOptional, Matches, ValidateNested } from 'class-validator';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';
import { SourceAttributionType } from '../../common/graphql/source-attribution.type.js';

registerEnumType(MunicipalCategory, {
  name: 'MunicipalCategory',
  description: 'A metropolitan, B local, C district (Constitution s155).',
});

/** Explicit output contract: the Prisma model is never exposed directly (docs/GRAPHQL_API.md §2). */
@ObjectType('Municipality')
export class MunicipalityType {
  @Field(() => ID) id!: string;
  @Field({ description: 'Municipal Demarcation Board code, e.g. NMA.' }) demarcationCode!: string;
  @Field() name!: string;
  @Field() longName!: string;
  @Field(() => MunicipalCategory) category!: MunicipalCategory;
  @Field(() => String, { nullable: true }) miifCategory!: string | null;
  @Field() provinceCode!: string;
  @Field() provinceName!: string;
  @Field({ description: 'Whether an official boundary is loaded (needed for spatial queries).' })
  hasBoundary!: boolean;
  @Field(() => SourceAttributionType) source!: SourceAttributionType;
}

export const MunicipalityConnection = connectionOf(MunicipalityType, 'Municipality');

@InputType('MunicipalityFilter')
export class MunicipalityFilterInput {
  @Field(() => MunicipalCategory, { nullable: true })
  @IsOptional()
  @IsEnum(MunicipalCategory)
  category?: MunicipalCategory;

  @Field(() => String, { nullable: true, description: 'Province code as published, e.g. GT, KZ, EC.' })
  @IsOptional()
  @Matches(/^[A-Z]{2,3}$/)
  provinceCode?: string;
}

/** All arguments of the list query in one class, so the strict validation pipe sees every argument it allows. */
@ArgsType()
export class MunicipalityListArgs extends PageArgs {
  @Field(() => MunicipalityFilterInput, { nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => MunicipalityFilterInput)
  filter?: MunicipalityFilterInput;
}
