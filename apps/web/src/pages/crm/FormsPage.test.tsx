import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { SHOP, answerGet, ok, setup, show, signIn } from '@/features/crm/test-kit';
import type { FormContent, LeadForms } from '@/features/crm/types';
import { FormsPage } from './FormsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { baseURL: '/api/v1' } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const content: FormContent = {
  language: 'en', title: 'Tell us', intro: '', button: 'Send', thanks: 'Thanks', labels: { name: 'Your name', phone: 'Phone', email: 'Email', city: 'City', message: 'Need', files: 'Files' },
  askEmail: true, askCity: false, askMessage: true, askFiles: false, questions: [{ label: 'Size', choices: ['Small', 'Big'], required: false }], ticks: [],
};
const forms = (more: Partial<LeadForms> = {}): LeadForms => ({
  base: 'https://api.shop.test', protection: true, files: false, doors: { forms: true, hooks: true, googleLeads: false }, sources: [{ key: 'website', name: 'Website' }],
  forms: [{ id: 'f1', name: 'Website enquiry', shopId: SHOP.id, sourceKey: 'website', campaign: null, active: true, content, path: '/api/v1/public/crm/forms/abc', hookSet: false, googleSet: false, whatsappLink: null, received: 3, waiting: 0, failed: 0, tests: 0 }],
  ...more,
});

let now: LeadForms;
beforeEach(() => {
  // The switch measures itself; the test screen has nothing to measure with.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.clearAllMocks();
  now = forms();
  signIn({ role: 'OWNER', permissions: ['crm_lead:read', 'crm_config:write'] });
  answerGet(api.get, { '/crm/setup': setup({ features: { ...setup().document.features, forms: true, hooks: true } }), '/crm/forms': () => now });
  api.put.mockResolvedValue(ok({ id: 'f1' }));
  api.post.mockResolvedValue(ok({ id: 'f2', secret: 's3cret', path: '/api/v1/public/crm/hooks/abc/s3cret' }));
});
const open = () => show('/crm/forms', { '/crm/forms': <FormsPage /> });

describe('lead forms', () => {
  it('shows the link with the address of the server, and a secret address only once it is made', async () => {
    open();
    expect(await screen.findByLabelText('Link to the form')).toHaveValue('https://api.shop.test/api/v1/public/crm/forms/abc');
    expect((screen.getByLabelText('To put it on your website') as HTMLInputElement).value).toContain('utm_campaign');
    expect(screen.queryByText('Google Ads lead form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Make the secret address' }));
    expect(await screen.findByLabelText('Address to send to (POST)')).toHaveValue('https://api.shop.test/api/v1/public/crm/hooks/abc/s3cret');
    expect(api.post).toHaveBeenCalledWith('/crm/forms/f1/secret', { kind: 'hook' });
  });

  it('saves a changed form with its questions, and leaves out rows that stayed empty', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change Website enquiry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a tick' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(api.put.mock.calls[0][0]).toBe('/crm/forms/f1');
    expect(api.put.mock.calls[0][1]).toMatchObject({
      name: 'Website enquiry', shopId: SHOP.id, active: true,
      content: { questions: [{ label: 'Size', choices: ['Small', 'Big'] }], ticks: [{ channel: 'WHATSAPP', purpose: 'PROMOTION', text: 'You may send me offers by WhatsApp' }] },
    });
  });

  it('keeps a condition on its question when one above is removed', async () => {
    const questions = [{ label: 'Colour', choices: ['Red'], required: false }, { label: 'Size', choices: ['Small', 'Big'], required: false }, { label: 'Which lift?', choices: [], required: false, showIf: { question: 1, is: 'Big' } }];
    now = forms({ forms: [{ ...forms().forms[0], content: { ...content, questions } }] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change Website enquiry' }));
    // Only a question under one with choices can depend on it, and one that is depended on stays always asked.
    expect(screen.queryByLabelText('When question 1 is asked')).toBeNull();
    expect(screen.queryByLabelText('When question 2 is asked')).toBeNull();
    expect(screen.getByLabelText('When question 3 is asked')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(api.put.mock.calls[0][1].content.questions).toEqual([
      { label: 'Size', choices: ['Small', 'Big'], required: false },
      { label: 'Which lift?', choices: [], required: false, showIf: { question: 0, is: 'Big' } },
    ]);
  });

  it('says why a form cannot be opened without the spam check', async () => {
    now = forms({ protection: false, forms: [] });
    open();
    expect(await screen.findByText(/a form cannot be opened yet/)).toBeInTheDocument();
  });

  it('makes a chat box for the website, also where there are no forms', async () => {
    const chats = { base: 'https://api.shop.test', protection: true, boxes: [{ id: 'b1', name: 'Main site', shopId: SHOP.id, active: true, colour: '#1d4ed8', greeting: 'Hello', consent: 'You may answer me.', origins: ['https://shop.test'], path: '/api/v1/public/crm/chat/abc/box.js', chats: 2 }] };
    answerGet(api.get, { '/crm/setup': setup({ features: { ...setup().document.features, forms: false, hooks: false, googleLeads: false, inbox: true, siteChat: true } }), '/crm/site-chats': chats });
    open();
    expect(await screen.findByLabelText('To put it on your website')).toHaveValue('<script src="https://api.shop.test/api/v1/public/crm/chat/abc/box.js" async></script>');
    expect(screen.queryByRole('button', { name: 'New form' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change Main site' }));
    fireEvent.change(screen.getByLabelText('Addresses of your website, one on each line'), { target: { value: 'https://shop.test\nhttps://www.shop.test\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/site-chats/b1', { name: 'Main site', active: true, colour: '#1d4ed8', greeting: 'Hello', consent: 'You may answer me.', shopId: SHOP.id, origins: ['https://shop.test', 'https://www.shop.test'] }));
  });
});
