
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @Matches(/^\+?[1-9]\d{7,14}$/)
  phone: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;
}
