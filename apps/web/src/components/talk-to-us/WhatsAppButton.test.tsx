import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { WhatsAppButton } from './WhatsAppButton';
import { salesWhatsAppUrl } from '@/lib/talk-to-us';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const TEXT = 'Hi%2C%20I%20would%20like%20to%20know%20more%20about%20SoftdigitIMS';

describe('WhatsApp button', () => {
  it('opens a chat with the sales number in a new tab, safely', () => {
    vi.stubEnv('VITE_SALES_WHATSAPP', '919876543210');
    render(<WhatsAppButton />);
    const link = screen.getByRole('link', { name: 'Chat on WhatsApp' });
    expect(link).toHaveAttribute('href', `https://wa.me/919876543210?text=${TEXT}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows nothing when the number is not set', () => {
    vi.stubEnv('VITE_SALES_WHATSAPP', '');
    const { container } = render(<WhatsAppButton />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each(['+91 98765 43210', '98765abc', '1234567', '1234567890123456', 'wa.me/919876543210'])('ignores %s', (value) => {
    vi.stubEnv('VITE_SALES_WHATSAPP', value);
    const { container } = render(<WhatsAppButton />);
    expect(container).toBeEmptyDOMElement();
  });

  it('accepts 8 to 15 digits, with spaces around trimmed', () => {
    expect(salesWhatsAppUrl(' 12345678 ')).toContain('https://wa.me/12345678?');
    expect(salesWhatsAppUrl('123456789012345')).toContain('https://wa.me/123456789012345?');
    expect(salesWhatsAppUrl(undefined)).toBeNull();
  });
});
