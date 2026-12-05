import { rfqInviteDefaults } from '../../../modules/email-notifications/email-notifications.outbound';
import { EMAIL_BRAND, emailLogoUrl } from './brand';
import {
  emailButton,
  emailCallout,
  emailCode,
  emailDetails,
  emailGreeting,
  emailLinkFallback,
  emailList,
  emailParagraph,
  emailStrong,
  safeUrl,
} from './components';
import { emailTextFooter, renderEmailLayout, type EmailKind } from './layout';
import { EMAIL_PREVIEWS } from './previews';
import { renderNoticeEmail } from './notice';
import { mergeTemplateContent } from '../email-template.renderer';
import { ensureSalesQuotationPortalCta, salesQuotationHtml } from '../sales-quotation.template';

const HOSTILE = `<script>alert(1)</script>"'&<img src=x onerror=alert(2)>`;

beforeAll(() => {
  jest.useFakeTimers({ now: new Date('2026-12-04T06:00:00.000Z') });
});
afterAll(() => {
  jest.useRealTimers();
});

describe('every email, with sample data', () => {
  it('has a unique id, a subject, an HTML part and a plain-text part', () => {
    const ids = EMAIL_PREVIEWS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preview of EMAIL_PREVIEWS) {
      const { subject, text, html } = preview.render();
      expect(subject.trim()).not.toBe('');
      expect(text.trim()).not.toBe('');
      expect(html).toContain('</html>');
    }
  });

  it.each(EMAIL_PREVIEWS.map((p) => [p.id, p] as const))('%s matches its snapshot', (_id, preview) => {
    expect(preview.render()).toMatchSnapshot();
  });

  it('names the product SoftdigitIMS, keeping "Softdigit Consulting" for the legal line only', () => {
    for (const preview of EMAIL_PREVIEWS) {
      const { html } = preview.render();
      if (!html.includes('class="em-card"')) continue; // still on its old design until slice 2
      const withoutLegal = html.replace(`&copy; 2026 ${EMAIL_BRAND.legalName}`, '');
      expect({ id: preview.id, mentions: withoutLegal.includes('Softdigit Consulting') }).toEqual({ id: preview.id, mentions: false });
    }
  });

  it('uses a made-up sample company, never a real-looking customer', () => {
    for (const preview of EMAIL_PREVIEWS) {
      const { subject, text, html } = preview.render();
      expect({ id: preview.id, ramraj: /ramraj/i.test(`${subject}\n${text}\n${html}`) }).toEqual({ id: preview.id, ramraj: false });
    }
  });

  it('shows the test email time in Indian time, not a raw timestamp', () => {
    const preview = EMAIL_PREVIEWS.find((p) => p.id === 'workspace-sender-test');
    const { text } = preview!.render();
    expect(text).toContain('4 Dec 2026, 11:30 am IST');
    expect(text).not.toContain('2026-12-04T06:00:00.000Z');
  });
});

describe('renderEmailLayout', () => {
  const render = (kind: EmailKind, extra: Partial<Parameters<typeof renderEmailLayout>[0]> = {}) =>
    renderEmailLayout({ kind, title: 'Title', bodyHtml: '<p>Body</p>', ...extra });

  it('escapes the title, subtitle, preheader, workspace name, note and unsubscribe link', () => {
    const html = render('workspace', {
      title: HOSTILE,
      subtitle: HOSTILE,
      preheader: HOSTILE,
      workspaceName: HOSTILE,
      footerNote: HOSTILE,
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');

    const tips = render('tips', { unsubscribeUrl: 'https://app.test/u?a=1&b="2"' });
    expect(tips).toContain('href="https://app.test/u?a=1&amp;b=&quot;2&quot;"');
  });

  it('shows the SoftdigitIMS logo on platform mail and the business name on workspace mail', () => {
    expect(render('security')).toContain(`src="${emailLogoUrl()}"`);
    const workspace = render('workspace', { workspaceName: 'Ramraj Traders' });
    expect(workspace).not.toContain(emailLogoUrl());
    expect(workspace).toContain('>Ramraj Traders</p>');
  });

  it('gives each kind its own footer', () => {
    expect(render('security')).toContain("If this wasn't you, reset your password");
    expect(render('tips', { unsubscribeUrl: 'https://app.test/u' })).toContain('Unsubscribe from tips');
    expect(render('tips')).not.toContain('Unsubscribe from tips');
    expect(render('billing')).toContain(EMAIL_BRAND.supportEmail);
    expect(render('internal')).toContain('Platform alert');
  });

  it('never points workspace mail at the platform support address', () => {
    const html = render('workspace', { workspaceName: 'Ramraj Traders' });
    expect(html).toContain('Sent by Ramraj Traders using SoftdigitIMS. Reply to this email to reach Ramraj Traders.');
    expect(html).not.toContain(EMAIL_BRAND.supportEmail);
    expect(emailTextFooter({ kind: 'workspace', workspaceName: 'Ramraj Traders' })).not.toContain(EMAIL_BRAND.supportEmail);
  });

  it('hides the preheader in the body and carries the year in the legal line', () => {
    const html = render('account', { preheader: 'Your trial starts today' });
    expect(html).toMatch(/<div style="display:none;[^"]*">Your trial starts today/);
    expect(html).toContain('&copy; 2026 Softdigit Consulting');
    expect(emailTextFooter({ kind: 'account' })).toContain('(c) 2026 Softdigit Consulting');
  });

  it('adds the unsubscribe address to the plain-text footer of tips only', () => {
    expect(emailTextFooter({ kind: 'tips', unsubscribeUrl: 'https://app.test/u' })).toContain('Unsubscribe: https://app.test/u');
    expect(emailTextFooter({ kind: 'billing', unsubscribeUrl: 'https://app.test/u' })).not.toContain('Unsubscribe');
  });
});

describe('components', () => {
  it('escape every value they are given', () => {
    for (const html of [
      emailParagraph(HOSTILE),
      emailStrong(HOSTILE),
      emailGreeting(HOSTILE),
      emailCode(HOSTILE, 10),
      emailDetails([[HOSTILE, HOSTILE]]),
      emailList([HOSTILE]),
      emailCallout(HOSTILE, 'warning'),
      emailButton({ label: HOSTILE, url: 'https://app.test/' }),
    ]) {
      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<img src=x');
    }
  });

  it('accept only web and mail links', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl(' data:text/html,hi')).toBeNull();
    expect(safeUrl('https://app.test/x')).toBe('https://app.test/x');
    expect(safeUrl('mailto:a@b.test')).toBe('mailto:a@b.test');
    expect(emailButton({ label: 'Open', url: 'javascript:alert(1)' })).toBe('');
    expect(emailLinkFallback('javascript:alert(1)')).toBe('');
  });

  it('shows how long a code lasts and warns not to share it', () => {
    const html = emailCode('123456', 10);
    expect(html).toContain('>123456</span>');
    expect(html).toContain('It expires in 10 minutes');
    expect(html).toContain('Never share this code');
  });

  it('leave out empty detail rows and list items', () => {
    expect(emailDetails([['Amount', ''], ['Due', null]])).toBe('');
    expect(emailDetails([['Amount', '₹100'], ['Due', undefined]])).not.toContain('Due');
    expect(emailList(['', '  '])).toBe('');
  });
});

