import { Body, Controller, Get, Headers, HttpCode, Param, Post, Res, UseFilters } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { sendMessagePage } from '../forms/form-page';
import { FormPageFilter } from '../forms/public-forms.controller';
import { boxScript, notHere } from './box-script';
import { sendChatPage } from './chat-page';
import { PublicChatService } from './public-chat.service';
import { StartChatDto, VisitorMessageDto } from './site-chats.dto';

const originOf = (referer: string | undefined): string | null => {
  try {
    return referer ? new URL(referer).origin : null;
  } catch {
    return null;
  }
};

/**
 * The chat box of a shop's website (#1175). The website loads `box.js`, which shows a button and opens the page below in a
 * frame; the browser itself refuses the frame on any other website (`frame-ancestors`). The page talks only to this
 * server, and no other origin may call these addresses (`main.ts`).
 */
@ApiTags('public')
@Controller('public/crm/chat')
export class PublicChatController {
  constructor(private readonly chats: PublicChatService) {}

  @Public()
  @SystemAccess('The script of a chat box for the website of a shop; the box names its company')
  @Get(':key/box.js')
  @Throttle({ global: { limit: 240, ttl: 60_000 } })
  @ApiOperation({ summary: 'The button of the chat box' })
  async script(@Param('key') key: string, @Headers('referer') referer: string | undefined, @Res() res: Response) {
    // A box that is closed shows nothing on the website, and no error in it either.
    const box = await this.chats.open(key).catch(() => null);
    const site = originOf(referer);
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('Vary', 'Referer');
    res.send(box && (site === null || box.origins.includes(site)) ? boxScript(box.colour) : notHere);
  }

  @Public()
  @SystemAccess('The page inside a chat box, for a visitor who is not signed in; the box names its company')
  @Get(':key')
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @UseFilters(FormPageFilter)
  @ApiOperation({ summary: 'The page inside the chat box' })
  async page(@Param('key') key: string, @Headers('sec-fetch-dest') dest: string | undefined, @Res() res: Response) {
    const view = await this.chats.view(key);
    // Opened by itself it would stand on none of the shop's websites.
    if (dest !== undefined && dest !== 'iframe') sendMessagePage(res, 403, 'en', 'Sorry', `This chat opens only on the website of ${view.shop}.`);
    else sendChatPage(res, view);
  }

  @Public()
  @SystemAccess('A visitor starts a chat; kept for the company the box names')
  @Post(':key/start')
  @HttpCode(200)
  @Throttle({ global: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'A visitor starts a chat' })
  start(@Param('key') key: string, @Body() dto: StartChatDto) {
    return this.chats.start(key, dto);
  }

  @Public()
  @SystemAccess('A visitor writes in their own chat; the token of their browser names it')
  @Post(':key/messages')
  @HttpCode(200)
  @Throttle({ global: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'A visitor writes again' })
  send(@Param('key') key: string, @Headers('x-chat-token') token: string | undefined, @Body() dto: VisitorMessageDto) {
    return this.chats.send(key, token, dto);
  }

  @Public()
  @SystemAccess('A visitor reads their own chat; the token of their browser names it')
  @Get(':key/messages')
  // Asked for every few seconds, and a whole office can share one address.
  @Throttle({ global: { limit: 300, ttl: 60_000 } })
  @ApiOperation({ summary: 'What was said in the chat of this browser' })
  read(@Param('key') key: string, @Headers('x-chat-token') token: string | undefined, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.chats.read(key, token);
  }
}
