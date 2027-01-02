/** What a build needs so that other apps can share with this one, and for the shortcuts of its icon. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../../app.config';
import { OWN_PACKAGE } from './shared-files';
import { SHORTCUT_PAGES } from './system-path';

type Change = (given: { modRequest: object; modResults: unknown }) => Promise<{ modResults: unknown }>;
type Mods = Record<'mainActivity' | 'manifest' | 'strings' | 'dangerous', Change>;
const load = createRequire(__filename);
const pluginOf = (name: string): ((app: object) => { mods: { android: Mods } }) => load(`../../plugins/${name}.js`);
const APP = { name: 'Sample', slug: 'sample', scheme: 'retailims', android: { package: 'com.softdigit.retailims' } };

describe('the settings of the build', () => {
  const plugins: unknown[] = config.plugins ?? [];

  it('offer the app for pictures on Android, and for nothing that it cannot read', () => {
    expect(plugins).toContainEqual(['expo-sharing', { ios: { enabled: false }, android: { enabled: true, singleShareMimeTypes: ['image/*'], multipleShareMimeTypes: ['image/*'] } }]);
    expect(plugins).toContain('./plugins/with-share-once');
    // Files of its own are not opened as something shared.
    expect(config.android?.package).toBe(OWN_PACKAGE);
  });

  it('are ones that the library knows', async () => {
    const given = plugins.find((plugin): plugin is [string, object] => Array.isArray(plugin) && plugin[0] === 'expo-sharing');
    const library = load('expo-sharing/app.plugin.js') as { default: (app: object, options?: object) => { mods: { android: Mods } } };
    const filter = { action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] };
    const manifest = { manifest: { application: [{ $: { 'android:name': '.MainApplication' }, activity: [{ $: { 'android:name': '.MainActivity' }, 'intent-filter': [filter] }] }] } };
    const { modResults } = await library.default({ ...APP, _internal: { projectRoot: process.cwd() } }, given?.[1]).mods.android.manifest({ modRequest: {}, modResults: manifest });
    const filters = (modResults as typeof manifest).manifest.application[0].activity[0]['intent-filter'] as { action: { $: Record<string, string> }[]; data?: { $: Record<string, string> }[] }[];
    expect(filters.slice(1).map(({ action, data }) => [action[0].$['android:name'], data?.map(({ $ }) => $['android:mimeType'])])).toEqual([
      ['android.intent.action.SEND', ['image/*']],
      ['android.intent.action.SEND_MULTIPLE', ['image/*']],
    ]);
  });

  it('have the shortcuts, with the scheme and the package that the app has', () => {
    expect(plugins).toContain('./plugins/with-app-shortcuts');
    expect([config.scheme, config.android?.package]).toEqual([APP.scheme, APP.android.package]);
  });

  it('ask for the camera in one way', () => {
    const textOf = (name: string) => plugins.flatMap((plugin) => (Array.isArray(plugin) && plugin[0] === name ? [(plugin[1] as { cameraPermission?: string }).cameraPermission] : []));
    expect(textOf('expo-camera')).toEqual(textOf('expo-image-picker'));
    expect(textOf('expo-camera')[0]).toMatch(/camera/);
  });
});

describe('plugins/with-share-once', () => {
  const changed = async (contents: string) =>
    ((await pluginOf('with-share-once')({ ...APP }).mods.android.mainActivity({ modRequest: {}, modResults: { contents, language: 'kt' } })).modResults as { contents: string }).contents;
  const ACTIVITY = 'class MainActivity : ReactActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {\n    setTheme(R.style.AppTheme);\n    super.onCreate(null)\n  }\n}\n';

  it('looks at what the app was started with before anything else does, once', async () => {
    const once = await changed(ACTIVITY);
    const lines = once.split('\n');
    const start = lines.indexOf('  override fun onCreate(savedInstanceState: Bundle?) {');
    expect(lines[start + 5]).toMatch(/^ {4}if \(isRepeated && \(isShare \|\| isShortcut\)\) setIntent\(/);
    expect(lines[start + 6]).toBe('    setTheme(R.style.AppTheme);');
    expect(await changed(once)).toBe(once);
  });

  it('knows a start by a shortcut by the mark that the shortcut gives it', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'shortcuts-'));
    try {
      await pluginOf('with-app-shortcuts')({ ...APP }).mods.android.dangerous({ modRequest: { platformProjectRoot: folder }, modResults: {} });
      const given = /\.addCategory\("([^"]+)"\)/.exec(readFileSync(path.join(folder, 'app/src/main/java/com/softdigit/retailims/ShortcutActivity.kt'), 'utf8'))?.[1];
      expect(given).toBeTruthy();
      expect(await changed(ACTIVITY)).toContain(`val isShortcut = getIntent()?.hasCategory("${given}") == true`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('keeps what comes while the app is being started again, before it is passed on', async () => {
    const own = (await changed(ACTIVITY)).split('  override fun onCreate(')[0];
    expect(own).toContain('  override fun onNewIntent(intent: android.content.Intent) {\n');
    expect(own.indexOf('SharingSingleton.intent = intent')).toBeGreaterThan(0);
    expect(own.indexOf('super.onNewIntent(intent)')).toBeGreaterThan(own.indexOf('SharingSingleton.intent = intent'));
    // The name of the library's own part, which only a build would miss.
    const library = path.join(path.dirname(load.resolve('expo-sharing/package.json')), 'android/src/main/java/expo/modules/sharing/SharingSingleton.kt');
    expect(readFileSync(library, 'utf8')).toMatch(/^object SharingSingleton \{\s+var intent: Intent\?/m);
  });

  it('stops a build where it cannot', async () => {
    await expect(changed('class MainActivity : ReactActivity() {}')).rejects.toThrow('with-share-once');
    await expect(changed(ACTIVITY.replace('  override', '  override fun onNewIntent(intent: Intent) {}\n  override'))).rejects.toThrow('onNewIntent');
  });
});

describe('plugins/with-app-shortcuts', () => {
  const android = () => pluginOf('with-app-shortcuts')({ ...APP }).mods.android;

  it('names the list on the page that the icon opens, and an activity that no other app can start', async () => {
    const before = { manifest: { application: [{ $: { 'android:name': '.MainApplication' }, activity: [{ $: { 'android:name': '.MainActivity' } }] }] } };
    const once = (await android().manifest({ modRequest: {}, modResults: before })).modResults;
    const { modResults } = await android().manifest({ modRequest: {}, modResults: once });
    const [main, own, ...others] = (modResults as typeof before).manifest.application[0].activity;
    expect(main).toMatchObject({ 'meta-data': [{ $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/shortcuts' } }] });
    // A task of its own: else Android ends the pages that are open.
    expect(own.$).toMatchObject({ 'android:name': '.ShortcutActivity', 'android:exported': 'false', 'android:taskAffinity': '' });
    expect(others).toEqual([]);
  });

  it('writes the addresses that the app knows, each with a name and a picture', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'shortcuts-'));
    try {
      await android().dangerous({ modRequest: { platformProjectRoot: folder }, modResults: {} });
      const files = new Map(
        readdirSync(folder, { recursive: true, encoding: 'utf8' })
          .filter((file) => statSync(path.join(folder, file)).isFile())
          .map((file) => [file.replaceAll('\\', '/').replace('app/src/main/', ''), readFileSync(path.join(folder, file), 'utf8')] as const),
      );
      const xml = files.get('res/xml/shortcuts.xml') ?? '';
      const all = (pattern: RegExp) => [...xml.matchAll(pattern)].map(([, found]) => found);
      expect(all(/android:data="([^"]+)"/g)).toEqual(SHORTCUT_PAGES.map((page) => `retailims:/${page}`.replaceAll('&', '&amp;')));
      expect(new Set(all(/android:targetClass="([^"]+)"/g))).toEqual(new Set(['com.softdigit.retailims.ShortcutActivity']));
      expect(files.get('java/com/softdigit/retailims/ShortcutActivity.kt')).toMatch(/^package com\.softdigit\.retailims\n/);

      const pictures = all(/android:icon="@drawable\/([^"]+)"/g);
      expect(pictures.filter((name) => !files.has(`res/drawable/${name}.xml`))).toEqual([]);
      const strings = (await android().strings({ modRequest: {}, modResults: { resources: {} } })).modResults as { resources: { string: { $: { name: string }; _: string }[] } };
      expect(strings.resources.string.map(({ $ }) => $.name)).toEqual(all(/android:shortcutShortLabel="@string\/([^"]+)"/g));
      expect(strings.resources.string.map(({ _ }) => _)).toEqual(['New sale', 'Scan', 'Ask AI']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
