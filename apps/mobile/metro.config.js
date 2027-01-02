const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');
const fs = require('fs');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
const mobileModules = path.join(projectRoot, 'node_modules');
const rootModules = path.join(monorepoRoot, 'node_modules');

const mobileReactNative = path.join(mobileModules, 'react-native');
// pnpm layout: @react-native/virtualized-lists lives as a sibling of react-native
// inside its .pnpm dir, not nested under react-native/node_modules. Resolve it
// dynamically (with the legacy nested path as a fallback) so a re-hoist can't break it.
let mobileVirtualizedLists = path.join(
  mobileReactNative,
  'node_modules',
  '@react-native',
  'virtualized-lists',
);
try {
  mobileVirtualizedLists = path.dirname(
    require.resolve('@react-native/virtualized-lists/package.json', {
      paths: [mobileReactNative],
    }),
  );
} catch {
  // keep the legacy nested fallback path above
}

// With crash reporting on, Sentry's wrapper adds the debug ids its source maps are matched by.
const config = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim()
  ? require('@sentry/react-native/metro').getSentryExpoConfig(projectRoot)
  : getDefaultConfig(projectRoot);

// In the monorepo, resolve the phone app's own React and React Native (the Expo SDK's) first, never another copy.
config.resolver.disableHierarchicalLookup = true;
config.resolver.nodeModulesPaths = [mobileModules, rootModules];

const pinToMobile = [
  'react',
  'react-dom',
  'react-native',
  '@react-native/virtualized-lists',
];

config.resolver.extraNodeModules = config.resolver.extraNodeModules ?? {};
for (const name of pinToMobile) {
  let resolved;
  if (name === '@react-native/virtualized-lists' && fs.existsSync(mobileVirtualizedLists)) {
    resolved = mobileVirtualizedLists;
  } else {
    resolved = path.join(mobileModules, name);
  }
  if (fs.existsSync(resolved)) {
    config.resolver.extraNodeModules[name] = resolved;
  }
}

// Never bundle root's @react-native/virtualized-lists@0.76 (breaks FlatList with RN 0.81).
// Only when mobile has its own copy: if npm hoists react-native 0.81 to the
// root, the root copy is the right (and only) one and must stay bundlable.
const rootVirtualizedLists = path.join(rootModules, '@react-native', 'virtualized-lists');
const mobileHasOwnVirtualizedLists =
  fs.existsSync(mobileVirtualizedLists) &&
  fs.realpathSync(mobileVirtualizedLists) !== fs.realpathSync(rootVirtualizedLists);
if (fs.existsSync(rootVirtualizedLists) && mobileHasOwnVirtualizedLists) {
  const escaped = rootVirtualizedLists.replace(/[\\]/g, '\\\\');
  config.resolver.blockList = [
    ...(config.resolver.blockList ?? []),
    new RegExp(`${escaped}[\\\\/].*`),
  ];
}

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // The phone's crash reporting has its own Sentry libraries, in an older version than the server's at the
  // monorepo root. Resolve each from the package that imports it, as Node does, not from the root first.
  if (moduleName.startsWith('@sentry/')) {
    const nearest = { ...context, disableHierarchicalLookup: false };
    return (defaultResolveRequest ?? context.resolveRequest)(nearest, moduleName, platform);
  }

  // bwip-js default-imports react-zlib-js/buffer.js expecting the Buffer
  // constructor, but that file exports the whole module object — see the shim.
  if (moduleName === 'react-zlib-js/buffer.js' || moduleName === 'react-zlib-js/buffer') {
    return {
      type: 'sourceFile',
      filePath: path.join(projectRoot, 'src', 'lib', 'rn-buffer-shim.js'),
    };
  }

  // zod (src/contracts) brings its messages in some sixty languages. The app shows none of them, so they stay out of it.
  if (/^\.\.\/locales\/index\.c?js$/.test(moduleName) && /[\\/]zod[\\/]v4[\\/](core|mini)[\\/]/.test(context.originModulePath)) {
    return { type: 'empty' };
  }

  // react-zlib-js's React Native bundle crashes Hermes at load — see the shim.
  if (moduleName === 'react-zlib-js') {
    return {
      type: 'sourceFile',
      filePath: path.join(projectRoot, 'src', 'lib', 'rn-zlib-shim.js'),
    };
  }

  // The root package.json override pins query-string to v9, whose entry file
  // only has a default export. expo-router and @react-navigation/core (written
  // for v7) do `import * as queryString` and call queryString.stringify, which
  // is then undefined and crashes the tab bar. v9's base.js has the named
  // exports they expect, so send them there.
  if (moduleName === 'query-string') {
    try {
      const entry = require.resolve('query-string', { paths: [context.originModulePath, projectRoot] });
      const base = path.join(path.dirname(entry), 'base.js');
      if (fs.existsSync(base)) {
        return { type: 'sourceFile', filePath: base };
      }
    } catch {
      // fall through to default resolution
    }
  }

  // The tsconfig `react` paths alias (kept for type resolution) would otherwise
  // leak into Metro and resolve `react` to the types-only @types/react folder,
  // breaking the bundle. Force react + its subpaths to the real runtime package.
  if (moduleName === 'react' || moduleName.startsWith('react/')) {
    try {
      return {
        type: 'sourceFile',
        filePath: require.resolve(moduleName, { paths: [projectRoot] }),
      };
    } catch {
      // fall through to default resolution
    }
  }

  if (
    moduleName === '@react-native/virtualized-lists' ||
    moduleName.startsWith('@react-native/virtualized-lists/')
  ) {
    try {
      return {
        type: 'sourceFile',
        filePath: require.resolve(moduleName, { paths: [mobileReactNative] }),
      };
    } catch {
      // fall through
    }
  }

  // Expo's URL polyfill (whatwg-url-without-unicode) needs its nested
  // webidl-conversions@5. jsdom 30 (web tests) hoists webidl-conversions@8 to
  // the root, which nodeModulesPaths would pick first; v8 calls
  // String.prototype.toWellFormed, which Hermes lacks. Resolve it from the
  // importing package instead.
  if (moduleName === 'webidl-conversions') {
    try {
      return {
        type: 'sourceFile',
        filePath: require.resolve(moduleName, { paths: [path.dirname(context.originModulePath)] }),
      };
    } catch {
      // fall through
    }
  }

  try {
    if (defaultResolveRequest) {
      return defaultResolveRequest(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  } catch (err) {
    // disableHierarchicalLookup also hides a package's own nested node_modules
    // (whatwg-url-without-unicode needs its nested webidl-conversions@5, while
    // the root copy is jsdom's v7). Retry from the importing file's directory.
    try {
      return {
        type: 'sourceFile',
        filePath: require.resolve(moduleName, { paths: [path.dirname(context.originModulePath)] }),
      };
    } catch {
      throw err;
    }
  }
};

module.exports = config;
