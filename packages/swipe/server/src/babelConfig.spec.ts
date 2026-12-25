import { describe, expect, it } from 'bun:test';
import {
  analyzeBabelConfig,
  checkBabelModules,
  createBabelConfig,
  planBabelConfigEdit,
  type BabelConfigInput,
  type ModuleResolver,
} from './babelConfig';

function resolver(map: Record<string, string>): ModuleResolver {
  return (name, fromDir) => map[`${fromDir}:${name}`] ?? map[name] ?? null;
}

const RESOLVABLE_EXPO: Record<string, string> = {
  'expo-swipe/babel': '/app/node_modules/expo-swipe/babel.js',
  'expo/package.json': '/app/node_modules/expo/package.json',
  '/app/node_modules/expo:babel-preset-expo': '/app/node_modules/expo/node_modules/babel-preset-expo/index.js',
};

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
    expect(result).toMatchObject({ status: 'unknown', reason: 'could not parse babel.config.js' });
  });

  it('ignores the plugin name inside a comment or an unrelated string', () => {
    const commentDecoy = `const other = require('./other');
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [other(/* expo-swipe/babel */)] };
};
`;
    const stringDecoy = `module.exports = { presets: ['babel-preset-expo'], plugins: ['not-expo-swipe/babel'] };\n`;
    const objectDecoy = `module.exports = { presets: ['babel-preset-expo'], plugins: [{ note: 'expo-swipe/babel' }] };\n`;
    const unrelated = `const note = 'expo-swipe/babel';\nmodule.exports = { plugins: [require('./other')] };\n`;
    for (const source of [commentDecoy, stringDecoy, objectDecoy, unrelated]) {
      expect(analyzeBabelConfig(source, 'babel.config.js')).toEqual({
        status: 'missing',
        hasPlugin: false,
      });
    }
  });

  it('still detects a plugin passed directly through require in the array', () => {
    const source = `module.exports = { presets: ['babel-preset-expo'], plugins: [require('expo-swipe/babel')] };\n`;
    expect(analyzeBabelConfig(source, 'babel.config.js')).toEqual({ status: 'present', hasPlugin: true });
  });
});

describe('a config that already loads the plugin in another shape', () => {
  const REQUIRE = `const swipePluginModule = require('expo-swipe/babel');\n`;
  const BINDING = 'const swipePlugin = swipePluginModule.default ?? swipePluginModule;\n';
  const ENTRY = '[swipePlugin, { root: __dirname }]';
  const DEV = `process.env.NODE_ENV !== 'production'`;
  const commonJs = (plugins: string, before = '') =>
    `${REQUIRE}${BINDING}${before}module.exports = { presets: [], plugins: ${plugins} };\n`;

  it.each([
    ['a condition in the array', 'babel.config.js', commonJs(`[${DEV} && ${ENTRY}]`)],
    ['a ternary in the array', 'babel.config.js', commonJs(`[${DEV} ? ${ENTRY} : 'other']`)],
    ['a spread condition', 'babel.config.js', commonJs(`[...(${DEV} ? [${ENTRY}] : [])]`)],
    ['a filtered array', 'babel.config.js', commonJs(`[${DEV} && ${ENTRY}].filter(Boolean)`)],
    ['a ternary of arrays', 'babel.config.js', commonJs(`${DEV} ? [${ENTRY}] : []`)],
    ['a plugins variable', 'babel.config.js', commonJs('plugins', `const plugins = [${ENTRY}];\n`)],
    [
      'an ES module',
      'babel.config.mjs',
      `import swipePluginModule from 'expo-swipe/babel';\n${BINDING}export default { plugins: [[swipePlugin, { root: import.meta.dirname }]] };\n`,
    ],
  ])('is recognised and not given the plugin twice: %s', (_label, file, source) => {
    expect(analyzeBabelConfig(source, file)).toEqual({ status: 'present', hasPlugin: true });
    expect(plan({ file, source })).toEqual({ ok: true, content: source });
  });

  it.each([
    ['the plugin is loaded but not used', commonJs(`['other']`)],
    ['the plugin is only an option of another plugin', commonJs(`[['other', { note: 'expo-swipe/babel' }]]`)],
    ['the condition itself names it', commonJs(`[swipePlugin ? 'a' : 'b']`)],
  ])('is still missing when %s', (_label, source) => {
    expect(analyzeBabelConfig(source, 'babel.config.js').status).toBe('missing');
  });
});

