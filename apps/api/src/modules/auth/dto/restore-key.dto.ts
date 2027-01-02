import { ApiProperty } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

export class RestoreKeyDto {
  @ApiProperty({ description: 'The answer of Android’s Credential Manager for the key, as it came (WebAuthn JSON)', type: Object })
  @IsObject()
  credential!: Record<string, unknown>;
}
