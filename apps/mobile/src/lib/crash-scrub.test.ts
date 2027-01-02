import { describe, expect, it } from 'vitest';
import { safeError, safeMessage, safeStack, scrubEvent, scrubText } from './crash-scrub';

describe('scrubText', () => {
  it('takes out addresses, e-mails, tokens, quoted data and numbers', () => {
    expect(scrubText('GET https://api.example.test/v1/customers?search=Ravi failed')).toBe('GET [address] failed');
    expect(scrubText('No account for ravi@example.test')).toBe('No account for [email]');
    expect(scrubText('Bad token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe('Bad token [id]');
    expect(scrubText('Customer "Ravi Kumar" owes 4500')).toBe('Customer "[text]" owes #');
    expect(scrubText('Invoice INV-0042 not found')).toBe('Invoice INV-# not found');
  });

  it('keeps a plain name from the code', () => {
    expect(scrubText("Cannot read property 'customerName' of undefined")).toBe("Cannot read property 'customerName' of undefined");
    expect(scrubText("'id' of 'Ravi Kumar' is missing")).toBe("'id' of '[text]' is missing");
  });
});

describe('safeMessage and safeStack', () => {
  it('keeps the words only for errors the engine raises itself', () => {
    expect(safeMessage('TypeError', "Cannot read property 'id' of null")).toBe("Cannot read property 'id' of null");
    expect(safeMessage('Error', 'Ravi Kumar is over the credit limit')).toBe('(message left out)');
    expect(safeMessage('SyntaxError', 'Unexpected token in {"name":"Ravi"}')).toBe('(message left out)');
  });

  it('keeps which field of an answer was another one, and nothing that looks otherwise', () => {
    const kept = ['invoice.one: items.gstRate expected amount, got missing', 'supplierBill.list: supplierInvoiceNumber expected text, got number', 'save.check: answer expected object, got text'];
    expect(kept.map((words) => safeMessage('AnswerMismatch', words))).toEqual(kept);
    const others = [
      'Ravi Kumar', 'invoice.one: totalValue expected amount, got 4500', 'invoice.one: totalValue expected amount, got Ravi', 'invoice.one: totalValue expected 12.50, got text',
      'invoice.one: customer Ravi expected text, got null', 'invoice.one: a-b expected text, got null', 'invoice.one: items.98400 expected text, got null',
      'invoice.one: totalValue expected amount, got text\nRavi Kumar', `invoice.one: ${'a'.repeat(200)} expected text, got null`,
    ];
    expect(others.map((words) => safeMessage('AnswerMismatch', words))).toEqual(others.map(() => '(message left out)'));
    expect(safeMessage('Error', kept[0])).toBe('(message left out)');
  });

  it('keeps where it happened and not the repeated message', () => {
    const stack = 'Error: Ravi Kumar\n  is over\n    at save (index.android.bundle:1:2)\n    at press (index.android.bundle:1:9)';
    expect(safeStack('Error', stack)).toBe('Error\n    at save (index.android.bundle:1:2)\n    at press (index.android.bundle:1:9)');
  });

  it('makes a copy with nothing of the original but its kind and place', () => {
    const original = Object.assign(new Error('Ravi Kumar'), { response: { data: { name: 'Ravi' } }, config: { headers: { Authorization: 'Bearer x' } } });
    const copy = safeError(original);
    expect(copy.message).toBe('(message left out)');
    expect(copy.stack).not.toContain('Ravi');
    expect(copy).not.toHaveProperty('response');
    expect(copy).not.toHaveProperty('config');
    expect(safeError('plain text with a name').message).toBe('(message left out)');
  });
});

describe('scrubEvent', () => {
  it('removes the person, the request, console text, variables and the phone’s name', () => {
    const event = {
      message: 'Ravi',
      user: { email: 'ravi@example.test' },
      request: { url: 'https://api.example.test/x', data: '{"name":"Ravi"}' },
      extra: { note: 'Ravi' },
      breadcrumbs: [{ category: 'console', message: 'Ravi' }],
      exception: { values: [{ type: 'Error', value: 'Ravi Kumar', stacktrace: { frames: [{ function: 'save', vars: { name: 'Ravi' } }] } }] },
      contexts: { device: { name: 'Ravi’s phone', id: 'abc', model: 'Pixel 8' }, app: { app_version: '1.0.0' } },
      tags: { app_build: '4' },
    };
    const sent = scrubEvent(event);
    expect(JSON.stringify(sent)).not.toContain('Ravi');
    expect(sent.contexts.device).toEqual({ model: 'Pixel 8' });
    expect(sent.contexts.app).toEqual({ app_version: '1.0.0' });
    expect(sent.tags).toEqual({ app_build: '4' });
  });
});
