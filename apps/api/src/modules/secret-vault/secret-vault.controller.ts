import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { SecretVaultService } from './secret-vault.service';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';

class PutSecretDto {
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  value!: string;
}

/**
 * The company's integration credentials (#195). Write-only: values can be set
 * and rotated, never read back. Configuration refers to them as {{secret:NAME}}.
 */
@ApiTags('integrations')
@ApiBearerAuth()
// Writes need a plan with integrations (#240); reads stay open, so a company that downgrades can still see what it set up.
@RequiresPlanFeature('integrations')
@Controller('integrations/secrets')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class SecretVaultController {
  constructor(private readonly vault: SecretVaultService) {}

  @Get()
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "The company's secrets: names, versions and when each was last used (never values)" })
  list() {
    return this.vault.list();
  }

  @Put(':name')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Create a secret, or rotate its value' })
  put(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: PutSecretDto) {
    return this.vault.put(user, name, dto.value);
  }

  @Delete(':name')
  @HttpCode(204)
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Delete a secret' })
  async remove(@CurrentUser() user: RequestUser, @Param('name') name: string) {
    await this.vault.remove(user, name);
  }
}
