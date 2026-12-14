import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EMAIL_PREVIEWS } from '../../common/mail/design/previews';
import { MailService } from '../../common/mail/mail.service';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformCommunicationsService } from './platform-communications.service';

/** One send at a time per admin, at most every 2 minutes: 30+ emails each time. */
const SEND_COOLDOWN_MS = 2 * 60_000;

/**
 * Email designs live in code, so their version is a fingerprint of what they render with the
 * sample data: it changes exactly when a design or its wording changes (release 7).
 */
export function designVersion(email: { subject: string; text: string; html: string }): string {
  return createHash('sha256').update(email.subject).update('\n').update(email.text).update('\n').update(email.html).digest('hex').slice(0, 12);
}

/**
 * Platform admin: every email the product sends, with sample data, to look at in the browser or
 * to receive in a real inbox (Gmail, Outlook) before a design change goes out. Nothing here
 * touches a workspace's data.
 */
@ApiTags('platform')
@Controller('platform/email-previews')
@UseGuards(PlatformAdminGuard)
export class PlatformEmailPreviewsController {
  private readonly lastSend = new Map<string, number>();

  constructor(
    private readonly mail: MailService,
    private readonly comms: PlatformCommunicationsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Every email the product sends, with its kind and sample subject' })
  list() {
    return EMAIL_PREVIEWS.map((preview) => {
      const email = preview.render();
      return { id: preview.id, label: preview.label, kind: preview.kind, subject: email.subject, version: designVersion(email) };
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'One email rendered with sample data' })
  get(@Param('id') id: string) {
    const preview = EMAIL_PREVIEWS.find((p) => p.id === id);
    if (!preview) throw new NotFoundException('No such email');
    const email = preview.render();
    return { id: preview.id, label: preview.label, kind: preview.kind, version: designVersion(email), ...email };
  }

  @Post('send')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 3 } })
  @ApiOperation({ summary: 'Send every email (or the ones named) with sample data to the signed-in admin' })
  async send(@CurrentUser() admin: RequestUser, @Body() body: { ids?: string[] }) {
    const to = admin.email?.trim();
    if (!to) throw new BadRequestException('Your account has no email address.');
    if (!this.mail.isConfigured()) throw new BadRequestException('Platform email is not set up on this server.');
    const last = this.lastSend.get(to) ?? 0;
    if (Date.now() - last < SEND_COOLDOWN_MS) throw new BadRequestException('Wait two minutes between sends.');

    const wanted = Array.isArray(body?.ids) && body.ids.length ? new Set(body.ids) : null;
    const previews = EMAIL_PREVIEWS.filter((p) => !wanted || wanted.has(p.id));
    if (!previews.length) throw new BadRequestException('None of those emails exist.');
    this.lastSend.set(to, Date.now());

    let sent = 0;
    const failed: string[] = [];
    for (const preview of previews) {
      const email = preview.render();
      try {
        // Sample data only; still kept off the platform's BCC copy.
        await this.mail.sendPlatformMail({ template: 'email_preview', to, sensitive: true, subject: `[Preview] ${email.subject}`, text: email.text, html: email.html });
        sent += 1;
      } catch {
        failed.push(preview.id);
      }
    }
    await this.comms.previewSent(admin, previews.map((p) => p.id), sent, failed);
    return { to, sent, failed };
  }
}
