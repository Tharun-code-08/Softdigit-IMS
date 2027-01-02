import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import type { FormContent } from './form-content';

export const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const TURNSTILE = 'https://challenges.cloudflare.com';

const STYLE = `
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,'Noto Sans',sans-serif;background:#fff;color:#0f172a}
main{max-width:480px;margin:0 auto;padding:20px 16px 32px}
h1{font-size:22px;margin:0 0 8px}
p{font-size:15px;line-height:1.5;margin:0 0 16px;color:#334155;white-space:pre-line}
label{display:block;font-size:14px;font-weight:600;margin:0 0 14px}
input[type=text],input[type=tel],input[type=email],select,textarea{display:block;width:100%;margin-top:6px;padding:11px 12px;font:inherit;font-weight:400;font-size:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:inherit}
input[type=file]{display:block;width:100%;margin-top:6px;font:inherit;font-weight:400}
.tick{display:flex;gap:10px;align-items:flex-start;font-weight:400}
.tick input{width:18px;height:18px;margin:2px 0 0;flex:none}
button{width:100%;padding:13px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font:inherit;font-weight:600;font-size:16px}
button[aria-busy=true]{opacity:.7;cursor:progress}
button[aria-busy=true]::after{content:"";display:inline-block;width:14px;height:14px;margin-left:10px;vertical-align:-2px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:turn .8s linear infinite}
@keyframes turn{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){button[aria-busy=true]::after{animation-duration:4s}}
.error{padding:10px 12px;border-radius:8px;background:#fef2f2;color:#991b1b}
.hp{position:absolute;left:-9999px}
.check{margin:0 0 14px;min-height:65px}
`;

/**
 * Shows on the button that the page is being sent, and takes no second press meanwhile. Without words, because a form can be
 * in any language. The button comes back when somebody returns to the page, or stopped the sending.
 */
const SENDING = `(function () {
  var form = document.querySelector('form'), button = form.querySelector('button[type=submit]');
  function busy(on) { button.disabled = on; if (on) button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy'); }
  form.addEventListener('submit', function () { busy(true); setTimeout(busy, 20000, false); });
  window.addEventListener('pageshow', function () { busy(false); });
})();`;

export type PageValues = Record<string, string | undefined>;
export type FormView = {
  content: FormContent;
  version: number;
  /** Made for this page: the same page sent twice is one enquiry. */
  nonce: string;
  siteKey: string;
  files: boolean;
  campaign: string | null;
  values?: PageValues;
  error?: string;
};

/**
 * These pages are shown inside other people's websites, so they alone may be framed. They run nothing but the check
 * that a person is there and the sign on the button (`SENDING`), load nothing else, and send only to this server.
 */
export function sendPage(res: Response, status: number, language: string, title: string, body: (nonce: string) => string, css = '') {
  const nonce = randomBytes(16).toString('base64');
  const html = body(nonce);
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}' ${TURNSTILE}; frame-src ${TURNSTILE}; form-action 'self'; base-uri 'none'; frame-ancestors *`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.status(status).type('html').send(`<!doctype html>
<html lang="${escapeHtml(language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">${STYLE}${css}</style>
</head>
<body><main>${html}</main>${html.includes('<form ') ? `
<script nonce="${nonce}">${SENDING}</script>` : ''}</body>
</html>`);
}

/** A title and a sentence: the thank-you, or why nothing can be sent. */
export const sendMessagePage = (res: Response, status: number, language: string, title: string, message: string) =>
  sendPage(res, status, language, title, () => `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);

/** `solved`: whether a ticket was solved, instead of how a sale was. */
export type FeedbackView = { shop: string; asks?: 'sale' | 'solved'; error?: string; rating?: string; words?: string };
const STARS = ['Very bad', 'Bad', 'All right', 'Good', 'Very good'].map((label, i) => ({ value: String(i + 1), label }));
const YES_NO = [{ value: '5', label: 'Yes, it is solved' }, { value: '1', label: 'No, not yet' }];
/** A question after a sale: one choice, and words if somebody wants to write some. */
export function sendFeedbackPage(res: Response, status: number, { shop, asks, error, rating, words }: FeedbackView) {
  const title = asks === 'solved' ? `${shop}: was it solved?` : `How was it at ${shop}?`;
  return sendPage(res, status, 'en', title, () => `
<h1>${escapeHtml(title)}</h1>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form method="post" accept-charset="utf-8">
${(asks === 'solved' ? YES_NO : STARS).map(({ value, label }) => `<label class="tick"><input type="radio" name="rating" value="${value}" required${rating === value ? ' checked' : ''}><span>${label}</span></label>`).join('')}
<label>What should we know? (optional)<textarea name="words" rows="4" maxlength="1000">${escapeHtml(words ?? '')}</textarea></label>
<button type="submit">Send</button>
</form>`);
}