describe('checkBabelModules', () => {
  it('resolves presets and plugins the way Babel does from the app folder', () => {
    const source = `const swipePlugin = require('expo-swipe/babel');
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [swipePlugin] };
};
`;
    expect(
      checkBabelModules(
        source,
        'babel.config.js',
        resolver({
          ...RESOLVABLE_EXPO,
          'babel-preset-expo': '/app/node_modules/babel-preset-expo/index.js',
        }),
      ),
    ).toEqual({ status: 'resolved' });
  });

  it('reports a preset that cannot be resolved from the app folder', () => {
    const source = `const swipePlugin = require('expo-swipe/babel');
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [swipePlugin] };
};
`;
    expect(checkBabelModules(source, 'babel.config.js', resolver(RESOLVABLE_EXPO))).toEqual({
      status: 'unresolved',
      modules: ['babel-preset-expo'],
    });
  });

  it('reports the swipe plugin require when it cannot be resolved', () => {
    const source = `const swipePlugin = require('expo-swipe/babel');
module.exports = { plugins: [swipePlugin] };
`;
    expect(checkBabelModules(source, 'babel.config.js', resolver({}))).toEqual({
      status: 'unresolved',
      modules: ['expo-swipe/babel'],
    });
  });

  it('accepts a preset resolved through expo with require.resolve paths', () => {
    expect(checkBabelModules(createBabelConfig(true), 'babel.config.js', resolver(RESOLVABLE_EXPO))).toEqual({
      status: 'resolved',
    });
  });

  it('reports an unresolvable preset in a JSON config', () => {
    expect(
      checkBabelModules('{"presets":["babel-preset-expo"],"plugins":["expo-swipe/babel"]}', '.babelrc', resolver({ 'expo-swipe/babel': '/x' })),
    ).toEqual({ status: 'unresolved', modules: ['babel-preset-expo'] });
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

  it('rewrites an unresolvable babel-preset-expo to resolve through expo', () => {
    const source = `module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
  };
};
`;
    const result = plan({
      file: 'babel.config.js',
      source,
      isExpo: true,
      resolveModule: resolver(RESOLVABLE_EXPO),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("const expoPreset = require.resolve('babel-preset-expo'");
    expect(result.content).toContain("const path = require('path');");
    expect(result.content).toContain('presets: [expoPreset],');
    expect(analyzeBabelConfig(result.content, 'babel.config.js').hasPlugin).toBe(true);
    expect(
      checkBabelModules(result.content, 'babel.config.js', resolver(RESOLVABLE_EXPO)),
    ).toEqual({ status: 'resolved' });
  });

  it('reports a manual step instead of producing a config with an unresolvable preset', () => {
    const source = `module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
`;
    const result = plan({
      file: 'babel.config.js',
      source,
      isExpo: true,
      resolveModule: resolver({ 'expo-swipe/babel': '/app/node_modules/expo-swipe/babel.js' }),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.manual).toContain('babel-preset-expo');
  });
});

describe('planBabelConfigEdit placement', () => {
  const ENTRY = '[swipePlugin, { root: __dirname }]';
  const config = (plugins: string) =>
    `module.exports = function (api) {\n  api.cache(true);\n  return {\n    presets: ['babel-preset-expo'],\n    plugins: ${plugins},\n  };\n};\n`;
  const content = (source: string) => {
    const result = plan({ file: 'babel.config.js', source, isExpo: true });
    if (!result.ok) throw new Error(result.manual);
    return result.content;
  };

  it.each([
    ["['react-native-reanimated/plugin']", `[${ENTRY}, 'react-native-reanimated/plugin']`],
    ["['a', 'react-native-worklets/plugin']", `['a', ${ENTRY}, 'react-native-worklets/plugin']`],
    [
      "['a', ['react-native-reanimated/plugin', { globals: [] }]]",
      `['a', ${ENTRY}, ['react-native-reanimated/plugin', { globals: [] }]]`,
    ],
    [
      "[\n      'a',\n      // keep last\n      'react-native-reanimated/plugin',\n    ]",
      `[\n      'a',\n      ${ENTRY},\n      // keep last\n      'react-native-reanimated/plugin',\n    ]`,
    ],
  ])('keeps a plugin that has to be last at the end of %s', (before, after) => {
    expect(content(config(before))).toContain(`plugins: ${after},`);
  });

  it.each([
    ['plugins would replace the ones it spreads in', '{ ...base, presets: [] }'],
    ['the spread would replace plugins', '{ presets: [], ...base }'],
    ['the spread already replaces plugins', "{ plugins: ['a'], ...base }"],
  ])('leaves a config to the developer when %s', (_label, object) => {
    const source = `const base = require('./babel.base');\nmodule.exports = ${object};\n`;
    const result = plan({ file: 'babel.config.js', source });
    expect(result).toEqual({ ok: false, manual: expect.stringContaining('spreads another config') });
  });

  it('edits plugins that come after a spread', () => {
    expect(content(`module.exports = { ...base, plugins: ['a'] };\n`)).toContain(`{ ...base, plugins: ['a', ${ENTRY}] }`);
  });

  it('keeps a strict directive first and CRLF line endings', () => {
    const result = content(`'use strict';\n\n${config("['a']")}`.replace(/\n/g, '\r\n'));
    expect(result.startsWith("'use strict';\r\nconst swipePluginModule")).toBe(true);
    expect(result.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
