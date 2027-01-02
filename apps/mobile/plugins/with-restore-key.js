/**
 * A release build leaves out the code that nobody calls by name. Android finds the part of Credential Manager that talks to Google
 * Play services by a name in the manifest only, so it would go, and with it the key that brings a sign-in back on a new phone: in
 * the store build alone, and without a word. This rule keeps it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const RULE = '-keep class androidx.credentials.playservices.** { *; }';

module.exports = function withRestoreKey(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const file = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const rules = await fs.promises.readFile(file, 'utf8');
      if (!rules.includes(RULE)) await fs.promises.writeFile(file, `${rules.trimEnd()}\n\n${RULE}\n`);
      return mod;
    },
  ]);
};
