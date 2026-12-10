import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { EMAIL_SENDER_SETUP_PATH, relayNote, toastDocumentSent } from './document-send-result';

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

  it('keeps the queued and submitted lines as they were', () => {
    toastDocumentSent({ queued: true, message: 'Queued for delivery' }, vi.fn());
    expect(toast.message).toHaveBeenCalledWith('Queued for delivery');
    toastDocumentSent({}, vi.fn());
    expect(toast.success).toHaveBeenCalledWith('Email request submitted');
  });
});
