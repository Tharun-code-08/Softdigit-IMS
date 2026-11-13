import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CONNECTION_KINDS, ConnectionsService } from './connections.service';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';

class ConnectionDto {
  /**
   * REST (default) for any HTTPS API; SHOPIFY for a Shopify store's Admin API; WOOCOMMERCE for a WooCommerce store's REST API;
   * ZOHO_BOOKS for a Zoho Books organization's API; SMTP for the company's own mail server, whose baseUrl is
   * smtp://host:587 (STARTTLS) or smtps://host:465 (TLS). Set on create only.
   */
  @IsOptional()
  @IsIn([...CONNECTION_KINDS])
  kind?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  testPath?: string | null;

  @IsOptional()
  @IsObject()
  headers?: Record<string, string>;

  /**
   * OAuth 2.0 client credentials: { type: 'oauth2_client_credentials', tokenUrl, clientId, clientSecret: '{{secret:NAME}}', scope?, audience? };
   * for a Shopify connection, { type: 'shopify_client_credentials', clientId, clientSecret: '{{secret:NAME}}' };
   * for a WooCommerce connection, { type: 'woocommerce_api_key', consumerKey: '{{secret:NAME}}', consumerSecret: '{{secret:NAME}}' };
   * for a Zoho Books connection, { type: 'zoho_oauth', organizationId, clientId, clientSecret: '{{secret:NAME}}', refreshToken: '{{secret:NAME}}' };
   * for a mail server, { type: 'smtp_login', username, password: '{{secret:NAME}}' }.
   * null removes it. Checked by the service.
   */
  @IsOptional()
  @IsObject()
  auth?: Record<string, unknown> | null;
}

/** A Zoho Self Client's grant code, exchanged once for the refresh token. */
class ZohoGrantDto {
  @IsString()
  @MaxLength(500)
  code!: string;
}

/** The company's connections to external systems (#195). Credentials live in the secret vault. */
@ApiTags('integrations')
@ApiBearerAuth()
// Writes need a plan with integrations (#240); reads stay open, so a company that downgrades can still see what it set up.
@RequiresPlanFeature('integrations')
@Controller('integrations/connections')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @Get()
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "The company's connections and their last test result" })
  list() {
    return this.connections.list();
  }

  @Put(':name')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Create a connection (headers may only refer to vault secrets as {{secret:NAME}})' })
  create(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: ConnectionDto) {
    return this.connections.create(user, name, dto);
  }

  @Patch(':name')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Change a connection' })
  update(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: ConnectionDto) {
    return this.connections.update(user, name, dto);
  }

  @Delete(':name')
  @HttpCode(204)
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Delete a connection' })
  async remove(@CurrentUser() user: RequestUser, @Param('name') name: string) {
    await this.connections.remove(user, name);
  }

  @Get(':name/locations')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "A Shopify connection's store locations, for a stock sync's locationId (rate limited like tests)" })
  locations(@Param('name') name: string) {
    return this.connections.shopifyLocations(name);
  }

  @Get(':name/zoho-taxes')
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "A Zoho Books connection's taxes, for an invoice sync's tax map (rate limited like tests)" })
  zohoTaxes(@Param('name') name: string) {
    return this.connections.zohoTaxes(name);
  }

  @Post(':name/zoho-grant')
  @HttpCode(200)
  @RequirePermission('api:manage')
  @ApiOperation({ summary: "Exchange a Zoho Self Client's grant code for the refresh token, kept in the vault secret auth.refreshToken names" })
  zohoGrant(@CurrentUser() user: RequestUser, @Param('name') name: string, @Body() dto: ZohoGrantDto) {
    return this.connections.zohoGrant(user, name, dto.code);
  }

  @Post(':name/test')
  @HttpCode(200)
  @RequirePermission('api:manage')
  @ApiOperation({ summary: 'Reach the connection once; rate limited, audited, diagnostics redacted' })
  test(@CurrentUser() user: RequestUser, @Param('name') name: string) {
    return this.connections.test(user, name);
  }
}
