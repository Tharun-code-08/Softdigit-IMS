import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { isRow, type Row } from './connector';
import { MarketplaceDoors } from './marketplace-doors.service';

const answer = (res: Response, text: string) => {
  res.set('Cache-Control', 'no-store');
  if (text) res.status(200).type('text/plain').send(text);
  else res.status(200).json({ received: true });
};

/** Where marketplaces send a shop's enquiries (#1174). No sign-in: the address holds the secret of one connection. */
@ApiTags('public')
@Controller('public/crm/marketplaces')
// The limit that counts is per connection: a marketplace sends for many shops from few addresses.
@Throttle({ global: { limit: 600, ttl: 60_000 } })
export class PublicMarketplacesController {
  constructor(private readonly doors: MarketplaceDoors) {}

  @Public()
  @SystemAccess('A marketplace sends an enquiry to the secret address of a connection, which names its company')
  @Post(':key/:secret')
  @HttpCode(200)
  @ApiOperation({ summary: 'A marketplace sends an enquiry' })
  async post(@Param('key') key: string, @Param('secret') secret: string, @Body() body: unknown, @Query() query: Row, @Res() res: Response) {
    answer(res, await this.doors.receive(key, secret, isRow(body) ? body : {}, query ?? {}));
  }

  /** JustDial puts the enquiry into the address. What stands there is kept out of the log (`redact-url.ts`). */
  @Public()
  @SystemAccess('A marketplace sends an enquiry to the secret address of a connection, which names its company')
  @Get(':key/:secret')
  @ApiOperation({ summary: 'A marketplace sends an enquiry in the address' })
  async get(@Param('key') key: string, @Param('secret') secret: string, @Query() query: Row, @Res() res: Response) {
    answer(res, await this.doors.receive(key, secret, {}, query ?? {}));
  }
}
