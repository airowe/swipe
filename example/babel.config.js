const path = require('path');
const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [path.dirname(require.resolve('expo/package.json'))],
});

/** @param {import('@babel/core').ConfigAPI} api */
module.exports = function (api) {
  api.cache.forever();
  return {
    presets: [expoPreset],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
