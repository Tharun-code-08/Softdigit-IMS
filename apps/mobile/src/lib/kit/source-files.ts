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
