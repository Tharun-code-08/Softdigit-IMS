import { FlowAnswerService, SESSION_PROBLEM_REPLY } from './flow-answer.service';
import { FlowFormRegistry, approvalReply, problemList, type FlowFormHandler } from './flow-form';

const link = { id: 'link1', companyId: 'c1', userId: 'u1' } as never;
const conversation = { id: 'conv1' } as never;
const session = (flowKey = 'add_product') => ({ id: 's1', flowKey, context: null }) as never;
const user = { id: 'u1', companyId: 'c1', permissions: [] };

function build(options: { user?: unknown; handler?: Partial<FlowFormHandler> | null } = {}) {
  const links = { buildRequestUser: jest.fn().mockResolvedValue(options.user === undefined ? user : options.user) };
  const forms = new FlowFormRegistry();
  const handler = { key: 'add_product', handle: jest.fn().mockResolvedValue({ body: 'from the handler' }), ...options.handler };
  if (options.handler !== null) forms.register(handler as FlowFormHandler);
  return { service: new FlowAnswerService(links as never, forms), links, handler };
}

describe('FlowAnswerService: hands a finished form to the handler of its kind', () => {
  it('gives it the person, the chat, the session and the values', async () => {
    const h = build();
    const sess = session();
    await expect(h.service.handle(link, conversation, sess, { name: 'Rice' })).resolves.toEqual({ body: 'from the handler' });
    expect(h.handler.handle).toHaveBeenCalledWith({ link, conversation, session: sess, answer: { name: 'Rice' }, user });
  });

  it('a person whose account is no longer active gets nothing made', async () => {
    const h = build({ user: null });
    await expect(h.service.handle(link, conversation, session(), {})).resolves.toEqual({ body: expect.stringContaining('no longer active') });
    expect(h.handler.handle).not.toHaveBeenCalled();
  });

  it('a form of a kind nobody handles makes nothing', async () => {
    const h = build();
    await expect(h.service.handle(link, conversation, session('something_else'), {})).resolves.toEqual({ body: expect.stringContaining('try again from the menu') });
    expect(h.handler.handle).not.toHaveBeenCalled();
  });

  it('never throws: a failing handler is answered in a line', async () => {
    const h = build({ handler: { handle: jest.fn().mockRejectedValue(new Error('database is down')) } });
    await expect(h.service.handle(link, conversation, session(), {})).resolves.toEqual({ body: expect.stringContaining('could not use that form') });
    const lookup = build();
    lookup.links.buildRequestUser.mockRejectedValue(new Error('db'));
    await expect(lookup.service.handle(link, conversation, session(), {})).resolves.toEqual({ body: expect.stringContaining('could not use that form') });
  });
});

describe('FlowFormRegistry', () => {
  const handler = (key: string) => ({ key, handle: jest.fn() }) as FlowFormHandler;

  it('finds a handler by its form key', () => {
    const forms = new FlowFormRegistry();
    const a = handler('add_product');
    const b = handler('edit_product');
    forms.register(a);
    forms.register(b);
    expect(forms.get('edit_product')).toBe(b);
    expect(forms.get('nothing')).toBeUndefined();
    expect(forms.keys()).toEqual(['add_product', 'edit_product']);
  });

  it('refuses two handlers for one form: an answer must have one meaning', () => {
    const forms = new FlowFormRegistry();
    forms.register(handler('add_product'));
    expect(() => forms.register(handler('add_product'))).toThrow(/already registered/);
  });
});

describe('what every form ends in', () => {
  it('the draft with Approve and Cancel for that task', () => {
    expect(approvalReply(31, 'draft summary')).toEqual({
      body: 'draft summary',
      buttons: [{ id: 'approve #31', title: '✅ Approve #31' }, { id: 'cancel #31', title: '❌ Cancel' }],
      prompt: 'Task #31: approve it?',
    });
  });

  it('keeps an approve button title to WhatsApp’s 20 characters', () => {
    const title = (approvalReply(123456789, 'x').buttons![0]).title;
    expect(title.length).toBeLessThanOrEqual(20);
  });

  it('lists problems one to a line', () => {
    expect(problemList(['a', 'b'])).toBe('• a\n• b');
  });
});

describe('what a person is told when a form cannot be taken', () => {
  it('speaks only when it helps: not for a repeat, and not for another number', () => {
    expect(SESSION_PROBLEM_REPLY.unknown).toContain('start again');
    expect(SESSION_PROBLEM_REPLY.expired).toContain('too long');
    expect(SESSION_PROBLEM_REPLY.cancelled).toContain('newer form');
    expect(SESSION_PROBLEM_REPLY.used).toBeNull();
    expect(SESSION_PROBLEM_REPLY.other_number).toBeNull();
  });
});
