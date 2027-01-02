import { TenantContext } from '@/common/tenant/tenant-context';
import { REPLIES } from '../ai/ai-orchestrator.service';
import { TurnRecoveryService } from './turn-recovery.service';

const START = new Date('2027-01-04T06:00:00Z');
const minutesBefore = (minutes: number) => new Date(START.getTime() - minutes * 60_000);
const question = (turnId: string, minutes: number, payload: unknown = null) => ({ turnId, createdAt: minutesBefore(minutes), payload, conversationId: `chat-of-${turnId}`, conversation: { companyId: `company-of-${turnId}` } });
const paper = (attempt: string) => ({ paper: { attempt, keys: [], names: [] } });

function build({ pending = [] as unknown[], held = [] as string[], photos = [] as string[], queued = [] as string[], setting = undefined as string | undefined } = {}) {
  const findMany = jest.fn(async ({ where }: { where: { outcome: string | null } }) => (where.outcome === 'PENDING' ? pending : photos.map((turnId) => ({ turnId }))));
  const companies: Array<string | null | undefined> = [];
  const chats = {
    endUnanswered: jest.fn(async (_input: { chatId: string; turnId: string; text: string }) => {
      companies.push(TenantContext.get()?.companyId);
      return true;
    }),
  };
  const allowance = { turnsHeldBefore: jest.fn().mockResolvedValue(held), settleTurns: jest.fn(async (turnIds: string[]) => turnIds.length) };
  const papers = { isQueued: jest.fn(async (attempt: string) => queued.includes(attempt)) };
  const service = new TurnRecoveryService({ message: { findMany } } as never, { get: () => setting } as never, chats as never, allowance as never, papers as never);
  return { service, findMany, chats, allowance, companies, ended: () => chats.endUnanswered.mock.calls.map(([input]) => input.turnId) };
}

describe('what a stopped server left open', () => {
  it('is ended, so that it can be asked again at once: the question with words, and its hold', async () => {
    const h = build({ pending: [question('t1', 1)], held: ['t1', 'wa-text'] });
    expect(await h.service.endUnfinished(START)).toEqual({ holds: 2, questions: 1 });
    expect(h.chats.endUnanswered).toHaveBeenCalledWith({ chatId: 'chat-of-t1', turnId: 't1', text: REPLIES.failure });
    expect(h.companies).toEqual(['company-of-t1']);
    expect(h.allowance.settleTurns).toHaveBeenCalledWith(['t1', 'wa-text'], START);
  });

  it('goes on where the queue has it: papers of the app and photos on WhatsApp, with their holds', async () => {
    const h = build({ pending: [question('p1', 1, paper('a1')), question('p2', 1, paper('a2'))], held: ['p1', 'p2', 'wa-photo'], photos: ['wa-photo'], queued: ['a1'] });
    await h.service.endUnfinished(START);
    // The job of the second one is gone.
    expect(h.ended()).toEqual(['p2']);
    expect(h.allowance.settleTurns).toHaveBeenCalledWith(['p2'], START);
  });

  it('leaves what was asked again since the start, and what is older than a day', async () => {
    const h = build({ pending: [question('again', 30, { askedAt: new Date(START.getTime() + 1_000).toISOString() }), question('old', 2 * 24 * 60), question('old-asked-again', 2 * 24 * 60, { askedAt: minutesBefore(3).toISOString() })] });
    await h.service.endUnfinished(START);
    expect(h.ended()).toEqual(['old-asked-again']);
    expect(h.findMany.mock.calls[0][0].where).toMatchObject({ direction: 'IN', outcome: 'PENDING', createdAt: { lt: START }, conversation: { deletedAt: null } });
  });

  it('is ended for the others when one of them fails', async () => {
    const h = build({ pending: [question('t1', 1), question('t2', 1)] });
    h.chats.endUnanswered.mockRejectedValueOnce(new Error('down'));
    expect(await h.service.endUnfinished(START)).toEqual({ holds: 0, questions: 1 });
    expect(h.ended()).toEqual(['t1', 't2']);
  });
});

describe('at the start of the API', () => {
  it('only what is older than this process is looked at', async () => {
    const h = build();
    const end = jest.spyOn(h.service, 'endUnfinished');
    await h.service.onApplicationBootstrap();
    const [before] = end.mock.calls[0];
    expect(Math.abs(before.getTime() - (Date.now() - process.uptime() * 1_000))).toBeLessThan(5_000);
  });

  it('nothing is ended where more than one process answers, and a fault does not stop the start', async () => {
    const off = build({ setting: 'false' });
    await off.service.onApplicationBootstrap();
    expect(off.findMany).not.toHaveBeenCalled();
    const h = build({ setting: 'true' });
    h.findMany.mockRejectedValue(new Error('database is down'));
    await expect(h.service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(h.findMany).toHaveBeenCalled();
  });
});
