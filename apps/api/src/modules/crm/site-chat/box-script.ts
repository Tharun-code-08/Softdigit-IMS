import { textOn } from './site-address';

/** What a website gets that is not one of the shop's: it does nothing and says nothing. */
export const notHere = '/* This chat box is not open here. */\n';

/**
 * The script a shop puts on its website: a button that opens the chat page in a frame. It reads nothing of the website,
 * sets no cookie, and holds nothing of the shop but the colour. Where the page is, it takes from its own address.
 */
export const boxScript = (colour: string): string => `(function () {
  'use strict';
  var me = document.currentScript;
  if (!me || window.__sdChatBox) return;
  window.__sdChatBox = true;
  var page = me.src.split('/box.js')[0];
  var frame = null;
  var button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Chat';
  button.setAttribute('aria-expanded', 'false');
  button.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;padding:12px 20px;border:0;border-radius:24px;background:${colour};color:${textOn(colour)};font:600 15px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)';
  button.addEventListener('click', function () {
    var open = frame !== null && frame.style.display !== 'none';
    if (frame === null) {
      frame = document.createElement('iframe');
      frame.title = 'Chat';
      frame.src = page;
      frame.style.cssText = 'position:fixed;right:16px;bottom:72px;z-index:2147483000;width:360px;max-width:calc(100vw - 32px);height:540px;max-height:calc(100vh - 96px);border:1px solid #cbd5e1;border-radius:12px;background:#fff';
      document.body.appendChild(frame);
    } else frame.style.display = open ? 'none' : 'block';
    button.textContent = open ? 'Chat' : 'Close';
    button.setAttribute('aria-expanded', String(!open));
  });
  function add() { document.body.appendChild(button); }
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();
`;
