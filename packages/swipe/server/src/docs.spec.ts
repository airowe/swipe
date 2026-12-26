import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadOptions, type ConfigAPI, type TransformOptions } from '@babel/core';
import { HELP_TEXT, parseCliArgs, parseSubcommandArgs } from './cliArgs';

const REPO = resolve(import.meta.dir, '../../../..');
const PACKAGE_README = 'packages/swipe/README.md';
const GUIDE = 'docs/USING-IN-YOUR-APP.md';
const REFERENCE = 'docs/REFERENCE.md';
const DOCS = ['README.md', PACKAGE_README, GUIDE, REFERENCE, 'docs/HANDOFF.md', 'RELEASING.md', 'PHONE-TESTS.md', 'SECURITY.md'];
const SUBCOMMANDS = ['doctor', 'init', 'mobbin', 'new'];
const SOURCE_FOLDERS = ['packages/swipe/server/src', 'packages/swipe/client/src', 'packages/swipe/babel/src'];
const SCREEN_FOLDERS = ['packages/swipe/client/src', 'packages/swipe/shared', 'example/src'];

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

function folderSource(folder: string): string {
  return readdirSync(join(REPO, folder), { recursive: true })
    .map(String)
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('.spec.'))
    .map((file) => read(join(folder, file)))
    .join('\n');
}

const sourceText = () => SOURCE_FOLDERS.map(folderSource).join('\n');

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

const REPO_URL = 'https://github.com/airowe/swipe/blob/main/';

const withoutCode = (doc: string) => read(doc).replace(/^( *)```[\s\S]*?^\1```$/gm, '');

// The ids GitHub gives headings.
function headingIds(doc: string): string[] {
  const seen = new Map<string, number>();
  return [...withoutCode(doc).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => {
    const id = heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const count = seen.get(id) ?? 0;
    seen.set(id, count + 1);
    return count === 0 ? id : `${id}-${count}`;
  });
}

type RepoLink = { target: string; file: string; anchor: string };

function repoLinks(doc: string): RepoLink[] {
  return [...withoutCode(doc).matchAll(/\]\(([^)\s]+)\)/g)]
    .map(([, target]) => target)
    .filter((target) => target.startsWith(REPO_URL) || !/^(https?|mailto):/.test(target))
    .map((target) => {
      const [path, anchor = ''] = target.replace(REPO_URL, '').split('#');
      if (path === '') return { target, file: doc, anchor };
      return { target, file: target.startsWith(REPO_URL) ? path : join(dirname(doc), path), anchor };
    });
}

function brokenLinks(links: readonly RepoLink[]): string[] {
  return links
    .filter(({ file, anchor }) => !existsSync(join(REPO, file)) || (anchor !== '' && !headingIds(file).includes(anchor)))
    .map(({ target }) => target);
}

