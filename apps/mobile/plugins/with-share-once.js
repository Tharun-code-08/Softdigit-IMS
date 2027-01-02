/**
 * What another app shares with this one is handed over, and once.
 *
 * Android keeps what an app was opened with. When it has closed the app to free memory, or when the app is opened again from the list of recent apps, it
 * hands the same thing over once more: a bill that was read or put away would be back, and somebody else can be signed in by then. Such a start is a
 * plain one. Something that is shared anew always comes as a start of its own, or as a new intent. The same goes for a shortcut of the icon: who opens the app
 * the day after would be in the till again, or have the camera open.
 *
 * A new intent that comes while the app is being started again does not reach the library: until the updates are looked through, nothing is passed on to it.
 * So it is put where the library keeps it, and components/ArrivalGuard finds it there. In the same moment the address of a link, such as a shortcut, is made
 * the one that the app starts with.
 */
const { withMainActivity } = require('expo/config-plugins');
const { FROM_SHORTCUT } = require('./with-app-shortcuts');

const MARK = '// Shared once';
const START = /^([ \t]*)override fun onCreate\(savedInstanceState: Bundle\?\) \{[ \t]*$/m;
const NEW_INTENT = [
  '/** What comes while the app is being started again is kept for it (plugins/with-share-once.js). */',
  'override fun onNewIntent(intent: android.content.Intent) {',
  '  if (intent.action == android.content.Intent.ACTION_SEND || intent.action == android.content.Intent.ACTION_SEND_MULTIPLE) {',
  '    expo.modules.sharing.SharingSingleton.intent = intent',
  '  } else if (intent.action == android.content.Intent.ACTION_VIEW && getReactDelegate()?.reactHost?.currentReactContext == null) {',
  '    setIntent(intent)',
  '  }',
  '  super.onNewIntent(intent)',
  '}',
  '',
];
const LINES = [
  `${MARK}: a start that Android repeats is a plain one (plugins/with-share-once.js).`,
  'val isRepeated = savedInstanceState != null || ((getIntent()?.flags ?: 0) and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0',
  'val isShare = getIntent()?.action == android.content.Intent.ACTION_SEND || getIntent()?.action == android.content.Intent.ACTION_SEND_MULTIPLE',
  `val isShortcut = getIntent()?.hasCategory("${FROM_SHORTCUT}") == true`,
  'if (isRepeated && (isShare || isShortcut)) setIntent(android.content.Intent(android.content.Intent.ACTION_MAIN))',
];

/** MainActivity.kt with the lines before anything reads what it was started with. Where that cannot be done, the build stops. */
function sharedOnce(source) {
  if (source.includes(MARK)) return source;
  if (!START.test(source)) throw new Error('with-share-once: MainActivity has no onCreate(savedInstanceState: Bundle?) to add to.');
  if (/\bfun onNewIntent\(/.test(source)) throw new Error('with-share-once: MainActivity has an onNewIntent of its own already.');
  return source.replace(START, (line, indent) => [...NEW_INTENT.map((one) => (one ? `${indent}${one}` : '')), line, ...LINES.map((one) => `${indent}  ${one}`)].join('\n'));
}

module.exports = function withShareOnce(config) {
  return withMainActivity(config, (mod) => {
    mod.modResults.contents = sharedOnce(mod.modResults.contents);
    return mod;
  });
};
