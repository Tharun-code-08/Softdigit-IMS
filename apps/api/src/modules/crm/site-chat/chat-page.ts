import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import type { ChatView } from './public-chat.service';
import { textOn } from './site-address';

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const TURNSTILE = 'https://challenges.cloudflare.com';

const style = (colour: string) => `
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;display:flex;flex-direction:column;font-family:system-ui,-apple-system,Segoe UI,Roboto,'Noto Sans',sans-serif;background:#fff;color:#0f172a;font-size:15px}
header{padding:12px 16px;background:${colour};color:${textOn(colour)};font-weight:600}
main{flex:1;overflow-y:auto;padding:16px}
p{margin:0 0 14px;line-height:1.45;color:#334155;white-space:pre-line}
label{display:block;font-size:14px;font-weight:600;margin:0 0 12px}
input[type=text],input[type=tel],input[type=email],textarea{display:block;width:100%;margin-top:4px;padding:10px;font:inherit;font-weight:400;font-size:16px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:inherit}
.tick{display:flex;gap:10px;align-items:flex-start;font-weight:400}
.tick input{width:18px;height:18px;margin:2px 0 0;flex:none}
button{padding:11px 16px;border:0;border-radius:8px;background:${colour};color:${textOn(colour)};font:inherit;font-weight:600}
button[disabled]{opacity:.6}
#begin button{width:100%}
.error{padding:10px 12px;border-radius:8px;background:#fef2f2;color:#991b1b}
.hp{position:absolute;left:-9999px}
.check{margin:0 0 12px;min-height:65px}
ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
li{max-width:85%;padding:8px 12px;border-radius:12px;background:#f1f5f9;white-space:pre-wrap;overflow-wrap:anywhere}
li.visitor{align-self:flex-end;background:#e0e7ff}
#more{display:flex;gap:8px;padding:10px;border-top:1px solid #e2e8f0}
#more textarea{margin:0;flex:1;resize:none}
[hidden]{display:none!important}
`;

/**
 * The program of the page. Everything somebody wrote is put in as text, never as HTML. The token stays in this frame's own
 * storage and goes in a header, never into an address. Asked again every five seconds while somebody looks at it.
 */
