import { BadRequestException } from '@nestjs/common';
import { EMAIL_BODY_START } from '../../common/mail/design/layout';
import { applyCompose, emailFingerprint, MAX_COMPOSE_RECIPIENTS } from './document-email.compose';

const base = {
  subject: 'Invoice INV-1 from Acme',
  text: 'Dear Buyer,\n\nInvoice INV-1.',
  html: `<html><body><div>${EMAIL_BODY_START}<p>Dear Buyer</p></div></body></html>`,
};

describe('applyCompose', () => {
  it('leaves the standard email alone when nothing was changed', () => {
    const out = applyCompose({ recipient: 'Buyer@Acme.test', overrides: base });
    expect(out).toEqual({ recipient: 'buyer@acme.test', overrides: base, edited: false });
  });

  it('puts a note above the email, escaped, with its line breaks', () => {
    const out = applyCompose({ recipient: 'buyer@acme.test', overrides: base, compose: { message: 'Hi <b>Sam</b>\nThanks!' } });
    expect(out.edited).toBe(true);
    expect(out.overrides.text).toBe('Hi <b>Sam</b>\nThanks!\n\nDear Buyer,\n\nInvoice INV-1.');
    expect(out.overrides.html).toContain(`${EMAIL_BODY_START}<div style=`);
    expect(out.overrides.html).toContain('Hi &lt;b&gt;Sam&lt;/b&gt;<br>Thanks!');
    expect(out.overrides.html).not.toContain('<b>Sam</b>');
    expect(out.overrides.html.indexOf('Thanks!')).toBeLessThan(out.overrides.html.indexOf('Dear Buyer'));
  });

  it('puts the note after the body tag when a custom page has no body marker', () => {
    const out = applyCompose({
      recipient: 'a@b.test',
      overrides: { ...base, html: '<html><body class="x"><p>Custom</p></body></html>' },
      compose: { message: 'Note' },
    });
    expect(out.overrides.html).toMatch(/<body class="x"><div style=[^>]*><p [^>]*>Note<\/p><\/div><p>Custom<\/p>/);
  });

  it('sends to another address, with copies; the template copies stay and nobody is listed twice', () => {
    const out = applyCompose({
      recipient: 'buyer@acme.test',
      overrides: { ...base, cc: ['boss@acme.test'], bcc: ['audit@acme.test'] },
      compose: { to: ' New@Acme.test ', cc: ['BOSS@acme.test', 'new@acme.test', 'peer@acme.test'], bcc: ['peer@acme.test', 'audit@acme.test'] },
    });
    expect(out.recipient).toBe('new@acme.test');
    expect(out.overrides.cc).toEqual(['boss@acme.test', 'peer@acme.test']);
    expect(out.overrides.bcc).toEqual(['audit@acme.test']);
    expect(out.edited).toBe(true);
  });

  it('uses the typed subject, and refuses one over two lines', () => {
    expect(applyCompose({ recipient: 'a@b.test', overrides: base, compose: { subject: ' Hello ' } }).overrides.subject).toBe('Hello');
    expect(() => applyCompose({ recipient: 'a@b.test', overrides: base, compose: { subject: 'a\r\nBcc: x@y.test' } })).toThrow(BadRequestException);
  });

  it('refuses an address that is not one, and more than ten addresses in all', () => {
    expect(() => applyCompose({ recipient: 'a@b.test', overrides: base, compose: { cc: ['not an address'] } })).toThrow(/not a valid email/);
    const many = Array.from({ length: MAX_COMPOSE_RECIPIENTS }, (_, i) => `p${i}@x.test`);
    expect(() => applyCompose({ recipient: 'a@b.test', overrides: base, compose: { cc: many } })).toThrow(/at most 10/);
    expect(() => applyCompose({ recipient: 'a@b.test', overrides: base, compose: { cc: many.slice(0, MAX_COMPOSE_RECIPIENTS - 1) } })).not.toThrow();
  });

  it('accepts ordinary addresses, including dots and plus tags', () => {
    for (const address of ['a@b.co', 'first.last+tag@mail.example.co.in', "o'brien@shop-1.example.com"]) {
      expect(applyCompose({ recipient: address, overrides: base }).recipient).toBe(address.toLowerCase());
    }
  });

  it('refuses addresses with an empty domain label or no dot, and any over 254 characters', () => {
    for (const bad of ['a@b', 'a@.com', 'a@b..com', 'a@b.', `${'x'.repeat(250)}@b.co`]) {
      expect(() => applyCompose({ recipient: 'ok@b.test', overrides: base, compose: { to: bad } })).toThrow(/not a valid email/);
    }
  });

  it('checks a hostile address in linear time (a long run of dots must not stall the server)', () => {
    const hostile = `!@!${'.!'.repeat(100_000)}`;
    const started = Date.now();
    expect(() => applyCompose({ recipient: 'ok@b.test', overrides: base, compose: { to: hostile } })).toThrow(/not a valid email/);
    expect(Date.now() - started).toBeLessThan(250);
  });

  it('refuses a note that is too long', () => {
    expect(() => applyCompose({ recipient: 'a@b.test', overrides: base, compose: { message: 'x'.repeat(5001) } })).toThrow(/at most 5000/);
  });
});

describe('emailFingerprint', () => {
  it('is the same for the same email and differs when anything the recipient would notice changes', () => {
    const a = emailFingerprint('a@b.test', base);
    expect(emailFingerprint('a@b.test', { ...base })).toBe(a);
    expect(emailFingerprint('c@b.test', base)).not.toBe(a);
    expect(emailFingerprint('a@b.test', { ...base, subject: 'Other' })).not.toBe(a);
    expect(emailFingerprint('a@b.test', { ...base, text: `Note\n\n${base.text}` })).not.toBe(a);
    expect(emailFingerprint('a@b.test', { ...base, cc: ['x@y.test'] })).not.toBe(a);
    expect(emailFingerprint('a@b.test', { ...base, bcc: ['x@y.test'] })).not.toBe(a);
  });
});
