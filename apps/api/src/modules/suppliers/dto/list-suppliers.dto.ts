import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';
import { QueryFlag } from '../../../common/dto/query-flag.decorator';
import { CustomFieldFilterProperty } from '../../../common/config/custom-field-values';

export class ListSuppliersDto extends CursorPageDto {
  @CustomFieldFilterProperty()
  cf?: string;

  @ApiPropertyOptional({ description: 'Substring match on supplierCode or supplierName (case-insensitive); four or more digits also match the phone number, however it was typed.' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ default: undefined })
  @IsOptional()
  @QueryFlag()
  @IsBoolean()
  is_active?: boolean;
}
