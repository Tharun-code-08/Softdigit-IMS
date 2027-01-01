import { describe, expect, it } from 'vitest';
import { filesIn, importsOf, pages } from './source-files';

/** The hooks of the kit that do not stand in its folders. */
const KIT_HOOKS = [
  'use-actions', 'use-changing-list', 'use-company-clock', 'use-create-form', 'use-edit-form', 'use-leave-guard', 'use-list-address', 'use-paged-list', 'use-paper', 'use-pulled', 'use-step', 'use-typed', 'use-undo', 'use-whole-list',
].map((name) => `hooks/${name}`);
/** They write what is typed to the phone. */
const KEEPS = ['hooks/use-form-draft', 'hooks/use-save-once', 'hooks/use-create-form', 'hooks/use-edit-form'];

const moduleOf = (file: string) => file.replace(/^src\//, '').replace(/\.tsx?$/, '');
const isKit = (name: string) => name.startsWith('components/kit/') || name.startsWith('lib/kit/') || KIT_HOOKS.includes(name);
const isHr = (name: string) => /(^|\/)hr\//.test(name) || name.startsWith('hooks/use-hr-');

const hooks = filesIn('src/hooks');
const kit = [...filesIn('src/components/kit'), ...filesIn('src/lib/kit'), ...hooks].filter((file) => isKit(moduleOf(file)));
const hr = [...filesIn('src/components/hr'), ...filesIn('src/lib/hr'), ...hooks.filter((file) => isHr(moduleOf(file))), ...pages().filter((file) => file.startsWith('app/(app)/hr/'))];

describe('what the files import', () => {
  it('is found, or the rules below would say nothing', () => {
    expect([kit.length > 30, hr.length > 300]).toEqual([true, true]);
    for (const name of KIT_HOOKS) expect(kit.map(moduleOf)).toContain(name);
    expect(importsOf('src/components/hr/HrForm.tsx')).toEqual(expect.arrayContaining(['components/kit/FormPage', 'components/kit/FormSheet', 'hooks/use-hr-form']));
    expect(importsOf('src/hooks/use-create-form.ts')).toEqual(expect.arrayContaining(['hooks/use-form-draft', 'hooks/use-save-once']));
  });

  it('the kit knows nothing of HR', () => {
    expect(kit.flatMap((file) => importsOf(file).filter(isHr).map((to) => `${file} imports ${to}`))).toEqual([]);
  });

  it('HR writes nothing that is typed to the phone', () => {
    expect(hr.flatMap((file) => importsOf(file).filter((to) => KEEPS.includes(to)).map((to) => `${file} imports ${to}`))).toEqual([]);
  });

  it('no piece of the kit that HR uses does it either', () => {
    const files = new Map(kit.map((file) => [moduleOf(file), file]));
    const seen = new Set(hr.flatMap(importsOf).filter((to) => files.has(to)));
    // What is added while it goes on is looked at too.
    for (const name of seen) {
      const file = files.get(name);
      if (file) for (const to of importsOf(file)) if (files.has(to) || KEEPS.includes(to)) seen.add(to);
    }
    expect(seen.has('components/kit/FormPage')).toBe(true);
    expect(KEEPS.filter((name) => seen.has(name))).toEqual([]);
  });
});
