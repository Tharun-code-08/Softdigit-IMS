import { MOBILE_APP_CLIENT } from '@/common/auth/app-session';
import { RequestContextStore } from '@/common/context/request-context';
import { AssistantTurnService } from './assistant-turn.service';

const user = { id: 'u1', companyId: 'c1' } as never;
const key = '6f1c2f9e-0a41-4f6a-9d2b-3c1d5e7a8b90';

function build(dropped: { taskNumber: number; type: string } | null) {
  const userMessage = { id: 'm1', createdAt: '2027-01-01T00:00:00.000Z' };
  const chats = {
    beginTurn: jest.fn().mockResolvedValue({ state: 'new', chat: { id: 'chat-1', title: 'PO' }, turnId: 'turn-1', userMessage }),
    history: jest.fn().mockResolvedValue([]),
    finishTurn: jest.fn(async (_user: unknown, input: { text: string }) => ({ id: 'm2', text: input.text })),
  };
  const orchestrator = { respondInApp: jest.fn().mockResolvedValue({ status: 'ok', reply: 'Drafted.' }) };
  const guard = { inCooldown: jest.fn().mockResolvedValue(false), strike: jest.fn() };
  const drafts = {
    waiting: jest.fn().mockResolvedValue({ id: 'old', type: 'purchase.create_po', taskNumber: 12, chatId: 'chat-0' }),
    replacedSince: jest.fn().mockResolvedValue(dropped),
    pending: jest.fn().mockResolvedValue(null),
  };
  const allowance = { view: jest.fn().mockResolvedValue({ percent: 1 }) };
  const service = new AssistantTurnService(chats as never, orchestrator as never, guard as never, drafts as never, allowance as never);
  return { service, chats, drafts };
}

const ask = (service: AssistantTurnService) => service.ask(user, { clientKey: key, message: 'make a PO' });
const fromPhone = <T>(run: () => Promise<T>) => RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, run);

describe('a question whose draft drops an earlier one', () => {
  const dropped = { taskNumber: 12, type: 'purchase.create_po' };

  it('says which draft, and in the phone app says it in the reply too', async () => {
    const h = build(dropped);
    const out = await fromPhone(() => ask(h.service));
    expect(out.replacedDraft).toEqual(dropped);
    expect(out.message).toMatchObject({ text: 'Drafted.\n\nThis replaces draft #12, which can no longer be approved.' });
    expect(h.drafts.replacedSince).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }));
  });

  it('leaves the website reply as it was', async () => {
    const out = await ask(build(dropped).service);
    expect(out.replacedDraft).toEqual(dropped);
    expect(out.message).toMatchObject({ text: 'Drafted.' });
  });

  it('says nothing when the earlier draft still stands', async () => {
    const out = await fromPhone(() => ask(build(null).service));
    expect(out).not.toHaveProperty('replacedDraft');
    expect(out.message).toMatchObject({ text: 'Drafted.' });
  });

  it('still answers when the waiting draft cannot be looked up', async () => {
    const h = build(dropped);
    h.drafts.waiting.mockRejectedValue(new Error('down'));
    const out = await fromPhone(() => ask(h.service));
    expect(out).not.toHaveProperty('replacedDraft');
    expect(out.status).toBe('ok');
  });
});
