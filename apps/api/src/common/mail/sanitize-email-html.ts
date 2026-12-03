import sanitizeHtml = require('sanitize-html');

/**
 * Allowlist sanitiser for tenant-authored notification email HTML
 * (OWASP ASVS V1.3.1). Applied when a template is saved and again when it is
 * rendered, so rows stored before sanitising existed are cleaned too.
 *
 * Only presentational markup survives: no scripts, styles, frames, forms,
 * embedded objects, SVG/MathML, event handlers or script-capable URLs.
 * `{{placeholder}}` tokens are plain text to the parser, so they pass through
 * unchanged in text and in `href`/`src` attribute values.
 */

/** Upper bound accepted for a stored HTML body (also enforced by the DTO). */
export const EMAIL_HTML_MAX_LENGTH = 100_000;

const ALLOWED_TAGS = [
  'p', 'br', 'div', 'span', 'hr', 'blockquote', 'center', 'font', 'small', 'sup', 'sub',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li',
  'strong', 'b', 'em', 'i', 'u',
  'a', 'img',
];

const GLOBAL_ATTRIBUTES = [
  'align', 'valign', 'width', 'height', 'border', 'cellpadding', 'cellspacing',
  'bgcolor', 'colspan', 'rowspan', 'style', 'class', 'title', 'alt', 'dir',
];

/**
 * CSS values may only use characters needed for colours, lengths, keywords
 * and font names, and never a function that loads or evaluates something.
 */
const SAFE_CSS_VALUE =
  /^(?![\s\S]*(?:url|expression|image-set|image|element|var|attr)\s*\()(?![\s\S]*(?:javascript|vbscript|data)\s*:)[-#%.,'"()/!+\w\s]*$/i;

const STYLE_PROPERTIES = [
  'color', 'background', 'background-color',
  'font', 'font-family', 'font-size', 'font-style', 'font-variant', 'font-weight',
  'text-align', 'text-decoration', 'text-transform', 'letter-spacing', 'line-height',
  'white-space', 'vertical-align', 'display',
  'width', 'height', 'max-width', 'min-width', 'max-height', 'min-height',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-color', 'border-style', 'border-width', 'border-radius',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-left-radius', 'border-bottom-right-radius',
  'border-collapse', 'border-spacing',
];

const ALLOWED_STYLES: Record<string, RegExp[]> = Object.fromEntries(
  STYLE_PROPERTIES.map((property) => [property, [SAFE_CSS_VALUE]]),
);

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    '*': GLOBAL_ATTRIBUTES,
    a: ['href', 'target', 'rel', 'name'],
    img: ['src'],
    font: ['color', 'face', 'size'],
  },
  allowedSchemes: ['https', 'http', 'mailto', 'tel'],
  // Images: https and inline attachments only; no data: or plain-http beacons.
  allowedSchemesByTag: { img: ['https', 'cid'] },
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  allowedStyles: { '*': ALLOWED_STYLES },
  // Disallowed tags are dropped; these also lose their text content.
  nonTextTags: [
    'script', 'style', 'textarea', 'option', 'noscript', 'title', 'head',
    'iframe', 'object', 'embed', 'svg', 'math', 'template', 'xmp', 'select', 'button',
  ],
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }, true),
  },
};

const FULL_DOCUMENT = /^\s*(?:<!doctype|<html)/i;
const BODY_CONTENT = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i;

/** True when the HTML is a whole document rather than a body fragment. */
export function isFullHtmlDocument(html: string): boolean {
  return FULL_DOCUMENT.test(html);
}

/**
 * Sanitise email HTML. A full document is reduced to the sanitised content of
 * its `<body>` (the caller re-wraps it in the standard layout).
 */
export function sanitizeEmailHtml(html: string | null | undefined): string {
  if (!html) return '';
  let source = html;
  if (isFullHtmlDocument(source)) {
    const body = BODY_CONTENT.exec(source);
    if (body) source = body[1];
  }
  return sanitizeHtml(source, SANITIZE_OPTIONS).trim();
}
