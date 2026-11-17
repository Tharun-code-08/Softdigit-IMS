import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';

export class MobileRefreshDto {
  @ApiProperty({ description: 'JWT refresh token from mobile login' })
  @IsString()
  @MinLength(10)
  refreshToken!: string;

  @ApiPropertyOptional({ description: 'Milliseconds since the user last touched the app (idle timeout)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(31 * 24 * 3600_000)
  idleMs?: number;
}
