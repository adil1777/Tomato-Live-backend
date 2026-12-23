import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RejectOfferDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}