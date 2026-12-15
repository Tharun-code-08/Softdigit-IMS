import { cleanInlineStyle, hideTextUrls, sanitizeMailForOperators } from './no-reply-mail-body';

const ORIGINS = { imageOrigins: ['https://app.softdigitconsulting.com'] };

const HOSTILE = `<!DOCTYPE html><html><head><title>Invoice</title><style>.x{background:url(https://evil.test/s.png)}</style>
<meta http-equiv="refresh" content="0;url=https://evil.test"><base href="https://evil.test/"><link rel="stylesheet" href="https://evil.test/a.css"></head>
<body style="background:url(https://evil.test/t.png);color:#333"><script>alert(1)</script>
<p>Or copy this link: https://app.softdigitconsulting.com/email-preferences?token=pref-secret-9 and www.example.com/reset/abc</p>
<p onclick="steal()" style="color:red; background-image: url('https://evil.test/a.png')">Hi <a href="https://app.test/pay?token=live-token-123" style="color:blue">Pay now</a></p>
<img src="https://app.softdigitconsulting.com/email/logo.png" alt="SoftdigitIMS" width="120">
<img src="https://tracker.evil.test/pixel.gif" alt="">
<img src="data:image/png;base64,iVBORw0KGgo=" alt="chart">
<img src="data:image/svg+xml;base64,PHN2Zz4=">
<img src="javascript:alert(1)">
<form action="https://evil.test"><input name="x"><button>Go</button></form>
<iframe src="https://evil.test"></iframe><object data="https://evil.test/x"></object>
<table cellpadding="4"><tr><td bgcolor="#ffffff" onmouseover="x()">Cell</td></tr></table>
<div style="width:expression(alert(1)); padding:8px">Box</div></body></html>`;

describe('sanitizeMailForOperators', () => {
  const out = sanitizeMailForOperators(HOSTILE, ORIGINS);

  it('removes scripts, style blocks, meta, base, link, forms, frames and objects', () => {
    expect(out).not.toMatch(/<script|alert\(1\)|<style|<meta|<base|<link|<form|<input|<iframe|<object/i);
    expect(out).not.toContain('Invoice'); // the <title>, which would otherwise show as text
  });

  it('removes event handler attributes', () => {
    expect(out).not.toMatch(/onclick|onmouseover|steal\(\)/i);
  });

  it('keeps link text and drops every link target', () => {
    expect(out).toContain('Pay now');
    expect(out).not.toMatch(/href=/i);
    expect(out).not.toContain('live-token-123');
  });

  it('cuts web addresses written out as text to their host', () => {
    expect(out).toContain('Or copy this link: app.softdigitconsulting.com/…');
    expect(out).toContain('www.example.com/…');
    expect(out).not.toContain('pref-secret-9');
    expect(out).not.toContain('/reset/abc');
  });

  it('keeps images from the web app and raster data images, and nothing else', () => {
    expect(out).toContain('src="https://app.softdigitconsulting.com/email/logo.png"');
    expect(out).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(out).not.toContain('tracker.evil.test');
    expect(out).not.toContain('image/svg+xml');
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain('[image not shown]');
  });

  it('keeps the layout styles and drops anything that loads a resource or runs code', () => {
    expect(out).toContain('color:red');
    expect(out).toContain('padding:8px');
    expect(out).not.toMatch(/url\(|expression\(/i);
    expect(out).toContain('cellpadding="4"');
    expect(out).toContain('bgcolor="#ffffff"');
    expect(out).toContain('Cell');
  });

  it('fetches nothing from any host but the allowed one', () => {
    const hosts = [...out.matchAll(/https?:\/\/([^/"'\s)]+)/g)].map((m) => m[1]);
    expect(new Set(hosts)).toEqual(new Set(['app.softdigitconsulting.com']));
  });
});

describe('cleanInlineStyle', () => {
  it('drops unsafe declarations and keeps the rest', () => {
    expect(cleanInlineStyle("color: red; background: url('x'); -moz-binding: url(y); margin:0")).toBe('color: red; margin:0');
    expect(cleanInlineStyle('behavior: url(x.htc)')).toBeUndefined();
    expect(cleanInlineStyle('color: rgb(1, 2, 3); width: calc(100% - 8px)')).toBe('color: rgb(1, 2, 3); width: calc(100% - 8px)');
  });

  it('drops resource loads spelled without url(: escapes, image-set and other functions', () => {
    expect(cleanInlineStyle('background: u\\72 l(https://evil.test/x.png); color: red')).toBe('color: red');
    expect(cleanInlineStyle('background-image: image-set("https://evil.test/x.png" 1x)')).toBeUndefined();
    expect(cleanInlineStyle('background-image: -webkit-image-set("https://evil.test/x.png" 1x)')).toBeUndefined();
    expect(cleanInlineStyle('background: src("https://evil.test/x.png")')).toBeUndefined();
    expect(cleanInlineStyle("font-family: 'Segoe UI', Arial")).toBe("font-family: 'Segoe UI', Arial");
    expect(cleanInlineStyle(undefined)).toBeUndefined();
  });
});

describe('hideTextUrls', () => {
  it('keeps the host and drops the path, query and any credentials', () => {
    expect(hideTextUrls('Pay at https://pay.example.com/i/abc123?t=9.')).toBe('Pay at pay.example.com/….');
    expect(hideTextUrls('http://user:pw@host.test/x')).toBe('host.test/…');
    expect(hideTextUrls('No address here.')).toBe('No address here.');
  });
});
