import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { secretFields, type SecretField } from '../employee-secrets';

/** The four digits of Aadhaar are shown already. */
const HIDDEN_FIELDS = secretFields.filter((field) => field !== 'aadhaarLast4');

export class RevealNumberDto {
  @ApiProperty({ enum: HIDDEN_FIELDS })
  @IsIn(HIDDEN_FIELDS)
  field!: SecretField;
}
