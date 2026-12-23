import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { SECRET_FIELDS, type SecretField } from '../employee-secrets';

export class RevealNumberDto {
  @ApiProperty({ enum: Object.keys(SECRET_FIELDS) })
  @IsIn(Object.keys(SECRET_FIELDS))
  field!: SecretField;
}
