import { PartialType } from '@nestjs/swagger';
import { CreateEmployeeDto } from './create-employee.dto';

/** Every field optional; `null` clears an optional field, `undefined` leaves it unchanged. */
export class UpdateEmployeeDto extends PartialType(CreateEmployeeDto) {}
