import postcss, { type AtRule, type Container, type Root } from 'postcss';

/**
 * Build step (vite.config.ts): moves the rules that only apply below 768px out of the main stylesheet into their own
 * file, which index.html loads with PHONE_MEDIA. Wider screens then neither wait for it nor carry its size in the
 * main stylesheet. Both files are held to a size by scripts/check-web-bundle-budget.mjs.
 *
 * The phone file loads after the main one, so inside the same cascade layer a phone rule wins over a main one of equal
 * specificity. Layer order does not change: the main file has already declared it.
 */

/** Matches wherever one of the moved queries can: the hand-written 767px and Tailwind's `max-md:` (48rem). */
export const PHONE_MEDIA = '(max-width: 767px), not all and (min-width: 48rem)';

const PHONE_QUERY = /\(\s*(?:max-width\s*:\s*767px|width\s*<=\s*767px|width\s*<\s*48rem)\s*\)|^not all and \(\s*(?:min-width\s*:|width\s*>=)\s*48rem\s*\)$/;

function isPhoneOnly(node: AtRule): boolean {
  return node.name === 'media' && !node.params.includes(',') && PHONE_QUERY.test(node.params.trim());
}

function move(from: Container, to: Container): void {
  for (const node of [...(from.nodes ?? [])]) {
    if (node.type !== 'atrule') continue;
    if (isPhoneOnly(node)) {
      to.append(node); // append takes the node out of its old place
    } else if (node.name === 'layer' && node.nodes) {
      const layer = node.clone({ nodes: [] });
      move(node, layer);
      if (layer.nodes?.length) to.append(layer);
    }
  }
}

export function splitPhoneCss(css: string): { main: string; phone: string } {
  const main: Root = postcss.parse(css);
  const phone = postcss.root();
  move(main, phone);
  return { main: main.toString(), phone: phone.toString() };
}
