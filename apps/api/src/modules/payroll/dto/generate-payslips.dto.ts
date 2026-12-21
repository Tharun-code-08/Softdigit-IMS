import { ApiResponseProperty } from '@nestjs/swagger';

/** What generating a run produced, so the UI can report what was built and what was skipped. */
export class GeneratePayslipsResult {
  @ApiResponseProperty()
  created!: number;

  @ApiResponseProperty()
  skippedWithoutStructure!: number;

  @ApiResponseProperty({ type: 'number' })
  grossTotal!: string;

  @ApiResponseProperty({ type: 'number' })
  deductionsTotal!: string;

  @ApiResponseProperty({ type: 'number' })
  netTotal!: string;

  @ApiResponseProperty()
  employeeCount!: number;
}
