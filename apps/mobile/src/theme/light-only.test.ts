/** The app has one look, the light one, also on a phone in dark mode. Nothing may bring half of another one back. */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../app.config';

const MOBILE = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(MOBILE, file), 'utf8');
const files = ['app', 'src']
  .flatMap((folder) => readdirSync(path.join(MOBILE, folder), { recursive: true, encoding: 'utf8' }).map((file) => `${folder}/${file.replaceAll('\\', '/')}`))
  .filter((file) => /\.[jt]sx?$/.test(file) && !file.endsWith('.test.ts'));

/** What asks the phone for its look or brings a dark one, each with a line that it has to find. */
const OTHER_LOOK: [RegExp, string][] = [
  [/\b(?:isDark|DarkTheme)\b/, "...(isDark ? DarkTheme : DefaultTheme)"],
  [/\b(?:useColorScheme|getColorScheme)\b/, "Appearance.getColorScheme() === 'dark'"],
  [/\bsetColorScheme\((?!'light'\))/, "Appearance.setColorScheme('auto')"],
  [/\b(?:keyboardAppearance|themeVariant)=\W*dark\b/, '<TextInput keyboardAppearance="dark" />'],
  [/\bprefers-color-scheme\b/, '@media (prefers-color-scheme: dark) {}'],
];

describe('the code of the app', () => {
  it('is searched, or finding nothing would say nothing', () => {
    expect(files.length).toBeGreaterThan(200);
    for (const [pattern, line] of OTHER_LOOK) expect(line).toMatch(pattern);
  });

  it('has no second look', () => {
    expect(files.filter((file) => OTHER_LOOK.some(([pattern]) => pattern.test(read(file))))).toEqual([]);
  });

  it('asks the phone for the light one as it starts', () => {
    // Not indented: inside a component or an effect it would come too late.
    expect(files.filter((file) => /^Appearance\.setColorScheme\('light'\);/m.test(read(file)))).toEqual(['app/_layout.tsx']);
  });

  it('has dark signs in the status bar', () => {
    expect(read('app/_layout.tsx')).toContain('<StatusBar style="dark" />');
  });
});

describe('the settings of the build', () => {
  const plugins: unknown[] = config.plugins ?? [];

  it('name the light look, and no other for one kind of phone', () => {
    expect([config.userInterfaceStyle, config.android?.userInterfaceStyle, config.ios?.userInterfaceStyle]).toEqual(['light', undefined, undefined]);
    // Nothing imports it, and without it the line above does nothing on Android.
    expect(JSON.parse(read('package.json')).dependencies).toHaveProperty('expo-system-ui');
  });

  it('have one splash screen, a white one', () => {
    const splash = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen');
    expect(splash).toEqual(['expo-splash-screen', expect.objectContaining({ backgroundColor: '#ffffff' })]);
    expect(JSON.stringify(splash)).not.toContain('"dark"');
  });

  it('carry what has to be done before the first window', () => {
    expect(plugins).toContain('./plugins/with-light-only');
    expect(plugins).toContainEqual(['expo-status-bar', { style: 'dark' }]);
  });
});

type Change = (given: { modRequest: object; modResults: unknown }) => Promise<{ modResults: unknown }>;
const withLightOnly: (app: object) => { mods: { android: Record<'mainApplication' | 'styles', Change> } } = createRequire(__filename)('../../plugins/with-light-only.js');

describe('plugins/with-light-only', () => {
  const changed = async (file: 'mainApplication' | 'styles', modResults: unknown) =>
    (await withLightOnly({ name: 'Sample', slug: 'sample' }).mods.android[file]({ modRequest: {}, modResults })).modResults;

  it('sets the light look as the application starts, once', async () => {
    const light = 'androidx.appcompat.app.AppCompatDelegate.setDefaultNightMode(androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_NO)';
    const source = (lines: string[]) => ({ contents: ['class MainApplication : Application() {', '  override fun onCreate() {', ...lines.map((line) => `    ${line}`), '  }', '}'].join('\n') });
    const after = source(['super.onCreate()', light, 'loadReactNative(this)']);
    expect(await changed('mainApplication', source(['super.onCreate()', 'loadReactNative(this)']))).toEqual(after);
    expect(await changed('mainApplication', { ...after })).toEqual(after);
  });

  it('stops a build where it cannot', async () => {
    await expect(changed('mainApplication', { contents: 'class MainApplication : Application()' })).rejects.toThrow('with-light-only');
  });

  it('tells the phone not to turn the colours round', async () => {
    const theme = { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' };
    expect(await changed('styles', { resources: { style: [{ $: theme, item: [] }] } })).toEqual({
      resources: { style: [{ $: theme, item: [{ $: { name: 'android:forceDarkAllowed' }, _: 'false' }] }] },
    });
  });
});
