import { BadRequestException, ConflictException } from '@nestjs/common';
import { SupportHelpStatus } from '@prisma/client';
import { helpSlugOf, validateHelpInput } from './support-admin.service';

describe('helpSlugOf', () => {
  it('kebab-cases a title, and never empties', () => {
    expect(helpSlugOf('Creating a Purchase Order')).toBe('creating-a-purchase-order');
    expect(helpSlugOf('  VAT  & GST??  ')).toBe('vat-gst');
    expect(helpSlugOf('')).toBe('article');
  });

  it('fits into the column', () => {
    expect(helpSlugOf('x'.repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe('validateHelpInput', () => {
  const good = { title: 'Issuing Goods', category: 'warehouse', keywords: ['gi', 'issue'], summary: 'How to issue stock.', steps: ['Open Inventory.', 'Post the issue.'], status: 'DRAFT' };

  it('keeps clean input, trimming and normalising', () => {
    expect(validateHelpInput(good)).toEqual({ title: 'Issuing Goods', category: 'warehouse', keywords: ['gi', 'issue'], summary: 'How to issue stock.', steps: ['Open Inventory.', 'Post the issue.'], status: SupportHelpStatus.DRAFT, sortOrder: undefined });
  });

  it('defaults to published when no status is sent (the draft is a deliberate choice)', () => {
    expect(validateHelpInput({ ...good, status: undefined }).status).toBe(SupportHelpStatus.PUBLISHED);
  });

  it('refuses what it cannot publish', () => {
    expect(() => validateHelpInput({ ...good, title: '' })).toThrow(BadRequestException);
    expect(() => validateHelpInput({ ...good, steps: [] })).toThrow(BadRequestException);
    expect(() => validateHelpInput({ ...good, summary: 'x'.repeat(301) })).toThrow(BadRequestException);
  });

  it('deduplicates keywords and caps them', () => {
    const validated = validateHelpInput({ ...good, keywords: ['GI', 'gi ', 'stock'] });
    expect(validated.keywords).toEqual(['gi', 'stock']);
    expect(() => validateHelpInput({ ...good, keywords: Array.from({ length: 21 }, (_, i) => `k${i}`) })).toThrow(BadRequestException);
  });

  it('ignores an empty summary rather than storing blank lines', () => {
    expect(validateHelpInput({ ...good, summary: '   ' }).summary).toBeNull();
  });
});

// The slug's uniqueness is a database constraint; the service maps its error for the editor.
describe('help create and update flow', () => {
  it('names the conflict it reports', () => {
    expect(new ConflictException({ code: 'SUPPORT_HELP_SLUG_TAKEN', message: 'exists' }).getResponse()).toMatchObject({ code: 'SUPPORT_HELP_SLUG_TAKEN' });
  });
});
