import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { EMAIL_SENDER_SETUP_PATH } from './document-send-result';
import { toastQuotationSent } from './quotation-sent-toast';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), message: vi.fn(), error: vi.fn() } }));

const lastToast = () => {
  const [message, options] = vi.mocked(toast.success).mock.calls.at(-1) as [string, { description?: string; duration?: number; action?: { label: string; onClick: () => void } }];
  return { message, options };
};

describe('toastQuotationSent', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says who it went to and never names a sender it does not know', () => {
    toastQuotationSent({ emailDelivery: { to: 'ravi@example.com', sentVia: 'workspace' } }, vi.fn());
    const { message, options } = lastToast();
    expect(message).toBe('Sent to ravi@example.com — ask the customer to check spam/junk if not received.');
    expect(message).not.toMatch(/\bfrom\b/);
    expect(options).toMatchObject({ duration: 8000 });
    expect(options.description).toBeUndefined();
    expect(options.action).toBeUndefined();
  });

  it('explains the SoftdigitIMS address and offers to set up a sender when the platform address was used', () => {
    const navigate = vi.fn();
    toastQuotationSent({ emailDelivery: { to: 'ravi@example.com', sentVia: 'relay' } }, navigate, 'QT-0001: ');
    const { message, options } = lastToast();
    expect(message).toMatch(/^QT-0001: Sent to ravi@example.com/);
    expect(options.description).toMatch(/SoftdigitIMS address, under your business name/);
    expect(options.duration).toBe(10_000);
    expect(options.action?.label).toBe('Set up sender');
    options.action?.onClick();
    expect(navigate).toHaveBeenCalledWith(EMAIL_SENDER_SETUP_PATH);
  });

  it('says nothing about a sender when the quotation went out another way', () => {
    toastQuotationSent({ emailDelivery: { to: 'ravi@example.com' } }, vi.fn());
    expect(lastToast().options.description).toBeUndefined();
    toastQuotationSent({ whatsappDelivery: { to: '+919876543210' } }, vi.fn(), 'Revised QT-0002: ');
    expect(lastToast()).toMatchObject({ message: 'Revised QT-0002: Sent on WhatsApp to +919876543210.', options: { duration: 8000 } });
    expect(lastToast().options.description).toBeUndefined();
    toastQuotationSent({}, vi.fn());
    expect(lastToast().message).toBe('Quotation sent.');
  });
});
