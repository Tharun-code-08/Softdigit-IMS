import { describe, expect, it } from 'vitest';
import { splitPhoneCss } from './phone-css';

describe('splitPhoneCss', () => {
  it('moves phone-only rules and leaves everything else', () => {
    const { main, phone } = splitPhoneCss(
      '.a{color:red}@media (width<=767px){.a{color:blue}}@media (width>=48rem){.a{color:green}}@media screen and (max-width: 767px){.b{top:0}}',
    );
    expect(main).toBe('.a{color:red}@media (width>=48rem){.a{color:green}}');
    expect(phone).toBe('@media (width<=767px){.a{color:blue}}@media screen and (max-width: 767px){.b{top:0}}');
  });

  it('keeps a rule in its cascade layer', () => {
    const { main, phone } = splitPhoneCss('@layer base,utilities;@layer utilities{.p{padding:1px}@media not all and (width>=48rem){.max-md\\:p{padding:0}}}');
    expect(main).toBe('@layer base,utilities;@layer utilities{.p{padding:1px}}');
    expect(phone).toBe('@layer utilities{@media not all and (width>=48rem){.max-md\\:p{padding:0}}}');
  });

  it('leaves a query that also matches wider screens', () => {
    const css = '@media (width<=767px),print{.a{color:red}}@media not all and (width>=64rem){.b{color:red}}';
    expect(splitPhoneCss(css)).toEqual({ main: css, phone: '' });
  });
});
