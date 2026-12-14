import sanitizeHtml from 'sanitize-html';

/**
 * An email's HTML made safe to show a platform administrator: no scripts, forms or link targets, no remote
 * resources but the product's own images, and no paths or query strings in web addresses written out as text
 * (a link's token is a credential). The result is a whole document with a Content-Security-Policy, shown in a
 * sandboxed iframe.
 */
const TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'center', 'code', 'col', 'colgroup', 'dd', 'div', 'dl', 'dt', 'em',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 'small', 'span', 'strong', 'sub', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
];

const ATTRIBUTES = ['style', 'align', 'valign', 'bgcolor', 'width', 'height', 'cellpadding', 'cellspacing', 'border', 'colspan', 'rowspan', 'dir', 'role'];

const URL_TEXT = /\bhttps?:\/\/[^\s<>"']+/gi;

export function redactUrls(text: string): string {
  return text.replace(URL_TEXT, (url) => {
    try {
      return `${new URL(url).origin}/…`;
    } catch {
      return '[link]';
    }
  });
}

/** Drops any style declaration that could fetch something or run something. */
function safeStyle(style: string): string {
  return style
    .split(';')
    .filter((declaration) => !/url\s*\(|expression|@import|\\/i.test(declaration))
    .join(';');
}

function clean(html: string, imageOrigin: string): string {
  return sanitizeHtml(html, {
    allowedTags: TAGS,
    allowedAttributes: { '*': ATTRIBUTES, img: [...ATTRIBUTES, 'src', 'alt'] },
    allowedSchemes: ['https', 'http', 'data'],
    allowedSchemesAppliedToAttributes: ['src'],
    allowProtocolRelative: false,
    // A link keeps its words and loses its target: "a" has no href in the allowed attributes.
    textFilter: (text) => redactUrls(text),
    transformTags: {
      '*': (tagName, attribs) => ({ tagName, attribs: attribs.style ? { ...attribs, style: safeStyle(attribs.style) } : attribs }),
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !allowedImage(frame.attribs.src, imageOrigin),
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'head'],
  });
}

function allowedImage(src: string | undefined, imageOrigin: string): boolean {
  if (!src) return false;
  if (/^data:image\/(png|jpe?g|gif|webp);/i.test(src)) return true;
  try {
    return new URL(src).origin === imageOrigin;
  } catch {
    return false;
  }
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The document for a stored HTML body, or a plain-text one, or null when there is neither. */
export function viewableMail(body: { html?: string | null; text?: string | null }, webOrigin: string): string | null {
  const origin = new URL(webOrigin).origin;
  const content = body.html?.trim()
    ? clean(body.html, origin)
    : body.text?.trim()
      ? `<pre style="white-space:pre-wrap;font:14px sans-serif">${escapeText(redactUrls(body.text))}</pre>`
      : null;
  if (content === null) return null;
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src data: ${origin}; form-action 'none'; base-uri 'none'`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body style="margin:0;font-family:sans-serif">${content}</body></html>`;
}
