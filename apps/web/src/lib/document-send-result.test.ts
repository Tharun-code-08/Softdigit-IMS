import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { EMAIL_RECIPIENT_MISSING, EMAIL_SENDER_SETUP_PATH, isRecipientMissing, relayNote, relayToastOptions, toastDocumentSent } from './document-send-result';
import { getApiErrorCode } from './api-error';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), message: vi.fn(), error: vi.fn() } }));

describe('document send result', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says nothing extra for mail from the workspace\'s own sender or address', () => {
    expect(relayNote({ sent: true, sentVia: 'own_smtp' })).toBeNull();
    expect(relayNote({ sent: true, sentVia: 'workspace' })).toBeNull();
    expect(relayNote({ sent: true, sentVia: 'own_domain' })).toBeNull();
    expect(relayNote({ sent: true })).toBeNull();
    const navigate = vi.fn();
    toastDocumentSent({ sent: true, sentVia: 'workspace' }, navigate);
    expect(toast.success).toHaveBeenCalledWith('Email sent with PDF attachment', expect.objectContaining({ description: undefined, action: undefined }));
  });

  it('explains the platform address and offers to set up a sender', () => {
    const navigate = vi.fn();
    toastDocumentSent({ sent: true, sentVia: 'relay' }, navigate, 'Invoice emailed');
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as [string, { description?: string; action?: { label: string; onClick: () => void } }];
    expect(message).toBe('Invoice emailed');
    expect(options.description).toMatch(/SoftdigitIMS address, under your business name/);
    expect(options.description).not.toMatch(/[<>]/); // no placeholder left in the text
    expect(options.action?.label).toBe('Set up sender');
    options.action?.onClick();
    expect(navigate).toHaveBeenCalledWith(EMAIL_SENDER_SETUP_PATH);
  });

  it('gives every send toast the same note: only for the platform address, with a longer stay and the setup action', () => {
    const navigate = vi.fn();
    expect(relayToastOptions({ sent: true, sentVia: 'own_domain' }, navigate)).toEqual({ description: undefined, action: undefined, duration: undefined });
    const relay = relayToastOptions({ sent: true, sentVia: 'relay' }, navigate);
    expect(relay).toMatchObject({ description: relayNote({ sent: true, sentVia: 'relay' }), duration: 10_000, action: { label: 'Set up sender' } });
    relay.action?.onClick();
    expect(navigate).toHaveBeenCalledWith(EMAIL_SENDER_SETUP_PATH);
  });

  it('keeps the queued and submitted lines as they were', () => {
    toastDocumentSent({ queued: true, message: 'Queued for delivery' }, vi.fn());
    expect(toast.message).toHaveBeenCalledWith('Queued for delivery');
    toastDocumentSent({}, vi.fn());
    expect(toast.success).toHaveBeenCalledWith('Email request submitted');
  });
});

describe('a send refused because nobody is on record to send to', () => {
  const refusal = (code: string) => ({ response: { status: 400, data: { success: false, error: { code, message: 'Customer email is missing.' } } } });

  it('is told apart by the API code, so the page can open the composer', () => {
    expect(EMAIL_RECIPIENT_MISSING).toBe('EMAIL_RECIPIENT_MISSING');
    expect(isRecipientMissing(refusal('EMAIL_RECIPIENT_MISSING'))).toBe(true);
    // Any other refusal (no sender set up, a blocked address, a limit) stays an error toast.
    expect(isRecipientMissing(refusal('BAD_REQUEST'))).toBe(false);
    expect(isRecipientMissing(refusal('INSUFFICIENT_STOCK'))).toBe(false);
  });

  it('reads the code from any error shape without throwing', () => {
    expect(getApiErrorCode(refusal('EMAIL_RECIPIENT_MISSING'))).toBe('EMAIL_RECIPIENT_MISSING');
    for (const odd of [undefined, null, 'oops', new Error('Network Error'), { response: {} }, { response: { data: 'text' } }, { response: { data: { error: 'flat' } } }, { response: { data: { error: { code: 42 } } } }]) {
      expect(getApiErrorCode(odd)).toBeUndefined();
      expect(isRecipientMissing(odd)).toBe(false);
    }
  });
});
