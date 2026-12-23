
import {
  IsInt,
  IsNumber,
  IsObject,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { Type } from 'class-transformer';

export class CoordinatesDto {
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;
}

export class CreateActorsDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  riders!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  restaurants!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  customers!: number;

  @IsObject()
  @ValidateNested()
  @Type(() => CoordinatesDto)
  near!: CoordinatesDto;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  rider_capacity!: number;
}
