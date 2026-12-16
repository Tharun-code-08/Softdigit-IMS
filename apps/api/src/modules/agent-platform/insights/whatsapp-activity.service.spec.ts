import { ACTIVITY_MAX_DAYS, activityDays, WhatsAppActivityService } from './whatsapp-activity.service';

const NOW = new Date('2026-12-16T10:00:00Z');

function build(data: { sessions?: unknown[]; lapsed?: unknown[]; tasks?: unknown[]; taskFailures?: unknown[]; messages?: unknown[]; messageFailures?: unknown[] } = {}) {
  const prisma = {
    whatsAppFlowSession: { groupBy: jest.fn().mockResolvedValueOnce(data.sessions ?? []).mockResolvedValueOnce(data.lapsed ?? []) },
    agentTask: { groupBy: jest.fn().mockResolvedValueOnce(data.tasks ?? []).mockResolvedValueOnce(data.taskFailures ?? []) },
    message: { groupBy: jest.fn().mockResolvedValueOnce(data.messages ?? []).mockResolvedValueOnce(data.messageFailures ?? []) },
  };
  return { service: new WhatsAppActivityService(prisma as never), prisma };
}
const n = (count: number) => ({ _count: { _all: count } });

describe('activityDays', () => {
  it('is a whole number of days from 1 to 90, as a number or text; anything else is a week', () => {
    expect([activityDays(1), activityDays('30'), activityDays(90), activityDays(7)]).toEqual([1, 30, 90, 7]);
    for (const bad of [0, 91, -3, 1.5, 'x', '', undefined, null, NaN]) expect(activityDays(bad)).toBe(7);
    expect(ACTIVITY_MAX_DAYS).toBe(90);
  });
});

