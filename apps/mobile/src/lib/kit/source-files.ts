/** Reading the source of the app, for the tests that hold it to its own rules. Never imported by the app. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MOBILE = path.resolve(__dirname, '../../..');
const PAGES = 'app/(app)';

export const read = (file: string) => readFileSync(path.join(MOBILE, file), 'utf8');

/** The files below a folder of apps/mobile, such as `src/hooks`, without the tests. */
export const filesIn = (folder: string): string[] =>
  readdirSync(path.join(MOBILE, folder), { recursive: true, encoding: 'utf8' })
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.test.ts'));

export const pages = () => filesIn(PAGES);
export const pageOf = (file: string) => file.slice(PAGES.length + 1);

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)(['"])([^'"]+)\1/g;
/** What a file imports out of the app, as paths below `src` without an ending: `components/kit/Sheet`. */
export function importsOf(file: string): string[] {
  return [...read(file).matchAll(IMPORT)].flatMap(([, , from]) => {
    if (from.startsWith('@/')) return [from.slice(2)];
    if (!from.startsWith('.')) return [];
    const to = path.posix.join(path.posix.dirname(file), from);
    return to.startsWith('src/') ? [to.slice('src/'.length)] : [];
  }).map((to) => to.replace(/\.tsx?$/, ''));
}

/** Where a comment or a text in quotes that begins at `at` is over, or `at` itself where neither begins. */
function past(source: string, at: number): number {
  const two = source.slice(at, at + 2);
  if (two === '/*') return ends(source.indexOf('*/', at + 2), 2, source);
  // Not the two strokes of an address.
  if (two === '//' && source[at - 1] !== ':') return ends(source.indexOf('\n', at), 0, source);
  const quote = source[at];
  if (quote !== "'" && quote !== '"' && quote !== '`') return at;
  for (let i = at + 1; i < source.length; i += 1) {
    if (source[i] === '\\') i += 1;
    else if (source[i] === quote) return i + 1;
    // An apostrophe in what is drawn, and no quote.
    else if (source[i] === '\n' && quote !== '`') return at;
    else if (quote === '`' && source.startsWith('${', i)) i = closing(source, i + 1) - 1;
  }
  return at;
}
const ends = (found: number, length: number, source: string) => (found < 0 ? source.length : found + length);

/** Where the bracket that opens at `at` is closed, with brackets in texts and comments left out. */
function closing(source: string, at: number): number {
  let depth = 0;
  for (let i = at; i < source.length; i += 1) {
    const next = past(source, i);
    if (next > i) {
      i = next - 1;
      continue;
    }
    if ('{(['.includes(source[i])) depth += 1;
    else if ('})]'.includes(source[i])) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return source.length;
}

export type Tag = { /** `<Pressable onPress={() => go()} ...>` */ tag: string; /** Where it begins. */ at: number; /** What stands between it and its end. */ inside: string };
/** Every `<Name ...>` that is drawn, whole: a plain search would stop at the first `=>`. */
export function tagsOf(source: string, name: string): Tag[] {
  // What follows a word at once is a type: useRef<TextInput>.
  return [...source.matchAll(new RegExp(`(?<![\\w$.\\])])<${name}(?=[\\s/>])`, 'g'))].map(({ index }) => {
    let end = index + 1 + name.length;
    while (end < source.length && source[end] !== '>') end = '{(['.includes(source[end]) ? closing(source, end) : Math.max(past(source, end), end + 1);
    const tag = source.slice(index, end + 1);
    return { tag, at: index, inside: tag.endsWith('/>') ? '' : insideOf(source, end + 1, name) };
  });
}
function insideOf(source: string, from: number, name: string): string {
  let depth = 1;
  for (const found of source.slice(from).matchAll(new RegExp(`<${name}(?=[\\s/>])|</${name}>`, 'g'))) {
    depth += found[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return source.slice(from, from + found.index);
  }
  return source.slice(from);
}
/** The attributes of a tag with what each is given: `styles.chip` of `style={styles.chip}`. What is handed on as a whole, `{...rest}`, stands under "...". */
export function attributesOf(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  for (let i = tag.search(/[\s/>]/); i < tag.length; i += 1) {
    const next = past(tag, i);
    const name = /^[\w-]+/.exec(tag.slice(i))?.[0];
    if (next > i) i = next - 1;
    else if (tag[i] === '{') {
      const end = closing(tag, i);
      found.set('...', tag.slice(i + 1, end - 1).trim());
      i = end - 1;
    } else if (name) {
      const at = i + name.length;
      const isInBrackets = tag.startsWith('={', at);
      const end = isInBrackets ? closing(tag, at + 1) : tag[at] === '=' ? past(tag, at + 1) : at;
      found.set(name, isInBrackets ? tag.slice(at + 2, end - 1).trim() : tag.slice(at + 1, end) || 'true');
      i = end - 1;
    }
  }
  return found;
}

/** A source without its comments. */
export function withoutComments(source: string): string {
  let text = '';
  for (let i = 0; i < source.length; i += 1) {
    const next = past(source, i);
    if (next > i && source[i] !== '/') text += source.slice(i, next);
    if (next > i) i = next - 1;
    else text += source[i];
  }
  return text;
}
/** A word in capitals, a name inside the code or an address is read by nobody. */
const isRead = (text: string) => /[a-z]/.test(text) && (/[A-Za-z’'.,:] [A-Za-z(]/.test(text) || /^[A-Z][a-z]/.test(text));
/** What a person reads: the texts in quotes and what stands between two tags, without comments, imports and what only the code knows. */
export function textsOf(source: string): string[] {
  const code = withoutComments(source).replace(/^(?:import|export)\b[^;]*?\bfrom\s*['"][^'"]+['"];?/gm, '');
  const texts: string[] = [];
  let rest = '';
  for (let i = 0; i < code.length; i += 1) {
    const next = past(code, i);
    if (next > i) {
      texts.push(...partsOf(code.slice(i, next)));
      // So that two things beside it do not grow together.
      rest += '""';
      i = next - 1;
    } else rest += code[i];
  }
  // Between two tags also stand the halves of a choice: `/> : isLate ? <`.
  for (const [, drawn] of rest.matchAll(/>(?!\s*[:?&|])([^<>{}()=;"]*[a-z][^<>{}()=;"]*)(?=[<{])/g)) texts.push(drawn);
  return texts.map((text) => text.replace(/\s+/g, ' ').trim()).filter(isRead);
}
/** The text of a quote. One with something put in is said in its parts, and what is put in can hold texts itself. */
function partsOf(quoted: string): string[] {
  const text = quoted.slice(1, -1);
  if (quoted[0] !== '`') return [text];
  const parts: string[] = [''];
  for (let i = 0; i < text.length; i += 1) {
    if (!text.startsWith('${', i)) {
      parts[0] += text[i];
      continue;
    }
    const end = closing(text, i + 1);
    parts[0] += '…';
    parts.push(...textsOf(text.slice(i + 2, end - 1)));
    i = end - 1;
  }
  return parts;
}

/** The line that a file counts for in a test that only lets a number become less: the folder of a page below PAGES, or the file itself. */
export function lineOf(file: string): string {
  const name = file.replace(/\.tsx?$/, '');
  if (!name.startsWith(`${PAGES}/`)) return name.replace(/^src\//, '');
  const [first, second] = pageOf(name).split('/');
  return `app/${first === '(tabs)' ? `${first}/${second}` : first}`;
}
/** How often each line has something, the lines without it left out. */
export function countBy(files: readonly string[], count: (source: string, file: string) => number): Record<string, number> {
  const found: Record<string, number> = {};
  for (const file of files) {
    const many = count(read(file), file);
    if (many > 0) found[lineOf(file)] = (found[lineOf(file)] ?? 0) + many;
  }
  return found;
}
/** What has become more than it was, each with what may stand there. Empty when all is well. */
export const grown = (found: Readonly<Record<string, number>>, most: Readonly<Record<string, number>>): string[] =>
  Object.entries(found).filter(([line, many]) => many > (most[line] ?? 0)).map(([line, many]) => `${line}: ${many}, and there may be ${most[line] ?? 0}`);

/** Everything that is drawn or said: the pages, the components, the hooks and the rules. */
export const appFiles = () => [...filesIn('app'), ...filesIn('src')].filter((file) => !/^src\/lib\/kit\/source-\w+\.ts$/.test(file));