/** One button: the emails stop only when somebody presses it. */
export const sendStopPage = (res: Response, company: string) =>
  sendPage(res, 200, 'en', 'No more emails', () => `
<h1>No more offers by email?</h1>
<p>${escapeHtml(company)} will send you no more offers by email. You still get bills and answers to your questions.</p>
<form method="post"><button type="submit">Stop these emails</button></form>`);

/**
 * Shows a conditional question only while its answer is chosen, without any script. Only positions go into the style,
 * never the company's words. A browser that cannot do this shows the question always, and the server ignores it.
 */
function conditions(questions: FormContent['questions']): string {
  const rules = questions.flatMap((question, i) => {
    if (!question.showIf) return [];
    // The first option is the empty one, and positions count from 1.
    const at = questions[question.showIf.question]!.choices.indexOf(question.showIf.is) + 2;
    return `#w${i}{display:none}form:has(select[name=q${question.showIf.question}] option:nth-child(${at}):checked) #w${i}{display:block}`;
  });
  return rules.length > 0 ? `@supports selector(:has(*)){${rules.join('')}}` : '';
}

export function sendFormPage(res: Response, status: number, view: FormView) {
  const { content, values = {} } = view;
  const { labels } = content;
  const value = (name: string) => escapeHtml(values[name] ?? '');
  const field = (name: string, label: string, type: string, more: string) => `<label>${escapeHtml(label)}<input type="${type}" name="${name}" value="${value(name)}" ${more}></label>`;
  const questions = content.questions.map((question, i) => {
    const name = `q${i}`;
    // One that may be hidden is never "required" to the browser: it would stop the sending of a form nobody can see it on.
    const required = question.required && !question.showIf ? 'required' : '';
    const wrapped = (html: string) => (question.showIf ? `<div id="w${i}">${html}</div>` : html);
    if (question.choices.length === 0) return wrapped(field(name, question.label, 'text', `maxlength="300" ${required}`));
    const options = question.choices.map((choice) => `<option${values[name] === choice ? ' selected' : ''}>${escapeHtml(choice)}</option>`).join('');
    return wrapped(`<label>${escapeHtml(question.label)}<select name="${name}" ${required}><option value=""></option>${options}</select></label>`);
  });
  const ticks = content.ticks.map((tick, i) => `<label class="tick"><input type="checkbox" name="tick${i}" value="yes"${values[`tick${i}`] ? ' checked' : ''}><span>${escapeHtml(tick.text)}</span></label>`);

  return sendPage(res, status, content.language, content.title, () => `
<h1>${escapeHtml(content.title)}</h1>
${content.intro ? `<p>${escapeHtml(content.intro)}</p>` : ''}
${view.error ? `<p class="error" role="alert">${escapeHtml(view.error)}</p>` : ''}
<form method="post"${view.files ? ' enctype="multipart/form-data"' : ''} accept-charset="utf-8">
<input type="hidden" name="nonce" value="${escapeHtml(view.nonce)}">
<input type="hidden" name="v" value="${view.version}">
<input type="hidden" name="c" value="${escapeHtml(view.campaign ?? '')}">
<label class="hp" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
${field('name', labels.name, 'text', 'required maxlength="120" autocomplete="name"')}
${field('phone', labels.phone, 'tel', `${content.askEmail ? '' : 'required '}maxlength="30" autocomplete="tel"`)}
${content.askEmail ? field('email', labels.email, 'email', 'maxlength="254" autocomplete="email"') : ''}
${content.askCity ? field('city', labels.city, 'text', 'maxlength="80" autocomplete="address-level2"') : ''}
${questions.join('')}
${content.askMessage ? `<label>${escapeHtml(labels.message)}<textarea name="message" rows="3" maxlength="1000">${value('message')}</textarea></label>` : ''}
${view.files ? `<label>${escapeHtml(labels.files)}<input type="file" name="files" multiple accept="image/jpeg,image/png,image/webp,application/pdf"></label>` : ''}
${ticks.join('')}
<div class="check"><div class="cf-turnstile" data-sitekey="${escapeHtml(view.siteKey)}"></div></div>
<button type="submit">${escapeHtml(content.button)}</button>
</form>
<script src="${TURNSTILE}/turnstile/v0/api.js" async defer></script>`, conditions(content.questions));
}
