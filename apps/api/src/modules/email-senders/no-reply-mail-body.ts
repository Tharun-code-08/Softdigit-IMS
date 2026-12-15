import sanitizeHtml = require('sanitize-html');

/**
 * The text of an email as an operator may read it in the Control Center. The first of two layers (the page shows it
 * in a sandboxed frame with a restrictive content policy as the second):
 *
 *  - no scripts, styles blocks, forms, frames, objects or meta tags; event handler attributes are dropped;
 *  - every link keeps its text but loses its target, and an address written out as text keeps only its host
 *    ("app.softdigitconsulting.com/…"), so nothing in a logged email (an unsubscribe link, a document link, a payment
 *    link, a token in a "copy this link" line) can be followed or copied from here;
 *  - images only from `data:` (raster formats) or the given origins (the web app, where the email logo is served),
 *    so opening an email fetches nothing from anyone else;
 *  - inline styles stay for the layout, without anything that loads a resource (`url()`, `@import`) or runs code.
 */
export type OperatorBodyOptions = {
  /** Origins images may come from, e.g. https://app.softdigitconsulting.com. */
  imageOrigins: string[];
};

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;
const UNSAFE_STYLE = /@import|behaviou?r\s*:|-moz-binding|javascript\s*:|vbscript\s*:|\\/i;
/** The only CSS functions a kept declaration may use: colours and arithmetic, none of which can load anything. */
const SAFE_STYLE_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'calc', 'min', 'max', 'clamp']);

function safeDeclaration(part: string): boolean {
  // A backslash is refused outright: CSS escapes can spell url( or image-set( without the letters.
  if (part.length === 0 || UNSAFE_STYLE.test(part)) return false;
  for (const match of part.matchAll(/([a-z0-9_-]*)\s*\(/gi)) {
    if (!SAFE_STYLE_FUNCTIONS.has(match[1].toLowerCase())) return false;
  }
  return true;
}

/** An inline style without the declarations that could load something (url(), image-set(), ...) or run code. */
export function cleanInlineStyle(style: string | undefined): string | undefined {
  if (!style) return undefined;
  const kept = style
    .split(';')
    .map((part) => part.trim())
    .filter(safeDeclaration);
  return kept.length ? kept.join('; ') : undefined;
}

function originOf(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

// Sentence punctuation right after an address is not part of it.
const TEXT_URL = /\b(?:https?:\/\/|www\.)[^\s<>"']*[^\s<>"'.,;:!?)\]]/gi;

/** A web address written out in the text, cut to its host: the path and query can carry a token. */
export function hideTextUrls(text: string): string {
  return text.replace(TEXT_URL, (found) => {
    const host = /^(?:https?:\/\/)?([^/?#\s]+)/i.exec(found)?.[1] ?? '';
    return host ? `${host.replace(/^[^@]*@/, '')}/…` : '[link removed]';
  });
}

function withCleanStyle(attribs: sanitizeHtml.Attributes): sanitizeHtml.Attributes {
  const { style, ...rest } = attribs;
  const clean = cleanInlineStyle(style);
  return clean ? { ...rest, style: clean } : rest;
}

const COMMON_ATTRIBUTES = ['style', 'align', 'valign', 'width', 'height', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'role', 'dir', 'lang', 'colspan', 'rowspan', 'class'];

export function sanitizeMailForOperators(html: string, options: OperatorBodyOptions): string {
  const allowedOrigins = new Set(options.imageOrigins.map((o) => originOf(o)).filter((o): o is string => !!o));
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'center', 'font'],
    // The content of these goes too, not only the tag (a title would otherwise show as text at the top).
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'head'],
    disallowedTagsMode: 'discard',
    allowedAttributes: {
      '*': COMMON_ATTRIBUTES,
      img: [...COMMON_ATTRIBUTES, 'src', 'alt'],
      font: [...COMMON_ATTRIBUTES, 'color', 'size', 'face'],
    },
    allowedSchemes: [],
    allowedSchemesByTag: { img: ['data', 'https', 'http'] },
    allowProtocolRelative: false,
    // Styles are cleaned by hand below; sanitize-html's own parser would drop the ones it cannot read.
    parseStyleAttributes: false,
    textFilter: (text) => hideTextUrls(text),
    transformTags: {
      '*': (tagName, attribs) => ({ tagName, attribs: withCleanStyle(attribs) }),
      // A link keeps its text and loses where it goes.
      a: (_tagName, attribs) => ({ tagName: 'span', attribs: withCleanStyle({ ...(attribs.style ? { style: attribs.style } : {}), class: 'link-removed' }) }),
      img: (tagName, attribs): sanitizeHtml.Tag => {
        const src = attribs.src?.trim() ?? '';
        const origin = originOf(src);
        const allowed = DATA_IMAGE.test(src) || (origin !== null && allowedOrigins.has(origin));
        const rest = withCleanStyle(attribs);
        delete rest.src;
        if (allowed) return { tagName, attribs: { ...rest, src } };
        // Shown as a note where the image was, so nothing is fetched and the reader knows something is missing.
        return { tagName: 'span', attribs: { class: 'image-removed' }, text: rest.alt ? `[image not shown: ${rest.alt}]` : '[image not shown]' };
      },
    },
  });
}
