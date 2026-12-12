import { allowanceWarning, UsageCommandService } from './usage-command.service';
import type { AllowanceView } from './user-allowance.service';

const view = (percentUsed: number, state: AllowanceView['state']): AllowanceView => ({ percentUsed, state, resetsAt: '2026-12-31T18:30:00.000Z' });
const link = { userId: 'user-1' } as never;

describe('UsageCommandService.detect', () => {
  const service = new UsageCommandService({} as never);

  it.each(['usage', 'Usage', 'limit', 'my limit', 'my AI limit', 'AI usage?', 'show my usage', 'check my ai quota', 'what is my allowance', 'usage left', 'how much AI is left', 'how much ai usage have i used?', 'how much of my limit is left?', 'please show my ai limit.'])(
    'answers "%s"',
    (text) => expect(service.detect(text)).toBe(true),
  );

  it.each(['what is the usage of this product', 'limit the stock to 5', 'show me stock', 'usage report for last month', 'increase my credit limit for Ravi', 'how much stock is left', 'set limit 10 for Acme', 'approve #3'])(
    'leaves "%s" to the assistant',
    (text) => expect(service.detect(text)).toBe(false),
  );
});

describe('UsageCommandService.reply', () => {
  const answer = async (v: AllowanceView) => new UsageCommandService({ view: jest.fn().mockResolvedValue(v) } as never).reply(link);

  it('says the share used and when it starts again, in India time, never money', async () => {
    const out = await answer(view(34, 'ok'));
    expect(out.body).toContain('34%');
    expect(out.body).toContain('1 January');
    expect(out.body).toMatch(/web assistant, the phone app and WhatsApp/);
    expect(out.body).not.toMatch(/\$|USD|₹|cents/i);
  });

  it('adds that photos use it fastest once it is nearly used', async () => {
    expect((await answer(view(86, 'near'))).body).toMatch(/photos uses it fastest/i);
  });

  it('says it is used up, and what still works', async () => {
    const out = await answer(view(100, 'reached'));
    expect(out.body).toMatch(/used all of this month/);
    expect(out.body).toContain('1 January');
  });
});

describe('allowanceWarning', () => {
  it('warns once, on the turn that crosses 80%', () => {
    expect(allowanceWarning(70, view(83, 'near'))).toMatch(/83%.*1 January/);
  });
  it('says nothing when the turn started above 80%, stayed below it, or ended at 100%', () => {
    expect(allowanceWarning(85, view(90, 'near'))).toBeNull();
    expect(allowanceWarning(10, view(40, 'ok'))).toBeNull();
    expect(allowanceWarning(70, view(100, 'reached'))).toBeNull();
  });
});
