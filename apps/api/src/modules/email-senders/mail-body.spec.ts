import { redactUrls, viewableMail } from './mail-body';

const ORIGIN = 'https://softdigitconsulting.com';
const view = (html: string) => viewableMail({ html }, ORIGIN) ?? '';

describe('viewableMail', () => {
  it('drops scripts, forms, event handlers and link targets, and keeps the words', () => {
    const out = view(
      '<p onclick="steal()">Hello</p><script>steal()</script><noscript>hidden</noscript><form action="https://evil.test"><input name="p"></form><a href="https://x.test/reset?token=abc">Reset</a><iframe src="https://evil.test"></iframe>',
    );
    expect(out).toContain('Hello');
    expect(out).toContain('<a>Reset</a>');
    expect(out).not.toMatch(/steal|onclick|<script|<form|<input|<iframe|href|token=abc|hidden/);
  });

  it('loads no remote resource except the product\'s own images', () => {
    const out = view(
      `<img src="https://tracker.test/p.gif"><img src="${ORIGIN}/logo.png"><img src="data:image/png;base64,AAAA"><img src="//tracker.test/q.gif"><div style="color:red;background:url(https://tracker.test/b.png)">x</div><link rel="stylesheet" href="https://tracker.test/s.css"><style>body{background:url(https://tracker.test/c.png)}</style>`,
    );
    expect(out).toContain(`src="${ORIGIN}/logo.png"`);
    expect(out).toContain('src="data:image/png;base64,AAAA"');
    expect(out).toContain('color:red');
    expect(out).not.toContain('tracker.test');
    expect(out).toContain("default-src 'none'");
  });

  it('cuts the path and query from an address written out as text', () => {
    expect(view('<p>Open https://app.test/invite/s3cretT0ken?x=1 today</p>')).toContain('Open https://app.test/… today');
    expect(redactUrls('see http://a.test/p/secret.')).toBe('see http://a.test/…');
  });

  it('shows plain text escaped, and says when there is nothing', () => {
    const out = viewableMail({ text: 'Total < 100 & <b>not bold</b>' }, ORIGIN) ?? '';
    expect(out).toContain('Total &lt; 100 &amp; &lt;b&gt;not bold&lt;/b&gt;');
    expect(viewableMail({ html: '  ', text: null }, ORIGIN)).toBeNull();
  });
});
