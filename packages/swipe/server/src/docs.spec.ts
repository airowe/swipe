import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadOptions, type ConfigAPI, type TransformOptions } from '@babel/core';
import { HELP_TEXT, parseCliArgs, parseSubcommandArgs } from './cliArgs';

const REPO = resolve(import.meta.dir, '../../../..');
const PACKAGE_README = 'packages/swipe/README.md';
const GUIDE = 'docs/USING-IN-YOUR-APP.md';
const DOCS = ['README.md', PACKAGE_README, GUIDE, 'docs/HANDOFF.md', 'RELEASING.md', 'PHONE-TESTS.md', 'SECURITY.md'];
const SUBCOMMANDS = ['doctor', 'init', 'mobbin', 'new'];
const SOURCE_FOLDERS = ['server/src', 'client/src', 'babel/src'];

const read = (file: string) => readFileSync(join(REPO, file), 'utf8');

type HelpOption = { flag: string; env: string | null; defaultValue: string | null };

function helpOptions(): HelpOption[] {
  const body = HELP_TEXT.slice(HELP_TEXT.indexOf('\nOptions:\n') + '\nOptions:\n'.length);
  return body.split(/\n(?= {2}--)/).map((entry) => ({
    flag: /--[a-z-]+/.exec(entry)?.[0] ?? '',
    env: /env (SWIPE_[A-Z_]+)/.exec(entry)?.[1] ?? null,
    defaultValue: /\(default: (\d+)/.exec(entry)?.[1] ?? null,
  }));
}

function helpUsageLines(): string[] {
  return HELP_TEXT.split('\n')
    .map((line) => line.trim())
    .filter((line) => SUBCOMMANDS.some((command) => line.startsWith(`expo-swipe ${command} `)));
}

function sourceText(): string {
  return SOURCE_FOLDERS.flatMap((folder) =>
    readdirSync(join(REPO, 'packages/swipe', folder), { recursive: true })
      .map(String)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('.spec.'))
      .map((file) => read(join('packages/swipe', folder, file))),
  ).join('\n');
}

function documentedCommands(doc: string): string[][] {
  return [...read(doc).matchAll(/npx expo-swipe ((?:doctor|init|mobbin|new|--)[^`'#|)\n]*)/g)]
    .map(([, args]) => [...args.trim().matchAll(/"([^"]*)"|(\S+)/g)].map((part) => part[1] ?? part[2]))
    .filter((args) => args.join(' ') !== 'new' && !args.some((arg) => /[<[|]/.test(arg)));
}

type BabelConfig = (api: ConfigAPI) => TransformOptions;

function babelConfigSnippets(doc: string): string[] {
  return [...read(doc).matchAll(/^( *)```js\n([\s\S]*?)^ *```$/gm)]
    .map(([, , code]) => code)
    .filter((code) => code.includes('module.exports = function (api)'));
}

function snippetConfig(code: string): BabelConfig {
  const requireStub = Object.assign(
    (name: string) => (name === 'path' ? { dirname } : { default: () => ({}) }),
    { resolve: (name: string) => name },
  );
  const module: { exports: BabelConfig } = { exports: () => ({}) };
  new Function('module', 'require', '__dirname', code)(module, requireStub, REPO);
  return module.exports;
}

// Runs the snippet with Babel's real config API, without loading what it returns.
function configFor(code: string, envName: string): TransformOptions {
  let config: TransformOptions = {};
  const capture = (api: ConfigAPI) => {
    config = snippetConfig(code)(api);
    return {};
  };
  loadOptions({ babelrc: false, configFile: false, envName, presets: [capture] });
  return config;
}

describe('babel.config.js snippets', () => {
  const snippets = [PACKAGE_README, GUIDE].flatMap((doc) => babelConfigSnippets(doc).map((code) => ({ doc, code })));
  const guarded = snippets.filter(({ code }) => code.includes("api.env('production')"));

  it('finds the setup snippets and the production guards', () => {
    expect(snippets).toHaveLength(6);
    expect(guarded).toHaveLength(2);
  });

  it.each(snippets)('adds the Swipe plugin in development ($doc)', ({ code }) => {
    expect(configFor(code, 'development').plugins).toHaveLength(1);
  });

  it.each(guarded)('leaves the Swipe plugin out of a guarded production build ($doc)', ({ code }) => {
    expect(configFor(code, 'production').plugins).toBeUndefined();
  });
});

describe('command line docs', () => {
  it.each(helpOptions())('describes $flag in the package README and the guide', ({ flag, env, defaultValue }) => {
    const readmeLine = read(PACKAGE_README).split('\n').find((line) => line.startsWith(`  ${flag} `)) ?? '';
    const guideRow = read(GUIDE).split('\n').find((line) => line.startsWith(`| \`${flag}\``) || line.startsWith(`| \`${flag} `)) ?? '';
    for (const text of [readmeLine, guideRow]) {
      expect(text).toContain(flag);
      if (env) expect(text).toContain(env);
      if (defaultValue) expect(text).toContain(defaultValue);
    }
  });

  it.each([PACKAGE_README, GUIDE])('shows the same subcommand usage as --help in %s', (doc) => {
    const usage = helpUsageLines();
    expect(usage).toHaveLength(SUBCOMMANDS.length);
    expect(read(doc).split('\n').filter((line) => usage.includes(line.replace(/^npx /, '')))).toHaveLength(usage.length);
  });

  it('shows only commands the parser accepts', () => {
    const commands = DOCS.flatMap(documentedCommands);
    expect(commands.length).toBeGreaterThan(20);
    const errors = commands.flatMap((args) => {
      const parsed = args[0].startsWith('--') ? parseCliArgs(args, {}, REPO) : parseSubcommandArgs(args, {}, REPO);
      return parsed.ok ? [] : [`${args.join(' ')}: ${parsed.error}`];
    });
    expect(errors).toEqual([]);
  });

  it('names only environment variables the code reads', () => {
    const source = sourceText();
    const names = new Set(DOCS.flatMap((doc) => read(doc).match(/\bSWIPE_[A-Z_]+[A-Z]\b/g) ?? []));
    expect(names.size).toBeGreaterThan(10);
    expect([...names].filter((name) => !source.includes(name))).toEqual([]);
  });

  it.each(DOCS)('links only to files that exist in %s', (doc) => {
    const targets = [...read(doc).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
      .map(([, target]) => target)
      .filter((target) => !/^(https?|mailto):/.test(target));
    expect(targets.filter((target) => !existsSync(join(REPO, dirname(doc), target)))).toEqual([]);
  });
});
