import { customizedTemplateParts, getTemplateDefinition } from './email-notifications.constants';

describe('customizedTemplateParts', () => {
  const def = getTemplateDefinition('rfq_invite');
  const saved = { subject: def.defaultSubject, bodyText: def.defaultBodyText, bodyHtml: def.defaultBodyHtml };

  it('passes nothing on when a business never edited the template, so the designed email is used', () => {
    expect(customizedTemplateParts('rfq_invite', saved)).toEqual({ subject: undefined });
  });

  it('treats line-ending and edge-whitespace differences as unedited', () => {
    expect(
      customizedTemplateParts('rfq_invite', {
        subject: `  ${def.defaultSubject} `,
        bodyText: def.defaultBodyText.replace(/\n/g, '\r\n'),
        bodyHtml: `${def.defaultBodyHtml}\n`,
      }),
    ).toEqual({ subject: undefined });
  });

  it('keeps an edited subject on its own', () => {
    expect(customizedTemplateParts('rfq_invite', { ...saved, subject: 'RFQ {{rfq_number}} from us' })).toEqual({
      subject: 'RFQ {{rfq_number}} from us',
    });
  });

  it('keeps both bodies when either one was edited', () => {
    const edited = { ...saved, bodyHtml: '<p>Our own words</p>' };
    expect(customizedTemplateParts('rfq_invite', edited)).toEqual({
      subject: undefined,
      bodyText: def.defaultBodyText,
      bodyHtml: '<p>Our own words</p>',
    });
    const textOnly = { ...saved, bodyText: 'Our own words' };
    expect(customizedTemplateParts('rfq_invite', textOnly)).toMatchObject({ bodyText: 'Our own words', bodyHtml: def.defaultBodyHtml });
  });

  it('ignores empty parts', () => {
    expect(customizedTemplateParts('rfq_invite', { subject: '', bodyText: '', bodyHtml: '  ' })).toEqual({ subject: undefined });
  });
});
