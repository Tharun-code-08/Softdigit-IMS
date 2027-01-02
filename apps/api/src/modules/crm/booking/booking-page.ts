import type { Response } from 'express';
import { escapeHtml, sendPage, TURNSTILE, type PageValues } from '../forms/form-page';

const STYLE = `
nav{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
nav a,nav b{padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;color:inherit;text-decoration:none}
nav b{border-color:#1d4ed8;background:#1d4ed8;color:#fff}
fieldset{border:0;margin:0 0 16px;padding:0}
legend{font-size:14px;font-weight:600;margin:0 0 8px;padding:0}
.times{display:flex;flex-wrap:wrap;gap:8px}
.times label{display:flex;gap:6px;align-items:center;margin:0;padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;font-weight:400}
.times input{width:16px;height:16px;margin:0}
`;

export type BookingView = {
  shop: string;
  /** Only the first name, and only of a page that is one person's. */
  host: string | null;
  title: string;
  intro: string;
  minutes: number;
  zone: string;
  days: { day: string; label: string }[];
  day: string | null;
  times: { at: string; label: string }[];
  tick: string;
  nonce: string;
  version: number;
  siteKey: string;
  values?: PageValues;
  error?: string;
};

/**
 * A page where a customer picks a free time. It shows free times and nothing else: not why another one is gone, not with
 * whom, and nothing of the shop but its name. It works without our script, as the page of a lead form: the days are plain links.
 */
export function sendBookingPage(res: Response, view: BookingView) {
  const value = (name: string) => escapeHtml(view.values?.[name] ?? '');
  const field = (name: string, label: string, type: string, more: string) => `<label>${label}<input type="${type}" name="${name}" value="${value(name)}" ${more}></label>`;
  const days = view.days.map(({ day, label }) => (day === view.day ? `<b aria-current="date">${escapeHtml(label)}</b>` : `<a href="?day=${day}">${escapeHtml(label)}</a>`)).join('');
  const times = view.times.map(({ at, label }) => `<label><input type="radio" name="at" value="${at}" required${view.values?.at === at ? ' checked' : ''}><span>${escapeHtml(label)}</span></label>`).join('');
  return sendPage(res, 200, 'en', view.title, () => `
<h1>${escapeHtml(view.title)}</h1>
<p>${escapeHtml([view.host ? `With ${view.host}, ${view.shop}` : view.shop, `${view.minutes} minutes`].join(' · '))}</p>
${view.intro ? `<p>${escapeHtml(view.intro)}</p>` : ''}
${view.error ? `<p class="error" role="alert">${escapeHtml(view.error)}</p>` : ''}
${view.days.length === 0 ? '<p>There is no free time at the moment. Please try again on another day.</p>' : `
<nav aria-label="Day">${days}</nav>
<form method="post" accept-charset="utf-8">
<input type="hidden" name="nonce" value="${escapeHtml(view.nonce)}">
<input type="hidden" name="v" value="${view.version}">
<input type="hidden" name="day" value="${escapeHtml(view.day ?? '')}">
<label class="hp" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
<fieldset><legend>Free times (${escapeHtml(view.zone)})</legend><div class="times">${times}</div></fieldset>
${field('name', 'Your name', 'text', 'required maxlength="120" autocomplete="name"')}
${field('phone', 'Phone number', 'tel', 'maxlength="30" autocomplete="tel"')}
${field('email', 'Email', 'email', 'maxlength="254" autocomplete="email"')}
<label>What is it about? (optional)<textarea name="message" rows="3" maxlength="1000">${value('message')}</textarea></label>
<label class="tick"><input type="checkbox" name="tick0" value="yes"${view.values?.tick0 ? ' checked' : ''}><span>${escapeHtml(view.tick)}</span></label>
<p>We use what you type here for this meeting and to answer you.</p>
<div class="check"><div class="cf-turnstile" data-sitekey="${escapeHtml(view.siteKey)}"></div></div>
<button type="submit">Book this time</button>
</form>
<script src="${TURNSTILE}/turnstile/v0/api.js" async defer></script>`}`, STYLE);
}
