import { BadRequestException } from '@nestjs/common';
import { EMAIL_BODY_START } from '../../common/mail/design/layout';
import { applyCompose, documentRecipient, EMAIL_RECIPIENT_MISSING, emailFingerprint, MAX_COMPOSE_RECIPIENTS } from './document-email.compose';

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

  describe('a record with no email address', () => {
    it('keeps an empty recipient in a draft, for the composer to fill in', () => {
      const out = applyCompose({ recipient: '', overrides: base, draft: true });
      expect(out).toEqual({ recipient: '', overrides: base, edited: false });
    });

    it('still counts the copies against the limit when nobody is addressed yet', () => {
      const many = Array.from({ length: MAX_COMPOSE_RECIPIENTS }, (_, i) => `p${i}@x.test`);
      expect(() => applyCompose({ recipient: '', overrides: base, draft: true, compose: { cc: many } })).not.toThrow();
      expect(() => applyCompose({ recipient: '', overrides: base, draft: true, compose: { cc: [...many, 'extra@x.test'] } })).toThrow(/at most 10/);
    });

    it('uses the address the person typed, in a draft and in a send', () => {
      expect(applyCompose({ recipient: '', overrides: base, draft: true, compose: { to: ' Typed@Acme.test ' } })).toMatchObject({ recipient: 'typed@acme.test', edited: true });
      expect(applyCompose({ recipient: '', overrides: base, compose: { to: 'typed@acme.test' } })).toMatchObject({ recipient: 'typed@acme.test', edited: true });
    });

    it('never sends to nobody: only a draft may be empty', () => {
      expect(() => applyCompose({ recipient: '', overrides: base })).toThrow(/Enter who this email should go to/);
      expect(() => applyCompose({ recipient: '', overrides: base, compose: { subject: 'Hello' } })).toThrow(BadRequestException);
    });

    it('still checks a typed address in a draft', () => {
      expect(() => applyCompose({ recipient: '', overrides: base, draft: true, compose: { to: 'not an address' } })).toThrow(/not a valid email/);
    });
  });
});

describe('documentRecipient', () => {
  const missing = 'Customer email is missing for "Walk-in".';

  it('is the address on the record, trimmed, however the send is made', () => {
    expect(documentRecipient(' buyer@acme.test ', undefined, missing)).toBe('buyer@acme.test');
    expect(documentRecipient('buyer@acme.test', { draft: true, compose: { to: 'other@acme.test' } }, missing)).toBe('buyer@acme.test');
  });

  it('is empty, not an error, for a draft and for a send that carries a typed address', () => {
    expect(documentRecipient(null, { draft: true }, missing)).toBe('');
    expect(documentRecipient('  ', { compose: { to: 'typed@acme.test' } }, missing)).toBe('');
    expect(documentRecipient(undefined, { draft: true, compose: { cc: ['a@b.test'] } }, missing)).toBe('');
  });

  it('refuses the one-click send, saying how to type an address and with a code the app opens the composer on', () => {
    for (const options of [undefined, {}, { resend: true }, { compose: { subject: 'Hi' } }, { compose: { to: '   ' } }]) {
      let caught: BadRequestException | undefined;
      try {
        documentRecipient(null, options, missing);
      } catch (err) {
        caught = err as BadRequestException;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      expect(caught?.getResponse()).toEqual({ message: expect.stringMatching(/Walk-in.*Edit and send/), code: EMAIL_RECIPIENT_MISSING });
    }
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
