// @vitest-environment node
import { transform } from 'lightningcss';
import { describe, expect, it } from 'vitest';
import css from './mobile.css?raw';

describe('mobile.css, as the production build writes it', () => {
  // Written together with `transform: none`, the minifier dropped `translate: none`: every pop-up (the app menu, a
  // product's details) then sat half off the top left of a phone, in the built app only.
  it('keeps pop-ups on the screen', () => {
    const { code } = transform({ filename: 'mobile.css', code: new TextEncoder().encode(css), minify: true });
    const sheet = /\[role=dialog\]\[data-slot=dialog-content\],\[role=dialog\]\.m-sheet\{([^}]*)\}/.exec(new TextDecoder().decode(code))?.[1];
    expect(sheet).toContain('translate:none!important');
  });
});
