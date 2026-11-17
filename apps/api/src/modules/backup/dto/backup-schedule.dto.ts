import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import { BACKUP_FREQUENCIES, MAX_BACKUP_KEEP, type BackupFrequency } from '../backup-schedule';

export class BackupScheduleDto {
  @ApiProperty({ enum: BACKUP_FREQUENCIES })
  @IsIn(BACKUP_FREQUENCIES)
  frequency!: BackupFrequency;

  @ApiProperty({ minimum: 1, maximum: MAX_BACKUP_KEEP, description: 'Scheduled backups to keep; older ones are deleted' })
  @IsInt()
  @Min(1)
  @Max(MAX_BACKUP_KEEP)
  keep!: number;
}
