import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { MAX_IDLE_TIMEOUT_HOURS, MAX_SESSIONS_LIMIT } from '../../../common/auth/session-policy';

export class SessionPolicyDto {
  @ApiProperty({ minimum: 0, maximum: MAX_IDLE_TIMEOUT_HOURS, description: 'Hours without activity before sign-out; 0 turns it off' })
  @IsInt()
  @Min(0)
  @Max(MAX_IDLE_TIMEOUT_HOURS)
  idleTimeoutHours!: number;

  @ApiProperty({ minimum: 0, maximum: MAX_SESSIONS_LIMIT, description: 'Devices one person may be signed in on at once; 0 = no limit' })
  @IsInt()
  @Min(0)
  @Max(MAX_SESSIONS_LIMIT)
  maxSessionsPerUser!: number;
}
