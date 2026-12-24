import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
