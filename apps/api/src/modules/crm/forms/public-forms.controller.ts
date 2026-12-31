import { ArgumentsHost, Body, Catch, Controller, type ExceptionFilter, Get, HttpCode, HttpException, Param, Post, Query, Res, UploadedFiles, UseFilters, UseInterceptors } from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { sendFormPage, sendMessagePage } from './form-page';
import { FILE_LIMITS, PublicFormsService, type Upload } from './public-forms.service';

/** A visitor gets a page that says what happened, not the program's error answer. */
@Catch(HttpException)
export class FormPageFilter implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost) {
    const status = error.getStatus();
    const message = status === 404 ? 'This form is not open.' : status === 413 ? 'The files are too large: up to 3 files of 5 MB.' : status === 429 ? 'Too many tries in a short time. Please wait and try again.' : 'This form cannot take your message at the moment. Please try again later.';
    sendMessagePage(host.switchToHttp().getResponse<Response>(), status, 'en', 'Sorry', message);
  }
}

/** The ways strangers reach the CRM (#1092). No sign-in: each route checks its own form, key and limit. */
@ApiTags('public')
@Controller('public/crm')
export class PublicFormsController {
  constructor(private readonly forms: PublicFormsService) {}

  @Public()
  @SystemAccess('A lead form for a visitor who is not signed in; the form names its company')
  @Get('forms/:key')
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @UseFilters(FormPageFilter)
  @ApiOperation({ summary: 'The hosted page of a lead form' })
  async page(@Param('key') key: string, @Query() query: Record<string, unknown>, @Res() res: Response) {
    sendFormPage(res, 200, await this.forms.page(key, query));
  }

  @Public()
  @SystemAccess('A visitor sends a lead form; kept for the company the form names')
  @Post('forms/:key')
  @HttpCode(200)
  @Throttle({ global: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(AnyFilesInterceptor({ limits: FILE_LIMITS }))
  @UseFilters(FormPageFilter)
  @ApiOperation({ summary: 'A visitor sends a lead form' })
  async submit(@Param('key') key: string, @Body() body: Record<string, unknown>, @UploadedFiles() files: Upload[] | undefined, @Res() res: Response) {
    const sent = await this.forms.submit(key, body ?? {}, files ?? []);
    if ('view' in sent) sendFormPage(res, 200, sent.view);
    else sendMessagePage(res, 200, sent.thanks.language, sent.thanks.title, sent.thanks.thanks);
  }

  @Public()
  @SystemAccess('Another system sends a lead to the secret address of a form')
  @Post('hooks/:key/:secret')
  @HttpCode(200)
  // The limit that counts is per form: many senders share one address.
  @Throttle({ global: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Another system sends a lead' })
  async hook(@Param('key') key: string, @Param('secret') secret: string, @Body() body: Record<string, unknown>, @Res() res: Response) {
    await this.forms.hook(key, secret, body ?? {});
    res.status(200).json({ received: true });
  }

  @Public()
  @SystemAccess("Google sends a lead of an ad form; checked by the form's key")
  @Post('google/:key')
  @HttpCode(200)
  @Throttle({ global: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Google Ads lead form webhook' })
  async google(@Param('key') key: string, @Body() body: Record<string, unknown>, @Res() res: Response) {
    await this.forms.google(key, body ?? {});
    // Google expects an empty object, not our usual answer.
    res.status(200).json({});
  }
}
