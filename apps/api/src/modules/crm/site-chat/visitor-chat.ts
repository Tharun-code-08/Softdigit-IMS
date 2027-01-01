import type { Prisma } from '@prisma/client';
import { parseConsentKeyword } from '../../../common/workflow-engine/consent';

/**
 * Whether the visitor of a website chat asked for no more in it. It is read from their last message and kept nowhere
 * else: the phone number they typed is not checked, so a "stop" here must not stop the messages of whoever has it.
 * Whatever they write after it opens the chat again.
 */
export async function visitorStopped(db: Prisma.TransactionClient, conversationId: string): Promise<boolean> {
  const last = await db.crmMessage.findFirst({ where: { conversationId, direction: 'IN' }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], select: { body: true } });
  return last !== null && parseConsentKeyword(last.body) === 'OPT_OUT';
}
