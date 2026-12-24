import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

/** What every answer has around it. */
export class HrSetupAnswer {
  @ApiProperty({ example: true })
  success!: boolean;
}

class HrSetupAvailableDto {
  @ApiProperty({ description: 'Whether attendance is switched on for the company' })
  available!: boolean;
}

export class HrSetupAvailableAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HrSetupAvailableDto })
  data!: HrSetupAvailableDto;
}

/** Text without spaces around it or doubled inside, so two names that look the same are the same. */
export const TidyText = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value));
