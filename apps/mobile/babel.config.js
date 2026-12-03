// babel-preset-expo moved its expo-router plugin into build/plugins/ in SDK 56; the old path is kept for older presets.
function loadExpoRouterBabelPlugin() {
  for (const path of ['babel-preset-expo/build/plugins/expo-router-plugin', 'babel-preset-expo/build/expo-router-plugin']) {
    try {
      return require(path).expoRouterBabelPlugin;
    } catch {
      // try the next location
    }
  }
  throw new Error('babel-preset-expo: expo-router plugin not found');
}
const expoRouterBabelPlugin = loadExpoRouterBabelPlugin();

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [
      expoRouterBabelPlugin,
      [
        'module-resolver',
        {
          root: ['./'],
          alias: { '@': './src' },
        },
      ],
      'react-native-reanimated/plugin',
    ],
  };
};
