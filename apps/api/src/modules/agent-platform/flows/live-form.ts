import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import type { FlowEndpointResponse } from './endpoint/flow-endpoint.service';
import { flowsOpenTo } from './flow-access';
import { FlowSessionService } from './flow-session.service';
import { formInitData } from './form-init';

/**
 * What the live (endpoint-served) forms have in common. A screen's reply is shaped as the form is published: the starting
 * values go into `init_values` and an empty one is left out, so a required field opens clean (form-init.ts, the same as for
 * a form sent as a message). An error is shown on the screen it is on.
 */
export function liveShape(json: unknown, screen: string, data: object, error?: string): FlowEndpointResponse {
  const shaped = formInitData(json, screen, data as Record<string, unknown>);
  return { screen, data: { ...shaped, ...(error ? { error_message: error } : {}) } };
}

/** A starting point the form can show again after a problem: only strings, as the phone sent them. */
export const typedValue = (form: Record<string, unknown>, key: string): string => (typeof form[key] === 'string' ? (form[key] as string) : '');

/**
 * Opens one live form. A form is offered only when it has been switched on for the person's company: its Flow must be at Meta
 * (`<SETTING>_ID`), the endpoint must have its key, and the company must be named in `<SETTING>_COMPANY_IDS` (a comma-separated
 * list; empty means nobody, so setting the Flow's id alone never changes anyone's menu). `<SETTING>_MODE=draft` opens its
 * unpublished version to try it on a phone, for this form only (WHATSAPP_FLOWS_MODE applies to every form).
 */
export abstract class LiveFormGate {
  /** The settings' common start, for example WHATSAPP_FLOW_GOODS_ISSUE_V2. */
  protected abstract readonly setting: string;
  protected abstract readonly flowKey: string;
  protected abstract readonly firstScreen: string;
  protected abstract readonly cta: string;
  protected abstract readonly intro: string;

  protected constructor(
    protected readonly sessions: FlowSessionService,
    protected readonly config: ConfigService,
  ) {}

  protected flowId(): string {
    return this.config.get<string>(`${this.setting}_ID`)?.trim() ?? '';
  }

  protected mode(): 'draft' | 'published' {
    return this.config.get<string>(`${this.setting}_MODE`)?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** Whether this company is offered the live form. */
  isAvailable(companyId: string): boolean {
    const named = (this.config.get<string>(`${this.setting}_COMPANY_IDS`) ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    const endpointReady = Boolean(this.config.get<string>('WHATSAPP_FLOW_PRIVATE_KEY')?.trim());
    return Boolean(this.flowId()) && endpointReady && named.includes(companyId) && flowsOpenTo(this.config, companyId);
  }

  /** The form as a reply. The session starts with `context`; the endpoint fills in what it offers when the form opens. */
  protected async reply(link: UserChannelLink, conversationId: string, context: object): Promise<OutboundReply> {
    const { token } = await this.sessions.open({ link, conversationId, flowKey: this.flowKey, context: context as unknown as Prisma.InputJsonValue });
    // A live form's first screen comes from the endpoint when it opens, so no screen data is sent with the message.
    return { body: this.intro, flow: { flowKey: this.flowKey, flowId: this.flowId(), token, cta: this.cta, screen: this.firstScreen, data: {}, live: true, mode: this.mode() } };
  }
}
