import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class MergeTwoDto {
  @ApiProperty({ description: 'The one that stays' }) @IsUUID() keepId!: string;
  @ApiProperty({ description: 'The one that is folded into it' }) @IsUUID() otherId!: string;
}
