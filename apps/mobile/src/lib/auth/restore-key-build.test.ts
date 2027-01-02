/** What a store build needs for the key that brings a sign-in back (plugins/with-restore-key). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import config from '../../../app.config';

type Change = (given: { modRequest: { platformProjectRoot: string } }) => Promise<unknown>;
const withRestoreKey: (app: object) => { mods: { android: { dangerous: Change } } } = createRequire(__filename)('../../../plugins/with-restore-key.js');
const RULE = '-keep class androidx.credentials.playservices.** { *; }';

let android = '';
const rules = () => path.join(android, 'app', 'proguard-rules.pro');
beforeEach(() => {
  android = mkdtempSync(path.join(tmpdir(), 'rules-'));
  mkdirSync(path.join(android, 'app'));
});
afterEach(() => rmSync(android, { recursive: true, force: true }));

it('is part of the build', () => expect(config.plugins).toContain('./plugins/with-restore-key'));

it('keeps the part that Android finds by its name only, beside the rules that are there, once', async () => {
  const change = () => withRestoreKey({ name: 'Sample', slug: 'sample' }).mods.android.dangerous({ modRequest: { platformProjectRoot: android } });
  writeFileSync(rules(), '-keep class a.b.** { *; }\n\n');
  await change();
  expect(readFileSync(rules(), 'utf8')).toBe(`-keep class a.b.** { *; }\n\n${RULE}\n`);
  await change();
  expect(readFileSync(rules(), 'utf8').split(RULE)).toHaveLength(2);
});

it('stops a build that has no such file', async () => {
  await expect(withRestoreKey({ name: 'Sample', slug: 'sample' }).mods.android.dangerous({ modRequest: { platformProjectRoot: android } })).rejects.toThrow();
});
