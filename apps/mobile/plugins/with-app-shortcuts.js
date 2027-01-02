/**
 * The shortcuts that a long press on the app's icon shows: New sale, Scan and Ask AI. They are the same for everybody, and the page that opens says what
 * somebody may not do.
 *
 * Android ends all open pages of an app before it opens one of these, and what is typed in them would be lost. So each opens a small activity without a
 * window, in a task of its own, which hands the address to the app as any other link and is gone. No other app can start it.
 *
 * The addresses stand in src/lib/system-path.ts too, for when the app is open already: src/lib/share-build.test.ts keeps the two in step.
 */
const fs = require('node:fs');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod, withStringsXml } = require('expo/config-plugins');

const ACTIVITY = 'ShortcutActivity';
const LIST = 'android.app.shortcuts';
/** Marks a start by a shortcut, for plugins/with-share-once. */
const FROM_SHORTCUT = 'retailims.SHORTCUT';

/** In the order in which they are shown. Some phones show only the first two. */
const SHORTCUTS = [
  { id: 'new_sale', page: 'pos', label: 'New sale', picture: 'M15,19h18l1.5,15h-21zM19,19v-2a5,5 0,0 1,10 0v2h-2v-2a3,3 0,0 0,-6 0v2z' },
  {
    id: 'scan',
    page: 'search?app=inventory&scan=1',
    label: 'Scan',
    picture: 'M14,16h2v16h-2zM18,16h1v16h-1zM21,16h3v16h-3zM26,16h1v16h-1zM29,16h2v16h-2zM33,16h1v16h-1z',
  },
  { id: 'ask_ai', page: 'assistant', label: 'Ask AI', picture: 'M24,12l3.2,8.8l8.8,3.2l-8.8,3.2l-3.2,8.8l-3.2,-8.8l-8.8,-3.2l8.8,-3.2z' },
];

const inXml = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const nameOf = ({ id }) => `shortcut_${id}`;

const shortcutsXml = (scheme, packageName) => `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
${SHORTCUTS.map(
  (shortcut) => `  <shortcut
    android:shortcutId="${shortcut.id}"
    android:enabled="true"
    android:icon="@drawable/${nameOf(shortcut)}"
    android:shortcutShortLabel="@string/${nameOf(shortcut)}">
    <intent
      android:action="android.intent.action.VIEW"
      android:data="${inXml(`${scheme}://${shortcut.page}`)}"
      android:targetPackage="${packageName}"
      android:targetClass="${packageName}.${ACTIVITY}" />
  </shortcut>`,
).join('\n')}
</shortcuts>
`;

/** A white sign on a round of the app's own colour. */
const pictureXml = ({ picture }) => `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48">
  <path android:fillColor="#2D2BB8" android:pathData="M24,2a22,22 0,1 1,0 44a22,22 0,1 1,0 -44z" />
  <path android:fillColor="#FFFFFF" android:pathData="${picture}" />
</vector>
`;

const activityKt = (packageName) => `package ${packageName}

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** Hands the address of a shortcut to the app, which stays as it is (plugins/with-app-shortcuts.js). */
class ${ACTIVITY} : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    getIntent()?.data?.let { address ->
      startActivity(
        Intent(Intent.ACTION_VIEW, address, this, MainActivity::class.java).addCategory("${FROM_SHORTCUT}").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }
    finish()
  }
}
`;

function withManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const main = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    main['meta-data'] = [...(main['meta-data'] ?? []).filter(({ $ }) => $['android:name'] !== LIST), { $: { 'android:name': LIST, 'android:resource': '@xml/shortcuts' } }];
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.activity = [
      ...(app.activity ?? []).filter(({ $ }) => $['android:name'] !== `.${ACTIVITY}`),
      {
        $: {
          'android:name': `.${ACTIVITY}`,
          'android:exported': 'false',
          'android:taskAffinity': '',
          'android:excludeFromRecents': 'true',
          'android:theme': '@android:style/Theme.NoDisplay',
        },
      },
    ];
    return mod;
  });
}

function withLabels(config) {
  return withStringsXml(config, (mod) => {
    const labels = SHORTCUTS.map((shortcut) => AndroidConfig.Resources.buildResourceItem({ name: nameOf(shortcut), value: shortcut.label }));
    mod.modResults = AndroidConfig.Strings.setStringItem(labels, mod.modResults);
    return mod;
  });
}

function withFiles(config, { scheme, packageName }) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const main = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main');
      const write = async (file, text) => {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, text);
      };
      await write(path.join(main, 'res', 'xml', 'shortcuts.xml'), shortcutsXml(scheme, packageName));
      for (const shortcut of SHORTCUTS) await write(path.join(main, 'res', 'drawable', `${nameOf(shortcut)}.xml`), pictureXml(shortcut));
      await write(path.join(main, 'java', ...packageName.split('.'), `${ACTIVITY}.kt`), activityKt(packageName));
      return mod;
    },
  ]);
}

module.exports = function withAppShortcuts(config) {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme;
  const packageName = config.android?.package;
  if (!scheme || !packageName) throw new Error('with-app-shortcuts: the app needs a scheme and an Android package.');
  return withFiles(withLabels(withManifest(config)), { scheme, packageName });
};
module.exports.FROM_SHORTCUT = FROM_SHORTCUT;