const SCRIPT = `(function () {
  'use strict';
  var base = location.pathname;
  if (base.slice(-1) === '/') base = base.slice(0, -1);
  var store = 'sd-chat:' + base;
  var token = null;
  var timer = 0;
  var byId = function (id) { return document.getElementById(id); };
  var begin = byId('begin'), more = byId('more'), list = byId('said'), talk = byId('talk'), problem = byId('problem'), words = byId('words');
  var pending = null;
  try { token = localStorage.getItem(store); } catch (e) { /* kept for this visit only */ }
  function keep(value) {
    token = value;
    try { if (value) localStorage.setItem(store, value); else localStorage.removeItem(store); } catch (e) { /* as above */ }
  }
  function call(method, path, body) {
    var headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers['X-Chat-Token'] = token;
    return fetch(base + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store' }).then(function (answer) {
      return answer.json().catch(function () { return {}; }).then(function (json) { return { status: answer.status, data: json.data || {} }; });
    });
  }
  function say(text) { problem.textContent = text || ''; problem.hidden = !text; }
  function wrong(status) { say(status === 429 ? 'Too many messages in a short time. Please wait a little.' : 'This did not work. Please try again.'); }
  function show(messages) {
    var known = list.children.length;
    list.textContent = '';
    messages.forEach(function (one) {
      var item = document.createElement('li');
      item.className = one.from === 'visitor' ? 'visitor' : 'shop';
      item.textContent = one.text;
      list.appendChild(item);
    });
    begin.hidden = true; talk.hidden = false; more.hidden = false;
    if (messages.length !== known) document.querySelector('main').scrollTop = 1e9;
  }
  function anew() { keep(null); clearTimeout(timer); begin.hidden = false; talk.hidden = true; more.hidden = true; }
  function later() { clearTimeout(timer); timer = setTimeout(look, document.hidden ? 60000 : 5000); }
  function look() {
    clearTimeout(timer);
    if (!token) return;
    call('GET', '/messages').then(function (answer) {
      if (answer.status === 404) return anew();
      if (answer.status === 200) show(answer.data.messages);
      later();
    }, later);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) look(); });
  begin.addEventListener('submit', function (event) {
    event.preventDefault();
    var form = new FormData(begin), button = begin.querySelector('button');
    var of = function (name) { return form.get(name) || ''; };
    button.disabled = true; say('');
    call('POST', '/start', { name: of('name'), phone: of('phone'), email: of('email'), text: of('text'), website: of('website'), consent: of('consent'), check: of('cf-turnstile-response') }).then(function (answer) {
      button.disabled = false;
      if (answer.status === 200 && answer.data.token) { keep(answer.data.token); show(answer.data.messages); return later(); }
      if (window.turnstile) window.turnstile.reset();
      if (answer.status === 200 && answer.data.error) say(answer.data.error); else wrong(answer.status);
    }, function () { button.disabled = false; wrong(0); });
  });
  function newId() {
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
  }
  function send() {
    var text = words.value.trim(), button = more.querySelector('button');
    if (!text || button.disabled) return;
    // The same message again after a lost answer keeps its id, so that it is kept once.
    if (!pending || pending.text !== text) pending = { text: text, id: newId() };
    button.disabled = true; say('');
    call('POST', '/messages', pending).then(function (answer) {
      button.disabled = false;
      if (answer.status === 404) return anew();
      if (answer.status !== 200) return wrong(answer.status);
      words.value = ''; pending = null; show(answer.data.messages); later();
    }, function () { button.disabled = false; wrong(0); });
  }
  more.addEventListener('submit', function (event) { event.preventDefault(); send(); });
  words.addEventListener('keydown', function (event) { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } });
  if (token) look();
})();`;

/** The page inside the chat box. It may be framed by the websites of the shop and by nobody else. */
export function sendChatPage(res: Response, { shop, colour, greeting, consent, origins, siteKey }: ChatView) {
  const nonce = randomBytes(16).toString('base64');
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}' ${TURNSTILE}; frame-src ${TURNSTILE}; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors ${origins.join(' ')}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(200).type('html').send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(shop)}</title>
<style nonce="${nonce}">${style(colour)}</style>
</head>
<body>
<header>${escapeHtml(shop)}</header>
<main>
<p>${escapeHtml(greeting)}</p>
<div id="talk" hidden><ul id="said" aria-live="polite" aria-label="Messages"></ul></div>
<p id="problem" class="error" role="alert" hidden></p>
<form id="begin">
<label class="hp" aria-hidden="true">Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label>
<label>Your name<input type="text" name="name" required maxlength="120" autocomplete="name"></label>
<label>Phone number<input type="tel" name="phone" maxlength="30" autocomplete="tel"></label>
<label>or email<input type="email" name="email" maxlength="254" autocomplete="email"></label>
<label>Your question<textarea name="text" rows="3" required maxlength="1000"></textarea></label>
<label class="tick"><input type="checkbox" name="consent" value="yes" required><span>${escapeHtml(consent)}</span></label>
<div class="check"><div class="cf-turnstile" data-sitekey="${escapeHtml(siteKey)}" data-size="flexible"></div></div>
<button type="submit">Start the chat</button>
</form>
</main>
<form id="more" hidden><textarea id="words" rows="2" maxlength="1000" aria-label="Your message" placeholder="Write a message"></textarea><button type="submit">Send</button></form>
<script nonce="${nonce}">${SCRIPT}</script>
<script nonce="${nonce}" src="${TURNSTILE}/turnstile/v0/api.js" async defer></script>
</body>
</html>`);
}
