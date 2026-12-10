import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsOptional } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { EmailPreferencesService } from './email-preferences.service';

export class UpdateEmailPreferencesDto {
  @ApiProperty({ required: false, description: 'Product-tip emails on or off' })
  @IsOptional()
  @IsBoolean()
  productTips?: boolean;

  @ApiProperty({ required: false, description: 'News and offers from SoftdigitIMS on or off' })
  @IsOptional()
  @IsBoolean()
  news?: boolean;
}

/**
 * Which emails a person gets (email plan slice 7). Security, account and billing emails always
 * go; product tips, and news and offers, can be switched off here, or from the link in the email
 * itself without signing in (each link switches off only its own kind).
 */
@ApiTags('email-preferences')
@Controller('email-preferences')
export class EmailPreferencesController {
  constructor(private readonly preferences: EmailPreferencesService) {}

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Your email groups and which can be switched off' })
  mine(@CurrentUser() user: RequestUser) {
    return this.preferences.getMine(user.id);
  }

  @ApiBearerAuth()
  @Put('me')
  @ApiOperation({ summary: 'Switch product-tip emails, or news and offers, on or off' })
  update(@CurrentUser() user: RequestUser, @Body() dto: UpdateEmailPreferencesDto) {
    return this.preferences.setMine(user.id, { productTips: dto.productTips, news: dto.news });
  }

  @Public()
  @SystemAccess('Unsubscribe page: shows whose tips a signed link controls, before any sign-in or tenant context')
  @Throttle({ auth: { ttl: 60_000, limit: 30 } })
  @Get('unsubscribe')
  @ApiOperation({ summary: 'What a signed unsubscribe link controls (changes nothing)' })
  preview(@Query('token') token: string) {
    return this.preferences.preview(token);
  }

  /** Also the RFC 8058 one-click target: mail providers POST `List-Unsubscribe=One-Click` here. */
  @Public()
  @SystemAccess('One-click unsubscribe from product tips with a signed link, before any sign-in or tenant context')
  @Throttle({ auth: { ttl: 60_000, limit: 30 } })
  @Post('unsubscribe')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stop product-tip emails with a signed link' })
  unsubscribe(@Query('token') token: string) {
    return this.preferences.unsubscribe(token);
  }

  @Public()
  @SystemAccess('Turns product tips back on with the signed link from a tip, before any sign-in or tenant context')
  @Throttle({ auth: { ttl: 60_000, limit: 30 } })
  @Post('resubscribe')
  @HttpCode(200)
  @ApiOperation({ summary: 'Turn product-tip emails back on with a signed link' })
  resubscribe(@Query('token') token: string) {
    return this.preferences.resubscribe(token);
  }
}
