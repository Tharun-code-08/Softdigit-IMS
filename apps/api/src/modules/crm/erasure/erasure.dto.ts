import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsIn } from 'class-validator';

/** Who asked. No free text: it would be another place for details of the person. */
export const ASKED_BY = ['PERSON', 'FOR_THEM', 'AUTHORITY', 'COMPANY'] as const;

export class EraseDto {
  @ApiProperty({ enum: ASKED_BY }) @IsIn(ASKED_BY) askedBy!: (typeof ASKED_BY)[number];
  @ApiProperty({ description: 'It cannot be taken back, so it is said twice' }) @Equals(true) confirmed!: true;
}
