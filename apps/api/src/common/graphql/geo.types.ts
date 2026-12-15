import { Field, Float, InputType } from '@nestjs/graphql';
import { IsLatitude, IsLongitude } from 'class-validator';

@InputType('GeoPointInput', {
  description: 'WGS 84 (EPSG:4326) coordinate. Latitude -90..90, longitude -180..180.',
})
export class GeoPointInput {
  @Field(() => Float)
  @IsLatitude()
  latitude!: number;

  @Field(() => Float)
  @IsLongitude()
  longitude!: number;
}
