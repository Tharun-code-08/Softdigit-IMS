import { Injectable } from '@nestjs/common';
import { AlertType, NotificationModule, NotificationPriority } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { recordKindOf } from '../tasks/task-records';

const KINDS: AlertType[] = [AlertType.ASSISTANT_PAPER_READ, AlertType.ASSISTANT_DRAFT_WAITING];
/** What a notice names as its record. */
const CHAT = 'AssistantChat';

/** Who is told, and about which of their chats. */
export type ToldOf = { userId: string; companyId: string; chatId: string };
export type NamedDraft = { type: string; taskNumber: number };
type Words = { type: AlertType; title: string; message: string };

/** "Purchase order draft #421"; a kind without a name of its own is just "Draft #421". */
export function draftName({ type, taskNumber }: NamedDraft): string {
  const words = type.startsWith('payments.') ? 'payment' : recordKindOf(type)?.replace(/-/g, ' ');
  return words ? `${words[0].toUpperCase()}${words.slice(1)} draft #${taskNumber}` : `Draft #${taskNumber}`;
}

/**
 * What Ask AI tells a person while they are not looking: their paper was read, and its draft still waits. The words here stand in
 * the list of notifications only; a phone's lock screen shows a fixed sentence (notifications/push/push-text.ts).
 */
@Injectable()
export class AssistantNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  paperRead(whom: ToldOf, outcome: { read: boolean; draft: NamedDraft | null }): Promise<void> {
    const type = AlertType.ASSISTANT_PAPER_READ;
    if (!outcome.read) return this.tell(whom, { type, title: 'Your paper could not be read', message: 'Open the chat to try again.' });
    return this.tell(whom, { type, title: 'Your paper is read', message: outcome.draft ? `${draftName(outcome.draft)} waits for your yes.` : 'Open the chat to see it.' });
  }

  /** Once for a draft: when this runs a second time, the first notice is found. */
  async draftWaiting(whom: ToldOf, draft: NamedDraft & { createdAt: Date }): Promise<void> {
    const type = AlertType.ASSISTANT_DRAFT_WAITING;
    const told = await this.prisma.notification.count({ where: { ...this.of(whom), type, createdAt: { gte: draft.createdAt } } });
    if (told) return;
    await this.tell(whom, { type, title: 'A draft is waiting for your yes', message: `${draftName(draft)} is not approved yet.` });
  }

  private of({ userId, companyId, chatId }: ToldOf) {
    return { userId, companyId, referenceType: CHAT, referenceId: chatId };
  }

  /** One unread notice for a chat: a new one takes the place of an older one that nobody has read. */
  private async tell(whom: ToldOf, { type, title, message }: Words): Promise<void> {
    await this.prisma.notification.deleteMany({ where: { ...this.of(whom), type: { in: KINDS }, isRead: false } });
    await this.notifications.create(
      { userId: whom.userId, title, message, type, module: NotificationModule.SYSTEM, priority: NotificationPriority.NORMAL, referenceType: CHAT, referenceId: whom.chatId, deepLink: `/?assistant=${whom.chatId}` },
      null,
      whom.companyId,
    );
  }
}
