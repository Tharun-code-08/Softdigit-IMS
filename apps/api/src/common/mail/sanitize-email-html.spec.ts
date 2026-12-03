import { EMAIL_TEMPLATE_DEFINITIONS } from '../../modules/email-notifications/email-notifications.constants';
import { EMAIL_HTML_MAX_LENGTH, isFullHtmlDocument, sanitizeEmailHtml } from './sanitize-email-html';

describe('sanitizeEmailHtml', () => {
  it('returns an empty string for empty input', () => {
    expect(sanitizeEmailHtml('')).toBe('');
    expect(sanitizeEmailHtml(undefined)).toBe('');
    expect(sanitizeEmailHtml(null)).toBe('');
  });

  it('removes script and style elements with their content', () => {
    const out = sanitizeEmailHtml(
      '<p>Hi</p><script>alert(1)</script><style>p{background:url(https://x)}</style><SCRIPT src="https://evil/x.js"></SCRIPT>',
    );
    expect(out).toBe('<p>Hi</p>');
  });

  it('removes event-handler attributes', () => {
    const out = sanitizeEmailHtml(
      '<img src="https://cdn.example.com/a.png" onerror="alert(1)"><a href="https://example.com" onclick="steal()">x</a><div onmouseover="x()">d</div>',
    );
    expect(out).not.toMatch(/onerror|onclick|onmouseover|alert|steal/i);
    expect(out).toContain('src="https://cdn.example.com/a.png"');
    expect(out).toContain('href="https://example.com"');
  });

  it.each([
    '<a href="javascript:alert(1)">x</a>',
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href="jav&#x61;script:alert(1)">x</a>',
    '<a href=" javascript:alert(1)">x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
  ])('strips script-capable href: %s', (input) => {
    const out = sanitizeEmailHtml(input);
    expect(out).not.toMatch(/href=/i);
    expect(out).toContain('>x</a>');
  });

  it.each([
    '<img src="javascript:alert(1)">',
    '<img src="data:image/png;base64,iVBORw0KGgo=">',
    '<img src="http://tracker.example.com/pixel.gif">',
    '<img src="//tracker.example.com/pixel.gif">',
  ])('strips disallowed img src: %s', (input) => {
    expect(sanitizeEmailHtml(input)).toBe('<img />');
  });

  it('removes frames, objects, forms, metadata and svg', () => {
    const out = sanitizeEmailHtml(
      [
        '<iframe src="https://evil"></iframe>',
        '<object data="x.swf"></object><embed src="x.swf">',
        '<form action="https://evil"><input name="pw"><button>Go</button></form>',
        '<meta http-equiv="refresh" content="0;url=https://evil"><link rel="stylesheet" href="https://evil"><base href="https://evil">',
        '<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)">s</a></svg>',
        '<math><mi>m</mi></math>',
        '<p>kept</p>',
      ].join(''),
    );
    expect(out).toBe('<p>kept</p>');
  });

  it('drops unsafe inline styles but keeps presentational ones', () => {
    const out = sanitizeEmailHtml(
      '<p style="color:#333;background-image:url(https://t.example/p.gif);position:fixed;width:expression(alert(1));font-size:14px">t</p>' +
        '<div style="background:url(javascript:alert(1))">u</div>',
    );
    expect(out).toContain('<p style="color:#333;font-size:14px">t</p>');
    expect(out).toContain('<div>u</div>');
    expect(out).not.toMatch(/url|expression|position/i);
  });

  it('keeps a normal marketing-style email intact', () => {
    const input = [
      '<table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;max-width:600px">',
      '<thead><tr><th align="left" style="padding:8px 12px;font-family:Helvetica, Arial, sans-serif;color:#0f172a">Item</th></tr></thead>',
      '<tbody><tr><td colspan="2" valign="top" style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:center;line-height:1.5">',
      '<h2 style="margin:0 0 8px;font-weight:700">Spring offer</h2>',
      '<p>Visit <a href="https://shop.example.com/offer?a=1&amp;b=2" target="_blank" style="color:#4338ca;text-decoration:none">our shop</a>',
      ' or <a href="mailto:sales@example.com">email us</a> or <a href="tel:+911234567890">call</a>.</p>',
      '<img src="cid:logo@example" alt="Logo" width="120" height="40" border="0" style="display:block">',
      '<img src="https://cdn.example.com/banner.png" alt="Banner">',
      '<ul><li><strong>Bold</strong> <em>em</em> <u>u</u> <small>s</small> x<sup>2</sup> H<sub>2</sub>O</li></ul>',
      '<blockquote>Quote</blockquote><hr><center><font color="#ff0000" face="Arial" size="2">Red</font></center>',
      '</td></tr></tbody></table>',
    ].join('');
    const out = sanitizeEmailHtml(input);

    expect(out).toContain(
      '<table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;max-width:600px">',
    );
    expect(out).toContain('style="padding:8px 12px;font-family:Helvetica, Arial, sans-serif;color:#0f172a"');
    expect(out).toContain(
      '<td colspan="2" valign="top" style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:center;line-height:1.5">',
    );
    expect(out).toContain('<h2 style="margin:0 0 8px;font-weight:700">Spring offer</h2>');
    expect(out).toContain(
      '<a href="https://shop.example.com/offer?a=1&amp;b=2" target="_blank" style="color:#4338ca;text-decoration:none" rel="noopener noreferrer">our shop</a>',
    );
    expect(out).toContain('<a href="mailto:sales@example.com" rel="noopener noreferrer">email us</a>');
    expect(out).toContain('<a href="tel:+911234567890" rel="noopener noreferrer">call</a>');
    expect(out).toContain('<img src="cid:logo@example" alt="Logo" width="120" height="40" border="0" style="display:block" />');
    expect(out).toContain('<img src="https://cdn.example.com/banner.png" alt="Banner" />');
    expect(out).toContain('<strong>Bold</strong> <em>em</em> <u>u</u> <small>s</small> x<sup>2</sup> H<sub>2</sub>O');
    expect(out).toContain('<blockquote>Quote</blockquote><hr /><center><font color="#ff0000" face="Arial" size="2">Red</font></center>');
  });

  it('preserves placeholders in text and in href/src attributes', () => {
    const out = sanitizeEmailHtml(
      '<p>Dear {{customer_name}}, total {{ total_amount }}</p><a href="{{portal_url}}">{{portal_url}}</a><img src="{{logo_url}}" alt="{{company_name}}">',
    );
    expect(out).toBe(
      '<p>Dear {{customer_name}}, total {{ total_amount }}</p><a href="{{portal_url}}" rel="noopener noreferrer">{{portal_url}}</a><img src="{{logo_url}}" alt="{{company_name}}" />',
    );
  });

  it('keeps every built-in default template body (links, styles, placeholders)', () => {
    for (const def of EMAIL_TEMPLATE_DEFINITIONS) {
      const out = sanitizeEmailHtml(def.defaultBodyHtml);
      for (const placeholder of def.defaultBodyHtml.match(/\{\{\s*[a-z0-9_]+\s*\}\}/gi) ?? []) {
        expect(out).toContain(placeholder);
      }
      for (const href of def.defaultBodyHtml.match(/href="[^"]*"/g) ?? []) {
        expect(out).toContain(href);
      }
    }
    const quote = EMAIL_TEMPLATE_DEFINITIONS.find((d) => d.id === 'sales_quotation_customer')!;
    expect(sanitizeEmailHtml(quote.defaultBodyHtml)).toContain(
      'style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:14px 32px;border-radius:8px"',
    );
  });

  it('reduces a full html document to its sanitised body content', () => {
    const doc =
      '<!DOCTYPE html><html><head><title>Secret title</title><meta http-equiv="refresh" content="0;url=https://evil">' +
      '<style>body{background:url(https://t)}</style><script>alert(1)</script></head>' +
      '<body onload="alert(2)" style="margin:0"><p>Hello {{customer_name}}</p><script>alert(3)</script>' +
      '<a href="javascript:alert(4)">bad</a></body></html>';
    expect(isFullHtmlDocument(doc)).toBe(true);
    expect(sanitizeEmailHtml(doc)).toBe('<p>Hello {{customer_name}}</p><a rel="noopener noreferrer">bad</a>');
  });

  it('handles an <html> document without a body tag', () => {
    const out = sanitizeEmailHtml('<html><head><title>T</title></head><p>Only</p><script>x()</script></html>');
    expect(out).toBe('<p>Only</p>');
  });

  it('exposes the 100k length cap', () => {
    expect(EMAIL_HTML_MAX_LENGTH).toBe(100_000);
  });
});
