import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SALES_RIGHTS, answerGet, detail, ok, person, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import { choose } from '@/test/choose';
import { LeadPage } from './LeadPage';
import { PeoplePage } from './PeoplePage';
import { TemplatesPage } from './TemplatesPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const withEmail = (on = true) => setup({ features: { ...setup().document.features, comments: false, email: on, inbox: on } });
const template = { id: 't-1', name: 'Price list', subject: 'About {{need}}', body: 'Dear {{name}}' };
const permission = (state: 'YES' | 'NO' | 'UNKNOWN') => [{ channel: 'EMAIL' as const, purpose: 'ENQUIRY' as const, state, reason: '', at: null }];
const LEAD = '/crm/leads/l-ravi';
const answers = (more: object = {}) => ({ '/crm/setup': withEmail(), [LEAD]: detail({ email: 'ravi@example.com', permissions: permission('YES') }), [`${LEAD}/quotations`]: [], [`${LEAD}/automation-runs`]: [], [`${LEAD}/form`]: null, '/crm/email-templates': [template], '/crm/email-templates/t-1/filled': { subject: 'About 20 chairs', text: 'Dear Ravi' }, ...more });
const open = (more: object = {}) => {
  answerGet(api.get, answers(more));
  show(LEAD, { '/crm/leads/:id': <LeadPage /> });
};
const write = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Email' }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
});

describe('writing an email', () => {
  it('fills in a template, lets staff change it, and sends it once also after a failure', async () => {
    open();
    const dialog = await write();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(within(dialog).getByText('Type a subject')).toBeInTheDocument();
    await waitFor(() => choose(within(dialog).getByRole('combobox', { name: 'Template' }), 'Price list'));
    await waitFor(() => expect(within(dialog).getByLabelText('Subject')).toHaveValue('About 20 chairs'));
    fireEvent.change(within(dialog).getByLabelText('Text'), { target: { value: 'Dear Ravi, here is the list.' } });
    api.post.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(ok({ chatId: 'p-1', status: 'SENT', error: null }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Send' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByRole('link', { name: 'Open the chat' })).toHaveAttribute('href', '/crm/inbox/p-1');
    const [first, again] = api.post.mock.calls;
    expect(first).toEqual(['/crm/emails', { leadId: 'l-ravi', subject: 'About 20 chairs', text: 'Dear Ravi, here is the list.', key: expect.any(String) }]);
    expect(again[1].key).toBe(first[1].key);
  });

  it('says when a mail was refused, and then tries with a new key', async () => {
    open();
    const dialog = await write();
    fireEvent.change(within(dialog).getByLabelText('Subject'), { target: { value: 'Hello' } });
    fireEvent.change(within(dialog).getByLabelText('Text'), { target: { value: 'There' } });
    api.post.mockResolvedValue(ok({ chatId: 'p-1', status: 'FAILED', error: 'No such address' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByText('It was not sent: No such address')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1][1].key).not.toBe(api.post.mock.calls[0][1].key);
  });

  it('is not offered without an address or while email is off, and not sent to whoever said stop', async () => {
    open({ [LEAD]: detail({ email: 'ravi@example.com', permissions: permission('NO') }) });
    const dialog = await write();
    expect(within(dialog).getByText('This person asked for no more emails.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it.each([['no address', { [LEAD]: detail() }], ['email off', { '/crm/setup': withEmail(false) }]])('has no button with %s', async (_why, more) => {
    open(more);
    await screen.findByRole('heading', { level: 1, name: 'Ravi Kumar' });
    expect(screen.queryByRole('button', { name: 'Email' })).toBeNull();
  });

  it('writes to a person without a lead', async () => {
    answerGet(api.get, answers({ '/crm/people/c-ravi': person({ email: 'ravi@example.com', permissions: permission('UNKNOWN') }) }));
    show('/crm/people/c-ravi', { '/crm/people/:id?': <PeoplePage /> });
    const dialog = await write();
    expect(within(dialog).getByText(/We do not know whether this person agreed/)).toBeInTheDocument();
    await waitFor(() => choose(within(dialog).getByRole('combobox', { name: 'Template' }), 'Price list'));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/crm/email-templates/t-1/filled', { params: { contactId: 'c-ravi' } }));
  });
});

describe('email templates', () => {
  const list = (rights: string[]) => {
    signIn({ permissions: rights });
    answerGet(api.get, { ...answers(), '/crm/templates': [] });
    show('/crm/templates?view=email', { '/crm/templates': <TemplatesPage /> });
  };

  it('are written and changed by who may change the setup', async () => {
    list([...SALES_RIGHTS, 'crm_config:write']);
    fireEvent.click(await screen.findByRole('button', { name: 'Change Price list' }));
    const form = screen.getByRole('region', { name: 'Change the template' });
    fireEvent.change(within(form).getByLabelText('Text'), { target: { value: 'Dear {{nme}}' } });
    api.patch.mockRejectedValue(refusal(400, 'BAD_REQUEST', 'There is no blank {{nme}}'));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(form).findByText('There is no blank {{nme}}')).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledWith('/crm/email-templates/t-1', { name: 'Price list', subject: 'About {{need}}', body: 'Dear {{nme}}' });
  });

  it('are only read by others', async () => {
    list(SALES_RIGHTS);
    expect(await screen.findByText('Price list')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change|Remove|Save/ })).toBeNull();
  });
});
