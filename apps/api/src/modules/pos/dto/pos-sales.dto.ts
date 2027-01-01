import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';

export class ListPosSalesDto extends CursorPageDto {
  @ApiPropertyOptional({ description: 'The shop; the working shop when left out' })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ example: '2027-01-01', description: "The day; today in the shop's calendar when left out" })
  @IsOptional()
  @IsCalendarDay()
  date?: string;

  @ApiPropertyOptional({ description: 'One till. Sales made without a shift name no till and are listed for each.' })
  @IsOptional()
  @IsUUID()
  posProfileId?: string;
}