describe('WhatsAppActivityService.summary', () => {
  it('asks for this company’s WhatsApp activity since the start of the period, nothing else', async () => {
    const h = build();
    const out = await h.service.summary('c1', 7, NOW);
    expect(out).toMatchObject({ days: 7, since: '2026-12-09T10:00:00.000Z', forms: [], drafts: [], failedDrafts: [], messages: [], failedMessages: [] });
    const since = new Date('2026-12-09T10:00:00Z');
    expect(h.prisma.whatsAppFlowSession.groupBy.mock.calls[0][0]).toMatchObject({ by: ['flowKey', 'status'], where: { companyId: 'c1', createdAt: { gte: since } } });
    expect(h.prisma.whatsAppFlowSession.groupBy.mock.calls[1][0].where).toMatchObject({ companyId: 'c1', status: 'OPEN', expiresAt: { lte: NOW } });
    expect(h.prisma.agentTask.groupBy.mock.calls[0][0].where).toMatchObject({ companyId: 'c1', createdAt: { gte: since }, conversation: { userChannelLink: { channel: 'WHATSAPP' } } });
    expect(h.prisma.agentTask.groupBy.mock.calls[1][0].where).toMatchObject({ status: 'FAILED', conversation: { userChannelLink: { channel: 'WHATSAPP' } } });
    expect(h.prisma.message.groupBy.mock.calls[0][0].where).toMatchObject({ direction: 'OUT', conversation: { companyId: 'c1', userChannelLink: { channel: 'WHATSAPP' } } });
    expect(h.prisma.message.groupBy.mock.calls[1][0].where).toMatchObject({ direction: 'OUT', status: 'FAILED' });
  });

  it('a period outside 1 to 90 days is a week', async () => {
    expect((await build().service.summary('c1', 500, NOW)).days).toBe(7);
  });

  it('counts forms by what became of them, and a form past its time that nobody answered is expired, not still open', async () => {
    const h = build({
      sessions: [
        { flowKey: 'purchase_order', status: 'SUBMITTED', ...n(8) },
        { flowKey: 'purchase_order', status: 'OPEN', ...n(3) },
        { flowKey: 'purchase_order', status: 'EXPIRED', ...n(1) },
        { flowKey: 'purchase_order', status: 'CANCELLED', ...n(2) },
        { flowKey: 'write_off', status: 'SUBMITTED', ...n(2) },
        { flowKey: 'mystery', status: 'SUBMITTED', ...n(1) },
      ],
      lapsed: [{ flowKey: 'purchase_order', ...n(2) }],
    });
    const out = await h.service.summary('c1', 7, NOW);
    expect(out.forms.map((f) => [f.key, f.label, f.opened, f.submitted, f.expired, f.cancelled, f.stillOpen])).toEqual([
      ['purchase_order', 'Purchase order', 14, 8, 3, 2, 1],
      ['write_off', 'Write-off', 2, 2, 0, 0, 0],
      ['mystery', 'mystery', 1, 1, 0, 0, 0],
    ]);
  });

  it('counts drafts by type and outcome, with a label a person knows', async () => {
    const h = build({
      tasks: [
        { type: 'reading.po', status: 'COMPLETED', ...n(9) },
        { type: 'reading.po', status: 'FAILED', ...n(1) },
        { type: 'reading.po', status: 'CANCELLED', ...n(2) },
        { type: 'reading.po', status: 'WAITING_APPROVAL', ...n(1) },
        { type: 'inventory.write_off', status: 'COMPLETED', ...n(3) },
        { type: 'something.new', status: 'COMPLETED', ...n(1) },
      ],
    });
    const out = await h.service.summary('c1', 7, NOW);
    expect(out.drafts.map((d) => [d.label, d.made, d.approved, d.failed, d.cancelled, d.waiting])).toEqual([
      ['Purchase order', 13, 9, 1, 2, 1],
      ['Write-off', 3, 3, 0, 0, 0],
      ['something.new', 1, 1, 0, 0, 0],
    ]);
  });

  it('lists failure reasons most frequent first, tidied: one line, with numbers and ids hidden', async () => {
    const h = build({
      taskFailures: [
        { type: 'sales.create_invoice', failureReason: 'Credit limit exceeded', ...n(1) },
        { type: 'inventory.create_stock_transfer', failureReason: 'Insufficient stock for posting', ...n(4) },
        { type: 'sales.create_invoice', failureReason: null, ...n(2) },
      ],
      messageFailures: [
        { type: 'document', error: 'Recipient +91 98000 01234 not on WhatsApp', ...n(2) },
        { type: 'text', error: 'Rate limit hit', ...n(5) },
      ],
    });
    const out = await h.service.summary('c1', 7, NOW);
    expect(out.failedDrafts.map((f) => [f.label, f.reason, f.count])).toEqual([['Stock transfer', 'Insufficient stock for posting', 4], ['Invoice', 'No reason recorded', 2], ['Invoice', 'Credit limit exceeded', 1]]);
    expect(out.failedMessages.map((f) => [f.label, f.error, f.count])).toEqual([['Text', 'Rate limit hit', 5], ['Documents (PDF)', 'Recipient … not on WhatsApp', 2]]);
  });

  it('counts messages sent and not delivered by kind, and keeps no text of any message', async () => {
    const h = build({ messages: [{ type: 'document', status: 'SENT', ...n(10) }, { type: 'document', status: 'DELIVERED', ...n(5) }, { type: 'document', status: 'FAILED', ...n(2) }, { type: 'flow', status: 'READ', ...n(4) }] });
    const out = await h.service.summary('c1', 7, NOW);
    expect(out.messages.map((m) => [m.label, m.sent, m.failed])).toEqual([['Documents (PDF)', 15, 2], ['Forms', 4, 0]]);
    const selects = JSON.stringify([h.prisma.message.groupBy.mock.calls, h.prisma.agentTask.groupBy.mock.calls]);
    expect(selects).not.toContain('"body"');
    expect(selects).not.toContain('"payload"');
  });
});