describe('links inside the repository', () => {
  it.each(DOCS)('point at files and headings that exist in %s', (doc) => {
    expect(brokenLinks(repoLinks(doc))).toEqual([]);
  });

  it('reports a missing file and a missing heading', () => {
    const links = [
      { target: 'a', file: 'docs/NONE.md', anchor: '' },
      { target: 'b', file: GUIDE, anchor: 'no-such-heading' },
      { target: 'c', file: GUIDE, anchor: 'before-you-ship' },
    ];
    expect(brokenLinks(links)).toEqual(['a', 'b']);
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

  it.each([
    ['--remote', /two cloudflared tunnels/],
    ['--device-label', /first device that pairs .*later ones get -2, -3/],
  ])('says in --help and the package README what %s does', (flag, meaning) => {
    for (const text of [HELP_TEXT, read(PACKAGE_README)]) {
      expect(text.split('\n').find((line) => line.startsWith(`  ${flag} `))).toMatch(meaning);
    }
  });

  it.each([PACKAGE_README, GUIDE])('shows the same subcommand usage as --help in %s', (doc) => {
    const usage = helpUsageLines();
    expect(usage).toHaveLength(SUBCOMMANDS.length);
    expect(read(doc).split('\n').filter((line) => usage.includes(line.replace(/^npx /, '')))).toHaveLength(usage.length);
  });

  it('lists no flag in the package README that --help does not have', () => {
    const readmeFlags = [...read(PACKAGE_README).matchAll(/^ {2}(--[a-z-]+) /gm)].map(([, flag]) => flag);
    expect(readmeFlags.sort()).toEqual(helpOptions().map(({ flag }) => flag).sort());
  });

  it('lists no flag in the guide that --help does not have', () => {
    const known = new Set(HELP_TEXT.match(/--[a-z-]+/g));
    const guideFlags = [...read(GUIDE).matchAll(/^\| `(--[a-z-]+)/gm)].map(([, flag]) => flag);
    expect(guideFlags.length).toBeGreaterThan(known.size / 2);
    expect(guideFlags.filter((flag) => !known.has(flag))).toEqual([]);
  });

  it.each([REFERENCE, GUIDE])('explains every flag of new in %s', (doc) => {
    const usage = helpUsageLines().find((line) => line.startsWith('expo-swipe new ')) ?? '';
    const flags = usage.match(/--[a-z-]+/g) ?? [];
    expect(flags).toContain('--model');
    const table = read(doc).split('\n').slice(read(doc).split('\n').findIndex((line) => line.startsWith('| `--prompt')));
    const rows = table.slice(0, table.findIndex((line) => !line.startsWith('|')));
    expect(rows.map((row) => /--[a-z-]+/.exec(row)?.[0]).sort()).toEqual([...flags].sort());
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
});

const TOOLS = ['Ask', 'Style', 'Scope', 'More'];
const NAME = String.raw`(?:\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)`;
const NAME_LIST = String.raw`(${NAME}(?:(?:, then |, | and | or | / )${NAME})*)`;
const CONTROL_LISTS = [
  new RegExp(String.raw`\b[Tt]ap(?:s|ping)? (?:the )?${NAME_LIST}`, 'g'),
  new RegExp(String.raw`\b[Ll]abel(?:led|s)? \(?${NAME_LIST}`, 'g'),
  new RegExp(String.raw`${NAME_LIST} (?:icon|button|mode|box)\b`, 'g'),
];
const TOOL_PATH = new RegExp(String.raw`\*\*((?:${TOOLS.join('|')}) → [^*\n]+)\*\*`, 'g');

// Names the docs tell people to tap, or give as a label: `tap **Keep**`, `label \`Send message\``, `**More → Hide menu**`.
function controlNames(text: string): string[] {
  const listed = CONTROL_LISTS.flatMap((pattern) => [...text.matchAll(pattern)])
    .flatMap(([, list]) => list.match(new RegExp(NAME, 'g')) ?? [])
    .map((name) => name.replace(/^(\*\*|`)|(\*\*|`)$/g, ''));
  const paths = [...text.matchAll(TOOL_PATH)].map(([, path]) => path);
  return [...new Set([...listed, ...paths].flatMap((name) => name.split(' → ')))];
}

// Every quoted string and piece of JSX text in the overlay and the example app.
function screenStrings(): Set<string> {
  const source = SCREEN_FOLDERS.map(folderSource).join('\n');
  const quoted = [...source.matchAll(/'([^'\n]+)'|"([^"\n]+)"|`([^`\n]+)`/g)].map((match) => match[1] ?? match[2] ?? match[3]);
  const jsxText = [...source.matchAll(/>\s*([^<>{}\n]+?)\s*</g)].map(([, text]) => text);
  return new Set([...quoted, ...jsxText].map(withoutValues));
}

// `Open ${routePath}`, **Open /<route>** and **Open /weekly** are one name.
const withoutValues = (name: string) => name.replace(/ ?(\$\{[^}]*\}|<[^>]+>|\/\S+)/g, '…');

function unknownControls(text: string): string[] {
  const known = screenStrings();
  return controlNames(text).filter((name) => !known.has(withoutValues(name)));
}

describe('control names in the docs', () => {
  it.each(DOCS)('are names the app shows or reads out in %s', (doc) => {
    expect(unknownControls(withoutCode(doc))).toEqual([]);
  });

  it('finds the names it checks', () => {
    expect(controlNames(read('PHONE-TESTS.md')).length).toBeGreaterThan(20);
  });

  it.each([
    ['tap **Swipe off**', 'Swipe off'],
    ['Tap **Keep**, then **Finish**', 'Finish'],
    ['the bubble (label `Swipe on`)', 'Swipe on'],
    ['open **More → Collapse**', 'Collapse'],
  ])('reports a name the app does not have in "%s"', (text, name) => {
    expect(unknownControls(text)).toEqual([name]);
  });
});
