import { EMAIL_BODY_END } from '../../common/mail/design/layout';
import { mergeTemplateContent } from '../../common/mail/email-template.renderer';
import { EmailNotificationsService } from './email-notifications.service';
import { EMAIL_TEMPLATE_IDS } from './email-notifications.constants';
import { mergeSenderPrefs, normalizeSenderPrefs } from './email-sender-prefs';

describe('normalizeSenderPrefs', () => {
  it('keeps good values and drops what cannot be used', () => {
    expect(normalizeSenderPrefs({ replyTo: ' Accounts@Shop.test ', displayName: ' Shop  Billing ', signature: 'Thanks,\r\nRam' })).toEqual({
      replyTo: 'accounts@shop.test',
      displayName: 'Shop Billing',
      signature: 'Thanks,\nRam',
    });
    expect(normalizeSenderPrefs({ replyTo: 'two@a.test, three@b.test' }).replyTo).toBe('');
    expect(normalizeSenderPrefs({ replyTo: 'Name <a@b.test>' }).replyTo).toBe('');
    expect(normalizeSenderPrefs(null)).toEqual({ replyTo: '', displayName: '', signature: '' });
    expect(normalizeSenderPrefs('x')).toEqual({ replyTo: '', displayName: '', signature: '' });
  });

  it('cannot carry a header into the display name', () => {
    const { displayName } = normalizeSenderPrefs({ displayName: 'Shop"\r\nBcc: spy@x.test <a@b.test>' });
    expect(displayName).not.toMatch(/[\r\n"<>]/);
  });

  it('limits the display name and the signature', () => {
    const prefs = normalizeSenderPrefs({ displayName: 'n'.repeat(500), signature: 's'.repeat(5000) });
    expect(prefs.displayName).toHaveLength(80);
    expect(prefs.signature).toHaveLength(1000);
  });

  it("lets a shop's own values win, field by field", () => {
    const company = { replyTo: 'company@x.test', displayName: 'Company', signature: 'Regards' };
    expect(mergeSenderPrefs(company, { replyTo: '', displayName: 'Shop', signature: '' })).toEqual({ replyTo: 'company@x.test', displayName: 'Shop', signature: 'Regards' });
    expect(mergeSenderPrefs(company, null)).toBe(company);
  });
});

describe('the signature in a business email', () => {
  const base = {
    subject: 'Invoice {{invoice_number}}',
    text: 'Dear Sam,\n\nInvoice {{invoice_number}}.\n--\nFooter line',
    html: `<html><body><div><p>Invoice {{invoice_number}}</p>${EMAIL_BODY_END}</div></body></html>`,
    context: { invoice_number: 'INV-1', company_name: 'Acme' },
  };

  it('is added before the end of the body and before the plain-text footer, escaped', () => {
    const out = mergeTemplateContent({ ...base, signature: 'Ram <Accounts>\n+91 99999 99999' });
    expect(out.html.indexOf('Ram &lt;Accounts&gt;<br>+91')).toBeGreaterThan(out.html.indexOf('Invoice INV-1'));
    expect(out.html.indexOf('Ram &lt;Accounts&gt;')).toBeLessThan(out.html.indexOf(EMAIL_BODY_END));
    expect(out.text.indexOf('Ram <Accounts>')).toBeLessThan(out.text.indexOf('\n--\n'));
    expect(out.text).toMatch(/Invoice INV-1\.\n\nRam <Accounts>\n\+91 99999 99999\n--\nFooter line/);
  });

  it('is left out when empty, and is not added twice when the template places it with {{signature}}', () => {
    expect(mergeTemplateContent({ ...base, signature: '  ' }).html).not.toContain('border-top:1px solid');
    const placed = mergeTemplateContent({
      ...base,
      signature: 'Ram',
      overrides: { bodyHtml: '<p>Hi {{signature}}</p>', bodyText: 'Hi {{signature}}' },
      context: { ...base.context, signature: 'Ram' },
    });
    expect(placed.text.match(/Ram/g)).toHaveLength(1);
  });
});

describe('the saved email settings', () => {
  const service = new EmailNotificationsService({} as never, {} as never, {} as never, {} as never) as unknown as {
    normalizeConfig: (raw: unknown) => { sender: unknown; templates: Record<string, { enabled: boolean }> };
  };

  it('reads a config saved before the sender settings and the newer templates existed', () => {
    const old = { version: '1.0', templates: { invoice_created: { enabled: false, subject: 'Mine' } }, reminders: { paymentReminderEnabled: false, paymentReminderDaysBefore: [2] } };
    const config = service.normalizeConfig(old);
    expect(config.sender).toEqual({ replyTo: '', displayName: '', signature: '' });
    expect(config.templates.invoice_created.enabled).toBe(false);
    for (const id of EMAIL_TEMPLATE_IDS) expect(config.templates[id]).toBeDefined();
  });
});
