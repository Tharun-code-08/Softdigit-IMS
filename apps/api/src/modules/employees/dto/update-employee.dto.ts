import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsInt, IsOptional, Min } from 'class-validator';
import { CreateEmployeeDto } from './create-employee.dto';

/** Every field optional; `null` clears an optional field, `undefined` leaves it unchanged. */
export class UpdateEmployeeDto extends PartialType(CreateEmployeeDto) {
  @ApiPropertyOptional({ description: 'The version of the person that the form was opened with' })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}