describe('renderNoticeEmail', () => {
  it('says the same thing in the HTML and plain-text parts, and escapes every value', () => {
    const email = renderNoticeEmail({
      kind: 'security',
      subject: 'Subject',
      title: HOSTILE,
      greetingName: HOSTILE,
      paragraphs: ['First line'],
      code: { value: '123456', expiresMinutes: 10 },
      details: [['Device', HOSTILE], ['Empty', '']],
      note: `Line one\nLine two ${HOSTILE}`,
      button: { label: 'Secure my account', url: 'https://app.test/security' },
      callout: { text: 'Warning text', tone: 'warning' },
      closing: ['Thank you,', 'Ramraj Traders'],
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('Empty');
    for (const part of ['First line', '123456', 'Never share this code', 'Secure my account', 'Warning text', 'Ramraj Traders']) {
      expect(email.html).toContain(part);
      expect(email.text).toContain(part);
    }
    expect(email.text).toContain('Secure my account: https://app.test/security');
    expect(email.text).toContain("If this wasn't you, reset your password");
    expect(email.html).toContain('Line one<br />Line two');
  });
});

describe('workspace templates', () => {
  it('append the workspace footer to a business\'s own wording, once', () => {
    const custom = mergeTemplateContent({
      subject: 'S',
      text: 'Default text\n\n--\nfooter',
      html: '<p>Default</p>',
      overrides: { bodyText: 'Our own words', bodyHtml: '<p>Our own words</p>' },
      context: { company_name: 'Ramraj Traders' },
      templateId: 'invoice_created',
    });
    expect(custom.text).toContain('Our own words');
    expect(custom.text.match(/Sent by Ramraj Traders using SoftdigitIMS/g)).toHaveLength(1);
    expect(custom.html).toContain('>Ramraj Traders</p>');

    const untouched = mergeTemplateContent({ subject: 'S', text: 'Default text\n\n--\nfooter', html: '<p>D</p>', context: { company_name: 'R' } });
    expect(untouched.text).toBe('Default text\n\n--\nfooter');
  });

  it('put a missing quotation button inside the card, not after the footer', () => {
    const html = salesQuotationHtml({
      customerName: 'Kumar', quoteNumber: 'QT-1', quoteDate: '04 Dec 2026', validUntil: null, shopName: 'Main', remarks: null,
      lines: [], totalValue: '₹1', companyName: 'Ramraj Traders',
    });
    const withButton = ensureSalesQuotationPortalCta(html, 'https://app.test/q/1');
    expect(withButton.indexOf('https://app.test/q/1')).toBeLessThan(withButton.indexOf('Sent by Ramraj Traders'));
  });
});

describe('emailLogoUrl', () => {
  const saved = process.env.EMAIL_LOGO_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.EMAIL_LOGO_URL;
    else process.env.EMAIL_LOGO_URL = saved;
  });

  it('uses the web app copy unless an https address is configured', () => {
    delete process.env.EMAIL_LOGO_URL;
    expect(emailLogoUrl()).toBe(EMAIL_BRAND.defaultLogoUrl);
    process.env.EMAIL_LOGO_URL = 'https://cdn.example.test/logo.png';
    expect(emailLogoUrl()).toBe('https://cdn.example.test/logo.png');
    process.env.EMAIL_LOGO_URL = 'http://cdn.example.test/logo.png';
    expect(emailLogoUrl()).toBe(EMAIL_BRAND.defaultLogoUrl);
  });
});

describe('RFQ invitations', () => {
  it("carry the sending business's name, not the platform's", () => {
    const { context } = rfqInviteDefaults(
      {
        supplierName: 'Kumar Hardware',
        rfqNumber: 'RFQ-1',
        rfqTitle: 'Steel',
        deadline: null,
        portalUrl: 'https://app.test/rfq',
        accessCode: 'ABCD1234',
      } as Parameters<typeof rfqInviteDefaults>[0],
      'Ramraj Traders',
    );
    expect(context.company_name).toBe('Ramraj Traders');
  });
});
