import {
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class PaymentWebhookDataDto {
  @IsUUID()
  order_id!: string;

  @IsInt()
  @Min(0)
  amount!: number;
}

export class PaymentWebhookDto {
  @IsString()
  @IsUUID()
  id!: string;

  @IsIn(['payment.succeeded'])
  type!: 'payment.succeeded';

  @ValidateNested()
  @Type(() => PaymentWebhookDataDto)
  data!: PaymentWebhookDataDto;
}