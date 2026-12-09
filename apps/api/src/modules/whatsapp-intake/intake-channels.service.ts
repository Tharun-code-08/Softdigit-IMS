import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphClient } from '../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService } from '../whatsapp-business/whatsapp-business.service';
import { PLATFORM_CHANNEL, SERVICE_WINDOW_MS } from './intake.constants';
import { IntakeGraph, type ListRow, type ReplyButton } from './intake-graph';

export type OutboundMessage =
  | { text: string }
  | { text: string; buttons: ReplyButton[] }
  | { text: string; list: { button: string; rows: ListRow[] } };

/** Whether the 24-hour customer service window is open: the person wrote to us within the last day. */
export function windowOpen(lastInboundAt: Date | null | undefined, now = Date.now()): boolean {
  return Boolean(lastInboundAt) && now - lastInboundAt!.getTime() < SERVICE_WINDOW_MS;
}

/**
 * Sends the engine's replies on the number the person wrote to. Inside the 24-hour window that is a normal message
 * (text, buttons or a list); outside it only an approved template may go (WHATSAPP_INTAKE_TEMPLATE, with the message
 * as its one body parameter), and with none configured nothing is sent.
 */
@Injectable()
export class IntakeChannelsService {
  private readonly logger = new Logger(IntakeChannelsService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly metaGraph: MetaGraphClient,
  ) {}

  private read(key: string): string {
    return String(this.config.get<string>(key) ?? '').trim();
  }

  /** The Graph client for a number: the platform's from env, a workspace's own from its stored token. */
  async graphFor(companyId: string, channelKey: string): Promise<IntakeGraph | null> {
    if (channelKey === PLATFORM_CHANNEL) {
      const phoneNumberId = this.read('WHATSAPP_PHONE_NUMBER_ID');
      const accessToken = this.read('WHATSAPP_ACCESS_TOKEN');
      if (!phoneNumberId || !accessToken) return null;
      return new IntakeGraph({ apiUrl: (this.read('WHATSAPP_API_URL') || 'https://graph.facebook.com/v20.0').replace(/\/+$/, ''), phoneNumberId, accessToken });
    }
    const creds = await this.business.credentialsFor(companyId, 'invoice', { anyKind: true });
    if (!creds || creds.phoneNumberId !== channelKey) return null;
    return new IntakeGraph({ apiUrl: this.metaGraph.baseUrl(), phoneNumberId: creds.phoneNumberId, accessToken: creds.accessToken });
  }

  /** Sends a reply; false when it could not go (no credentials, window closed with no template, Meta refused). */
  async send(companyId: string, channelKey: string, to: string, message: OutboundMessage): Promise<boolean> {
    try {
      const graph = await this.graphFor(companyId, channelKey);
      if (!graph) return false;
      const session = await this.prisma.whatsAppIntakeSession.findUnique({
        where: { channelKey_phoneNumber: { channelKey, phoneNumber: to } },
        select: { lastInboundAt: true },
      });
      if (!windowOpen(session?.lastInboundAt)) {
        const template = this.read('WHATSAPP_INTAKE_TEMPLATE');
        if (!template) {
          this.logger.warn(`WhatsApp reply to a sender of company ${companyId} skipped: outside the 24-hour window and no WHATSAPP_INTAKE_TEMPLATE`);
          return false;
        }
        await graph.sendTemplate(to, template, this.read('WHATSAPP_INTAKE_TEMPLATE_LANG') || 'en', [message.text]);
        return true;
      }
      if ('buttons' in message) await graph.sendButtons(to, message.text, message.buttons);
      else if ('list' in message) await graph.sendList(to, message.text, message.list.button, message.list.rows);
      else await graph.sendText(to, message.text);
      return true;
    } catch (err) {
      this.logger.warn(`WhatsApp reply for company ${companyId} failed: ${(err as Error).message}`);
      return false;
    }
  }

  /** Where links in replies point (the web app). */
  webUrl(path: string): string {
    const origin = this.read('WEB_ORIGIN').split(',')[0]?.trim() ?? '';
    const base = (this.read('PUBLIC_WEB_URL') || origin || 'https://app.softdigitconsulting.com').replace(/\/+$/, '');
    return `${base}${path}`;
  }
}
