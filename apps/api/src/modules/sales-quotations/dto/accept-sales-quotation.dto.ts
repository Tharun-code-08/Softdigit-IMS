import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class AcceptSalesQuotationDto {
  @ApiPropertyOptional({ description: 'The customer agreed face to face: a draft that was never sent is accepted' })
  @IsOptional()
  @IsBoolean()
  agreedInPerson?: boolean;
}
