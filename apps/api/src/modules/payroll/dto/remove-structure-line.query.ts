import { ApiProperty } from '@nestjs/swagger';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';

export class RemoveStructureLineQuery {
  @ApiProperty({ description: 'The last day the line is paid (YYYY-MM-DD). A day before its start means it was a mistake and is never paid' })
  @IsCalendarDay({ message: 'Choose the last day this pay is paid (YYYY-MM-DD)' })
  lastDay!: string;
}
