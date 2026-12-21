import { describe, expect, it } from 'bun:test';
import {
  analyzeBabelConfig,
  createBabelConfig,
  planBabelConfigEdit,
  type BabelConfigInput,
} from './babelConfig';

const expoFunction = `const path = require('path');

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
  };
};
`;

const rnFunction = `module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['module:@react-native/babel-preset'],
  };
};
`;

function plan(input: Partial<BabelConfigInput> & Pick<BabelConfigInput, 'source' | 'file'>) {
  return planBabelConfigEdit({
    root: '/apps/shop',
    isExpo: true,
    ...input,
  });
}

describe('analyzeBabelConfig', () => {
  it('detects the plugin in a CommonJS function config', () => {
    const source = `const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [[swipePlugin, { root: __dirname }]] };
};
`;
    expect(analyzeBabelConfig(source, 'babel.config.js')).toEqual({
      status: 'present',
      hasPlugin: true,
    });
  });

  it('reports a config without the plugin as missing the plugin', () => {
    expect(analyzeBabelConfig(expoFunction, 'babel.config.js')).toEqual({
      status: 'missing',
      hasPlugin: false,
    });
  });

  it('detects a string plugin entry in a JSON babel config', () => {
    expect(
      analyzeBabelConfig('{"presets":["babel-preset-expo"],"plugins":["expo-swipe/babel"]}', '.babelrc'),
    ).toEqual({ status: 'present', hasPlugin: true });
    expect(analyzeBabelConfig('{"presets":["babel-preset-expo"]}', '.babelrc')).toEqual({
      status: 'missing',
      hasPlugin: false,
    });
  });

  it('says it cannot tell when the file cannot be parsed', () => {
    const result = analyzeBabelConfig('module.exports = (', 'babel.config.js');
    expect(result.status).toBe('unknown');
    expect(result.reason).toBeTruthy();
  });
});

describe('createBabelConfig', () => {
  it('creates the Expo config that resolves babel-preset-expo through expo', () => {
    const content = createBabelConfig(true);
    expect(content).toContain("require('expo-swipe/babel')");
    expect(content).toContain("require.resolve('babel-preset-expo'");
    expect(content).toContain('plugins: [[swipePlugin, { root: __dirname }]]');
    expect(analyzeBabelConfig(content, 'babel.config.js').hasPlugin).toBe(true);
  });

  it('creates the bare React Native config', () => {
    const content = createBabelConfig(false);
    expect(content).toContain("presets: ['module:@react-native/babel-preset']");
    expect(content).toContain('plugins: [[swipePlugin, { root: __dirname }]]');
  });
});

describe('planBabelConfigEdit', () => {
  it('adds the plugin to an Expo function config without disturbing other lines', () => {
    const result = plan({ file: 'babel.config.js', source: expoFunction, isExpo: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("const path = require('path');");
    expect(result.content).toContain("const swipePluginModule = require('expo-swipe/babel');");
    expect(result.content).toContain("const swipePlugin = swipePluginModule.default ?? swipePluginModule;");
    expect(result.content).toContain("presets: ['babel-preset-expo'],");
    expect(result.content).toContain('plugins: [[swipePlugin, { root: __dirname }]],');
    expect(analyzeBabelConfig(result.content, 'babel.config.js').hasPlugin).toBe(true);
  });

  it('appends to an existing plugins array and preserves its trailing comma style', () => {
    const source = `module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['module:@react-native/babel-preset'],
    plugins: ['other-plugin'],
  };
};
`;
    const result = plan({ file: 'babel.config.js', source, isExpo: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("plugins: ['other-plugin', [swipePlugin, { root: __dirname }]],");
    expect(result.content).toContain("presets: ['module:@react-native/babel-preset'],");
    expect(analyzeBabelConfig(result.content, 'babel.config.js').hasPlugin).toBe(true);
  });

  it('handles a direct CommonJS object export', () => {
    const source = `module.exports = {\n  presets: ['babel-preset-expo'],\n};\n`;
    const result = plan({ file: 'babel.config.js', source, isExpo: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain('plugins: [[swipePlugin, { root: __dirname }]],');
    expect(analyzeBabelConfig(result.content, 'babel.config.js').hasPlugin).toBe(true);
  });

  it('edits babel.config.cjs the same way', () => {
    const result = plan({ file: 'babel.config.cjs', source: rnFunction, isExpo: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(analyzeBabelConfig(result.content, 'babel.config.cjs').hasPlugin).toBe(true);
  });

  it('is idempotent: a second plan makes no change', () => {
    const first = plan({ file: 'babel.config.js', source: expoFunction, isExpo: true });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = plan({ file: 'babel.config.js', source: first.content, isExpo: true });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.content).toBe(first.content);
  });

  it('leaves JSON, ESM and TypeScript babel configs to the developer', () => {
    for (const file of ['.babelrc', 'babel.config.json', 'babel.config.mjs', 'babel.config.ts']) {
      const result = plan({ file, source: 'module.exports = {};', isExpo: true });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.manual).toContain('babel.config.js');
    }
  });

  it('leaves a computed config untouched and prints the manual step', () => {
    const source = `const make = require('./babel');\nmodule.exports = make();\n`;
    const result = plan({ file: 'babel.config.js', source, isExpo: true });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.manual).toContain("require('expo-swipe/babel')");
  });

  it('leaves a config whose plugins is not an array literal untouched', () => {
    const source = `module.exports = function () {\n  return { presets: ['babel-preset-expo'], plugins: getPlugins() };\n};\n`;
    const result = plan({ file: 'babel.config.js', source, isExpo: true });
    expect(result.ok).toBe(false);
  });
});
