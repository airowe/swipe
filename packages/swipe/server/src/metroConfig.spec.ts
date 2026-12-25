import { describe, expect, it } from 'bun:test';
import {
  analyzeMetroConfig,
  createMetroConfig,
  planMetroConfigEdit,
} from './metroConfig';

const simpleMetro = `const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

module.exports = config;
`;

describe('analyzeMetroConfig', () => {
  it('passes when the /swipe-token route is present', () => {
    const source = `const config = getDefaultConfig(__dirname);\nconfig.server.enhanceMiddleware = (req, res) => { if (req.url === '/swipe-token') res.end(''); };\nmodule.exports = config;\n`;
    expect(analyzeMetroConfig(source, 'metro.config.js')).toEqual({
      status: 'present',
      hasRoute: true,
    });
  });

  it('fails when the route is absent', () => {
    expect(analyzeMetroConfig(simpleMetro, 'metro.config.js')).toEqual({
      status: 'missing',
      hasRoute: false,
    });
  });

  it('says it cannot tell when the file cannot be parsed', () => {
    const result = analyzeMetroConfig('module.exports = (', 'metro.config.js');
    expect(result).toMatchObject({ status: 'unknown', reason: 'could not parse metro.config.js' });
  });

  it('ignores a decoy /swipe-token string that is not a route comparison', () => {
    const decoys = [
      `const note = '/swipe-token';\nconst config = {};\nmodule.exports = config;\n`,
      `const config = {};\nconst note = '/swipe-token';\nmodule.exports = config;\n`,
      `const note = '/swipe-token';\nexport default note;\n`,
      `// req.url === '/swipe-token'\nconst config = {};\nmodule.exports = config;\n`,
    ];
    expect(analyzeMetroConfig(decoys[0], 'metro.config.js')).toEqual({ status: 'missing', hasRoute: false });
    expect(analyzeMetroConfig(decoys[1], 'metro.config.cjs')).toEqual({ status: 'missing', hasRoute: false });
    expect(analyzeMetroConfig(decoys[2], 'metro.config.mjs')).toEqual({ status: 'missing', hasRoute: false });
    expect(analyzeMetroConfig(decoys[3], 'metro.config.js')).toEqual({ status: 'missing', hasRoute: false });
  });
});

describe('createMetroConfig', () => {
  it('creates an Expo metro config with the token route', () => {
    const content = createMetroConfig();
    expect(content).toContain("require('expo/metro-config')");
    expect(content).toContain("url === '/swipe-token'");
    expect(content).toContain("path.resolve(__dirname, '.swipe-token')");
    expect(analyzeMetroConfig(content, 'metro.config.js').hasRoute).toBe(true);
  });
});

describe('planMetroConfigEdit', () => {
  it('adds the token route to an existing config and keeps the rest', () => {
    const result = planMetroConfigEdit({ file: 'metro.config.js', source: simpleMetro });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("const { getDefaultConfig } = require('expo/metro-config');");
    expect(result.content).toContain('module.exports = config;');
    expect(result.content).toContain("url === '/swipe-token'".replace('swipe', 'swipe'));
    expect(result.content).toContain("require('fs')");
    expect(result.content).toContain("require('path')");
    expect(analyzeMetroConfig(result.content, 'metro.config.js').hasRoute).toBe(true);
  });

  it('is idempotent', () => {
    const first = planMetroConfigEdit({ file: 'metro.config.js', source: simpleMetro });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = planMetroConfigEdit({ file: 'metro.config.js', source: first.content });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.content).toBe(first.content);
  });

  it('does not duplicate fs or path requires when they already exist', () => {
    const source = `const fs = require('fs');\nconst path = require('path');\nconst { getDefaultConfig } = require('expo/metro-config');\n\nconst config = getDefaultConfig(__dirname);\n\nmodule.exports = config;\n`;
    const result = planMetroConfigEdit({ file: 'metro.config.js', source });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content.match(/require\('fs'\)/g)?.length).toBe(1);
    expect(result.content.match(/require\('path'\)/g)?.length).toBe(1);
  });

  it('leaves an ESM or unknown metro config to the developer', () => {
    for (const source of [
      `import { getDefaultConfig } from 'expo/metro-config';\nconst config = getDefaultConfig(import.meta.url);\nexport default config;\n`,
      `module.exports = makeConfig();\n`,
    ]) {
      const result = planMetroConfigEdit({ file: 'metro.config.js', source });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.manual).toContain('/swipe-token');
    }
  });

  it('leaves non-JavaScript metro configs to the developer', () => {
    const result = planMetroConfigEdit({ file: 'metro.config.ts', source: simpleMetro });
    expect(result.ok).toBe(false);
  });
});

