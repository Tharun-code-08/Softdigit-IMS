import { Injectable, Logger } from '@nestjs/common';
import type { Conversation, UserChannelLink, WhatsAppFlowSession } from '@prisma/client';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { LinkService } from '../link/link.service';
import { FlowFormRegistry, INACTIVE_REPLY, SOMETHING_WRONG_REPLY } from './flow-form';
import type { SessionProblem } from './flow-session.service';

/** What to tell someone whose form could not be taken, or nothing: a repeat of an answer already taken is not worth a message. */
export const SESSION_PROBLEM_REPLY: Record<SessionProblem, string | null> = {
  unknown: 'I don’t recognise that form any more. Open the menu and start again.',
  expired: 'That form was open for too long. Open the menu and start again.',
  cancelled: 'You opened a newer form after that one, so I used the newer one. Please fill in that one.',
  // Already taken (a repeated delivery), or sent from a number it was not meant for: no reply, so neither can be used to probe.
  used: null,
  other_number: null,
};

/**
 * Hands a finished WhatsApp form to the handler of its kind. The session was used up before this: the form is known, its owner
 * is the linked person, and it is theirs to answer. Here the person must still be active, and a handler that fails is answered in
 * a line, never with an error. What the answer means, and every check on it, belongs to the handler.
 */
@Injectable()
export class FlowAnswerService {
  private readonly logger = new Logger(FlowAnswerService.name);

  constructor(
    private readonly links: LinkService,
    private readonly forms: FlowFormRegistry,
  ) {}

  /** The reply to a form's answer. Never throws. */
  async handle(link: UserChannelLink, conversation: Conversation, session: WhatsAppFlowSession, answer: Record<string, unknown>): Promise<OutboundReply> {
    try {
      const user = await this.links.buildRequestUser(link);
      if (!user) return { body: INACTIVE_REPLY };
      const handler = this.forms.get(session.flowKey);
      if (!handler) {
        this.logger.warn(`No handler for the form "${session.flowKey}" (link ${link.id})`);
        return { body: SOMETHING_WRONG_REPLY };
      }
      return await handler.handle({ link, conversation, session, answer, user });
    } catch (err) {
      this.logger.error(`Could not take a ${session.flowKey} form for link ${link.id}: ${err instanceof Error ? err.message : String(err)}`);
      return { body: SOMETHING_WRONG_REPLY };
    }
  }

  /** The reply for a message that is not a usable form (no token, not JSON). */
  static unreadable(): OutboundReply {
    return { body: SESSION_PROBLEM_REPLY.unknown! };
  }
}
