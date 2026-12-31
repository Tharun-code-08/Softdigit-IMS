import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { verifyMetaSignature } from '../../agent-platform/channels/whatsapp/whatsapp-signature.util';
import { IntakeService } from '../forms/intake.service';
import { PublicFormsService } from '../forms/public-forms.service';
import { noticesOf } from './meta-payload';

/**
 * Where Meta says that somebody filled in a lead form. One call can tell of the Pages of several companies, and Meta
 * repeats a call that fails: a Page nobody listens to is passed over, and only a failed save fails the call.
 */
@Injectable()
export class MetaWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly doors: PublicFormsService,
    private readonly intake: IntakeService,
    private readonly config: ConfigService,
  ) {}

  /** Meta's check, when the address is entered, that it is ours. */
  verify(mode: unknown, token: unknown, challenge: unknown): string {
    const expected = this.config.get<string>('META_LEADS_VERIFY_TOKEN')?.trim();
    if (mode === 'subscribe' && expected && token === expected) return typeof challenge === 'string' ? encodeURIComponent(challenge) : ''; // Meta sends a number, which stays as it is.
    throw new ForbiddenException('Webhook verification failed');
  }

  async receive(raw: Buffer | undefined, signature: string | undefined): Promise<void> {
    if (!raw || !verifyMetaSignature(raw, signature, this.config.get<string>('WHATSAPP_APP_SECRET')?.trim() ?? '')) throw new UnauthorizedException('Invalid webhook signature');
    for (const notice of noticesOf(raw)) {
      const page = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmMetaPage.findUnique({ where: { pageId: notice.pageId }, include: { form: true } }));
      if (!page?.form || !(await this.doors.takes(page.companyId, page.form.shopId, 'metaLeads'))) continue;
      await this.intake.keep({
        form: page.form,
        via: 'META',
        externalId: notice.leadgenId,
        typed: { name: '', phone: null, email: null, city: null, message: null, answers: [], campaign: null, ticks: [], textVersion: null, metaPage: page.pageId, unread: true },
      });
    }
  }
}