describe('planMetroConfigEdit bare React Native mergeConfig shape', () => {
  it('adds the route to a config passed to mergeConfig', () => {
    const source = `const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');\n\nconst config = {};\n\nmodule.exports = mergeConfig(getDefaultConfig(__dirname), config);\n`;
    const result = planMetroConfigEdit({ file: 'metro.config.js', source });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("url === '/swipe-token'".replace('swipe-token', 'swipe-token'));
    expect(result.content).toContain("url === '/swipe-token'");
    expect(result.content).toContain('module.exports = mergeConfig(getDefaultConfig(__dirname), config);');
    expect(analyzeMetroConfig(result.content, 'metro.config.js').hasRoute).toBe(true);
  });
});

describe('planMetroConfigEdit leaves a config that still loads', () => {
  const run = (content: string) => {
    const module = { exports: {} as Record<string, unknown> };
    const requireModule = (name: string) => {
      if (name === 'expo/metro-config') return { getDefaultConfig: () => ({ server: {}, resolver: {} }) };
      if (name.endsWith('fs')) return { readFileSync: () => 'token' };
      return { resolve: (...parts: string[]) => parts.join('/'), join: (...parts: string[]) => parts.join('/') };
    };
    new Function('module', 'require', '__dirname', content)(module, requireModule, '/app');
    return module.exports as { server?: { enhanceMiddleware?: unknown } };
  };
  const DEFAULT = "const { getDefaultConfig } = require('expo/metro-config');\n";
  const CONFIG = 'const config = getDefaultConfig(__dirname);\nmodule.exports = config;\n';

  it.each([
    ['destructured path and fs', `const { resolve } = require('path');\nconst { existsSync } = require('fs');\n${DEFAULT}${CONFIG}`],
    ['node: specifiers', `const path = require('node:path');\nconst fs = require('node:fs');\n${DEFAULT}${CONFIG}`],
    ['a path required inside a function', `${DEFAULT}function root() { const path = require('path'); return path.resolve('.'); }\n${CONFIG}`],
    ['a strict directive', `'use strict';\n${DEFAULT}${CONFIG}`],
    ['an export that spreads config', `${DEFAULT}const config = getDefaultConfig(__dirname);\nmodule.exports = { ...config, resolver: {} };\n`],
    [
      'an export that adds to config.server',
      `${DEFAULT}const config = getDefaultConfig(__dirname);\nmodule.exports = { ...config, server: { ...config.server, port: 8099 } };\n`,
    ],
  ])('with %s', (_label, source) => {
    const result = planMetroConfigEdit({ file: 'metro.config.js', source });
    if (!result.ok) throw new Error(result.manual);
    expect(run(result.content).server?.enhanceMiddleware).toBeFunction();
    expect(result.content.startsWith("'use strict'")).toBe(source.startsWith("'use strict'"));
  });

  it.each([
    [
      'config is local to a function',
      `${DEFAULT}module.exports = (() => {\n  const config = getDefaultConfig(__dirname);\n  return config;\n})();\n`,
    ],
    ['the export does not use config', `${DEFAULT}const config = {};\nmodule.exports = getDefaultConfig(__dirname);\n`],
    ['the export replaces config.server', `${DEFAULT}const config = {};\nmodule.exports = { ...config, server: { port: 8099 } };\n`],
    [
      'a wrapped export replaces config.server',
      `${DEFAULT}const config = {};\nmodule.exports = wrap({ ...config, server: { port: 8099 } });\n`,
    ],
    [
      'the export replaces enhanceMiddleware',
      `${DEFAULT}const config = {};\nmodule.exports = { ...config, server: { ...config.server, enhanceMiddleware: (m) => m } };\n`,
    ],
    ['the export copies only part of config', `${DEFAULT}const config = {};\nmodule.exports = { resolver: config.resolver };\n`],
    ['a name the route needs is taken', `${DEFAULT}const enhance = (value) => value;\n${CONFIG}`],
    ['path is something else', `${DEFAULT}const path = '/app';\n${CONFIG}`],
  ])('leaves the file to the developer when %s', (_label, source) => {
    const result = planMetroConfigEdit({ file: 'metro.config.js', source });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.manual).toContain('/swipe-token');
  });

  it('writes CRLF into a CRLF file', () => {
    const source = `${DEFAULT}${CONFIG}`.replace(/\n/g, '\r\n');
    const result = planMetroConfigEdit({ file: 'metro.config.js', source });
    if (!result.ok) throw new Error(result.manual);
    expect(result.content.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
