import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { readNativeClient } from '../../common/auth/app-session';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import type { RequestContextRequest } from '../../common/types/request-context';
import type { RequestUser } from '../../common/types/request-user';
import type { LoginContext } from './auth.service';
import { RestoreKeyDto } from './dto/restore-key.dto';
import { RestoreKeyService } from './restore-key.service';

/**
 * The sign-in that comes back by itself on a new Android phone (see RestoreKeyService). Only the phone app of the business
 * uses these, and only while MOBILE_APP_CERTS is set: they answer 404 without it, and GET /me/config then does not name
 * `restore-sign-in`.
 */
@ApiTags('auth')
@Controller('auth/mobile')
export class RestoreKeyController {
  constructor(private readonly restoreKeys: RestoreKeyService) {}

  private ctx(req: Request): LoginContext {
    return {
      ip: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      requestId: (req as RequestContextRequest).requestId,
      ...readNativeClient(req.headers),
    };
  }

  private deviceToken(req: Request): string | null {
    const raw = req.headers['x-device-token'];
    return typeof raw === 'string' && raw.length <= 200 ? raw : null;
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @Post('restore-key/options')
  @ApiOperation({ summary: 'Phone app: what Android needs to make the key that brings this sign-in back on a new phone' })
  @ApiResponse({ status: 403, description: 'RESTORE_KEY_NOT_KEPT: this sign-in does not come back by itself.' })
  options(@CurrentUser() user: RequestUser, @Req() req: Request) {
    return this.restoreKeys.options(user, this.ctx(req));
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @Post('restore-key')
  @ApiOperation({ summary: 'Phone app: keep the key that was just made for this sign-in; the one before it goes on working' })
  @ApiResponse({ status: 400, description: 'RESTORE_KEY_REFUSED: that answer is not from this app for this sign-in.' })
  @ApiResponse({ status: 403, description: 'RESTORE_KEY_NOT_KEPT: this sign-in does not come back by itself.' })
  @ApiResponse({ status: 409, description: 'RESTORE_ASK_AGAIN: the question is too old. Ask for a new one.' })
  keep(@CurrentUser() user: RequestUser, @Body() dto: RestoreKeyDto, @Req() req: Request) {
    return this.restoreKeys.keep(user, dto.credential, this.ctx(req));
  }

  @Public()
  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @Post('restore/start')
  @ApiOperation({ summary: 'Phone app, nobody signed in: the question for a key that was carried over to this phone (5 minutes, once)' })
  start(@Req() req: Request) {
    return this.restoreKeys.start(this.ctx(req));
  }

  @Public()
  @SystemAccess('Opens a sign-in again by the key that was carried over to a new phone, before any tenant context exists')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('restore')
  @ApiOperation({ summary: 'Phone app, nobody signed in: sign in with the key that was carried over; answers like mobile/login, without a device token' })
  @ApiResponse({ status: 401, description: 'RESTORE_REFUSED: this key opens nothing any more. The phone forgets it.' })
  @ApiResponse({ status: 403, description: 'The company is suspended, there is none any more, or two-step has to be set up first. The key stays.' })
  @ApiResponse({ status: 409, description: 'RESTORE_ASK_AGAIN: the question is too old or was used. Ask for a new one; the key stays.' })
  restore(@Body() dto: RestoreKeyDto, @Req() req: Request) {
    return this.restoreKeys.restore(dto.credential, this.ctx(req), this.deviceToken(req));
  }
}
