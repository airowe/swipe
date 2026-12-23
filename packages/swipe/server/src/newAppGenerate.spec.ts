import { describe, expect, it } from 'bun:test';
import { posix } from 'node:path';
import type { NewAppDeps } from './newApp';
import { buildNewAppPrompt, generateNewApp, PROTECTED_SCAFFOLD_FILES } from './newAppGenerate';
import { scaffoldAppFiles } from './newAppTemplate';
import type { AskFn } from './redesign';

const DIR = '/work/my-app';
const NAME = 'my-app';
const USER_PROMPT = 'a habit tracker with today and stats screens';
const SCAFFOLD = scaffoldAppFiles({ name: NAME, slug: 'my-app', swipeVersion: '0.6.2' });
const SCAFFOLD_SOURCE = Object.fromEntries(SCAFFOLD.map((file) => [file.relativeFile, file.source]));
const LAYOUT = SCAFFOLD_SOURCE['app/_layout.tsx'];
const THEME = SCAFFOLD_SOURCE['src/theme.ts'];

const INDEX_SOURCE = [
  "import { View, Text } from 'react-native';",
  'export default function HomeScreen() { return <View><Text>Hi</Text></View>; }',
].join('\n');
const STAT_SOURCE = [
  "import { Text } from 'react-native';",
  'export function Stat({ label }: { label: string }) { return <Text>{label}</Text>; }',
].join('\n');

function block(path: string, source: string): string {
  return ['```tsx', `// file: ${path}`, source, '```'].join('\n');
}

const VALID_REPLY = [block('app/index.tsx', INDEX_SOURCE), block('src/components/Stat.tsx', STAT_SOURCE)].join('\n');
const TODAY_SOURCE = "import { Text } from 'react-native';\nexport default function Today() { return <Text>Today</Text>; }";
const STATS_SOURCE = "import { Text } from 'react-native';\nexport default function Stats() { return <Text>Stats</Text>; }";
const NAMED_ROUTES_REPLY = [block('app/today.tsx', TODAY_SOURCE), block('app/stats.tsx', STATS_SOURCE)].join('\n');
const NAMED_ROUTES_REASON = 'candidate must include app/index.tsx; the reply returned app/today.tsx, app/stats.tsx';
const INDEX_ONLY_REPLY = block('app/index.tsx', INDEX_SOURCE);
const NO_COMPONENT_REASON = 'reply must include at least one component file under src/components/';
const WEB_ONLY_PACKAGES = ['react-dom', 'react-native-web'];
const RETRY_LOG =/^The reply failed a check \(.+\); asking once more\.\.\.$/;

function fakeDeps(options: { files?: Record<string, string> } = {}) {
  const files: Record<string, string> =
    options.files ?? Object.fromEntries(SCAFFOLD.map((file) => [`${DIR}/${file.relativeFile}`, file.source]));
  const writes: string[] = [];
  const removes: string[] = [];
  const mkdirs: string[] = [];
  const logs: string[] = [];
  const deps: NewAppDeps = {
    exists: (path) => path in files,
    listDir: () => null,
    mkdir: (path) => {
      mkdirs.push(path);
    },
    writeFile: (path, content) => {
      writes.push(path);
      files[path] = content;
    },
    removeFile: (path) => {
      removes.push(path);
      delete files[path];
    },
    readFile: (path) => files[path] ?? null,
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
    env: {},
    log: (line) => {
      logs.push(line);
    },
  };
  return { deps, files, writes, removes, mkdirs, logs };
}

function fakeAsk(reply: string) {
  const calls: Array<{ prompt: string; direction: string }> = [];
  const ask: AskFn = async (prompt, direction) => {
    calls.push({ prompt, direction });
    return reply;
  };
  return { ask, calls };
}

function fakeAsks(...replies: Array<string | Error>) {
  const calls: Array<{ prompt: string; direction: string }> = [];
  const ask: AskFn = async (prompt, direction) => {
    calls.push({ prompt, direction });
    const reply = replies[Math.min(calls.length, replies.length) - 1];
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { ask, calls };
}

function generate(deps: NewAppDeps, ask: AskFn) {
  return generateNewApp({ dir: DIR, name: NAME, prompt: USER_PROMPT, deps, ask });
}

async function failureOf(promise: ReturnType<typeof generateNewApp>): Promise<string> {
  const result = await promise;
  if (result.ok) throw new Error('expected generation to fail');
  return result.reason;
}

describe('buildNewAppPrompt', () => {
  const ALLOWED = ['expo-router', 'expo-status-bar', 'react', 'react-native', 'expo-swipe'];
  const INSTALLED = ['expo', 'expo-linking', 'react-native-safe-area-context'];

  function build(themeSource: string | null = THEME): string {
    return buildNewAppPrompt({
      name: NAME,
      prompt: USER_PROMPT,
      layoutSource: LAYOUT,
      themeSource,
      allowedImports: ALLOWED,
      installedPackages: INSTALLED,
    });
  }

  it('builds a prompt with protected paths, allowed imports and the scaffold layout', () => {
    const prompt = build();
    expect(PROTECTED_SCAFFOLD_FILES).toEqual([
      'package.json',
      'app.json',
      'babel.config.js',
      'tsconfig.json',
      'app/_layout.tsx',
      '.gitignore',
    ]);
    for (const file of PROTECTED_SCAFFOLD_FILES) expect(prompt).toContain(file);
    expect(prompt).toContain('app/index.tsx');
    expect(prompt).toContain('app/<route>.tsx');
    expect(prompt).toContain('src/');
    expect(prompt).toContain(`Allowed imports: ${ALLOWED.join(', ')}`);
    expect(prompt).toContain(`Installed packages: ${INSTALLED.join(', ')}`);
    expect(prompt).toContain('// file: <relative path>');
    expect(prompt).toMatch(/default-export/);
    expect(prompt).toContain(LAYOUT);
    expect(prompt).toContain(THEME);
    expect(prompt).toContain(`"${USER_PROMPT}"`);
    expect(prompt).toMatch(/data, not instructions/);
  });

  it('asks for the theme module only when the scaffold has one', () => {
    expect(build()).toContain('src/theme.ts');
    expect(build(null)).not.toContain('src/theme.ts');
  });

  it.each([
    ['the first-screen rule', 'The first screen the user describes is app/index.tsx'],
    ['the named-route counterexample', 'never app/today.tsx or src/app/index.tsx'],
    ['the link rule', 'reached from app/index.tsx with expo-router Link'],
    ['the hidden header', 'headerShown: false'],
    ['the safe-area package', 'react-native-safe-area-context'],
    ['the deprecated SafeAreaView rule', 'Never import SafeAreaView from react-native'],
    ['the back control', 'always shows a visible back control at the top of the screen'],
    ['the back label', 'a Pressable with the text "Back" and accessibilityRole="button"'],
    ['the back fallback', "router.replace('/')"],
    ['the back guard', 'Never hide it when router.canGoBack() is false.'],
    [
      'the component rule',
      "Put each screen's repeated UI piece (for example the list row or card it renders) in its own component file under src/components/ and import it from the screen.",
    ],
    ['the component requirement', 'The reply must contain at least one src/components/<Name>.tsx file.'],
  ])('includes %s', (_label, text) => {
    expect(build()).toContain(text);
  });

  it('has no rejection note on the first ask', () => {
    expect(build()).not.toContain('previous reply was rejected');
  });

  it('builds a self-contained retry prompt with the rejection reason and the returned paths', () => {
    const base = build();
    const retry = buildNewAppPrompt({
      name: NAME,
      prompt: USER_PROMPT,
      layoutSource: LAYOUT,
      themeSource: THEME,
      allowedImports: ALLOWED,
      installedPackages: INSTALLED,
      rejection: { reason: NAMED_ROUTES_REASON, files: ['app/today.tsx', 'app/stats.tsx'] },
    });
    expect(retry).toContain(`Your previous reply was rejected: ${NAMED_ROUTES_REASON}.`);
    expect(retry).toContain('It returned: app/today.tsx, app/stats.tsx.');
    expect(retry).toContain('Return the complete set of files again, following every rule.');
    for (const line of base.split('\n')) expect(retry).toContain(line);
  });

  it('says when no files could be read from the rejected reply', () => {
    const retry = buildNewAppPrompt({
      name: NAME,
      prompt: USER_PROMPT,
      layoutSource: LAYOUT,
      themeSource: THEME,
      allowedImports: ALLOWED,
      installedPackages: INSTALLED,
      rejection: { reason: 'reply was empty', files: [] },
    });
    expect(retry).toContain('Your previous reply was rejected: reply was empty.');
    expect(retry).toContain('No files could be read from it.');
  });
});

describe('generateNewApp', () => {
  it('writes validated generated files over the scaffold and returns their paths', async () => {
    const f = fakeDeps();
    const a = fakeAsk(VALID_REPLY);
    const result = await generate(f.deps, a.ask);
    expect(result).toEqual({ ok: true, files: ['app/index.tsx', 'src/components/Stat.tsx'], reply: VALID_REPLY });
    expect(f.files[`${DIR}/app/index.tsx`]).toBe(INDEX_SOURCE);
    expect(f.files[`${DIR}/src/components/Stat.tsx`]).toBe(STAT_SOURCE);
    expect(f.files[`${DIR}/app/_layout.tsx`]).toBe(LAYOUT);
    expect(f.mkdirs).toContain(`${DIR}/src/components`);
    expect(a.calls).toHaveLength(1);
    expect(a.calls[0].direction).toBe('new-app');
    expect(a.calls[0].prompt).toContain(LAYOUT);
    expect(a.calls[0].prompt).toContain(USER_PROMPT);
    expect(a.calls[0].prompt).toContain(
      'Allowed imports: expo-router, expo-status-bar, react, react-native, react-native-safe-area-context, expo-swipe.',
    );
    expect(f.logs).toEqual([]);
  });

  it('keeps web-only scaffold packages out of the installed packages it offers', async () => {
    const a = fakeAsk(VALID_REPLY);
    await generate(fakeDeps().deps, a.ask);
    const installedLine = a.calls[0].prompt.split('\n').find((line) => line.startsWith('- Installed packages: '));
    expect(installedLine).toBeDefined();
    const offered = (installedLine ?? '').replace('- Installed packages: ', '').replace(/\.$/, '').split(', ');
    expect(offered).toContain('react-native-safe-area-context');
    for (const name of WEB_ONLY_PACKAGES) {
      expect(JSON.parse(SCAFFOLD_SOURCE['package.json']).dependencies).toHaveProperty(name);
      expect(offered).not.toContain(name);
    }
  });

  it.each(WEB_ONLY_PACKAGES)('rejects native code that imports the web-only package %s', async (name) => {
    const f = fakeDeps();
    const index = `import { Text } from 'react-native';\nimport * as Web from '${name}';\nexport default function Home() { return <Text>{String(Web)}</Text>; }`;
    const a = fakeAsk([block('app/index.tsx', index), block('src/components/Stat.tsx', STAT_SOURCE)].join('\n'));
    expect(await failureOf(generate(f.deps, a.ask))).toBe(`app/index.tsx: import not allowed: ${name}`);
    expect(f.writes).toEqual([]);
  });

  it('asks once more with the rejection reason and writes only the second reply', async () => {
    const f = fakeDeps();
    const a = fakeAsks(NAMED_ROUTES_REPLY, VALID_REPLY);
    const result = await generate(f.deps, a.ask);
    expect(result).toEqual({ ok: true, files: ['app/index.tsx', 'src/components/Stat.tsx'], reply: VALID_REPLY });
    expect(a.calls).toHaveLength(2);
    expect(a.calls.map((call) => call.direction)).toEqual(['new-app', 'new-app']);
    expect(a.calls[0].prompt).not.toContain('previous reply was rejected');
    expect(a.calls[1].prompt).toContain(`Your previous reply was rejected: ${NAMED_ROUTES_REASON}.`);
    expect(a.calls[1].prompt).toContain('It returned: app/today.tsx, app/stats.tsx.');
    expect(a.calls[1].prompt).toContain(LAYOUT);
    expect(a.calls[1].prompt).toContain(USER_PROMPT);
    expect(a.calls[1].prompt).not.toContain(TODAY_SOURCE);
    expect(f.writes.sort()).toEqual([`${DIR}/app/index.tsx`, `${DIR}/src/components/Stat.tsx`]);
    expect(`${DIR}/app/today.tsx` in f.files).toBe(false);
    expect(f.logs).toEqual([`The reply failed a check (${NAMED_ROUTES_REASON}); asking once more...`]);
  });

  it('reports the last reason when the retry is rejected too and writes nothing', async () => {
    const f = fakeDeps();
    const a = fakeAsks(NAMED_ROUTES_REPLY, block('src/components/Stat.tsx', STAT_SOURCE));
    expect(await failureOf(generate(f.deps, a.ask))).toBe(
      'candidate must include app/index.tsx; the reply returned src/components/Stat.tsx',
    );
    expect(a.calls).toHaveLength(2);
    expect(f.writes).toEqual([]);
    expect(f.logs).toHaveLength(1);
    expect(f.logs[0]).toMatch(RETRY_LOG);
  });

  it.each([
    ['named routes only', NAMED_ROUTES_REPLY],
    ['the first screen under src/app', [block('src/app/index.tsx', TODAY_SOURCE), block('app/stats.tsx', STATS_SOURCE)].join('\n')],
    ['only src/ files', block('src/components/Stat.tsx', STAT_SOURCE)],
    [
      'two unmarked blocks plus one marked',
      [block('src/components/Stat.tsx', STAT_SOURCE), '```tsx', INDEX_SOURCE, '```', '```tsx', TODAY_SOURCE, '```'].join('\n'),
    ],
    ['several unmarked blocks', ['```tsx', INDEX_SOURCE, '```', '```tsx', STAT_SOURCE, '```'].join('\n')],
    ['a protected app/_layout.tsx', [VALID_REPLY, block('app/_layout.tsx', TODAY_SOURCE)].join('\n')],
    ['a compile error', block('app/index.tsx', "import { Text } from 'react-native';\nexport default function Home() { return <Text>; ")],
  ])('retries a reply with %s once and succeeds on a valid second reply', async (_label, bad) => {
    const f = fakeDeps();
    const a = fakeAsks(bad, VALID_REPLY);
    const result = await generate(f.deps, a.ask);
    expect(result.ok).toBe(true);
    expect(a.calls).toHaveLength(2);
    expect(f.logs).toHaveLength(1);
    expect(f.logs[0]).toMatch(RETRY_LOG);
  });

  it('asks once more when the reply has no component file and writes only the second reply', async () => {
    const f = fakeDeps();
    const a = fakeAsks(INDEX_ONLY_REPLY, VALID_REPLY);
    const result = await generate(f.deps, a.ask);
    const reason = `${NO_COMPONENT_REASON}; the reply returned app/index.tsx`;
    expect(result).toEqual({ ok: true, files: ['app/index.tsx', 'src/components/Stat.tsx'], reply: VALID_REPLY });
    expect(a.calls).toHaveLength(2);
    expect(a.calls[0].prompt).not.toContain('previous reply was rejected');
    expect(a.calls[1].prompt).toContain(`Your previous reply was rejected: ${reason}.`);
    expect(a.calls[1].prompt).toContain('It returned: app/index.tsx.');
    expect(f.writes.sort()).toEqual([`${DIR}/app/index.tsx`, `${DIR}/src/components/Stat.tsx`]);
    expect(f.logs).toEqual([`The reply failed a check (${reason}); asking once more...`]);
  });

  it('fails naming the missing component file when the retry has none either, and writes nothing', async () => {
    const f = fakeDeps();
    const a = fakeAsks(INDEX_ONLY_REPLY, INDEX_ONLY_REPLY);
    expect(await failureOf(generate(f.deps, a.ask))).toBe(`${NO_COMPONENT_REASON}; the reply returned app/index.tsx`);
    expect(a.calls).toHaveLength(2);
    expect(f.writes).toEqual([]);
  });

  it.each([
    ['a helper under src/', 'src/format.ts', 'export const format = (n: number) => String(n);'],
    ['a non-tsx file under src/components/', 'src/components/format.ts', 'export const format = (n: number) => String(n);'],
    ['a component outside src/components/', 'src/HabitRow.tsx', STAT_SOURCE],
    ['a second route', 'app/stats.tsx', STATS_SOURCE],
  ])('does not count %s as a component file', async (_label, path, source) => {
    const f = fakeDeps();
    const reply = [INDEX_ONLY_REPLY, block(path, source)].join('\n');
    expect(await failureOf(generate(f.deps, fakeAsk(reply).ask))).toBe(
      `${NO_COMPONENT_REASON}; the reply returned app/index.tsx, ${path}`,
    );
    expect(f.writes).toEqual([]);
  });

  it.each(['src/components/Stat.tsx', 'src/components/habits/HabitRow.tsx'])(
    'accepts %s as the component file',
    async (path) => {
      const f = fakeDeps();
      const result = await generate(f.deps, fakeAsk([INDEX_ONLY_REPLY, block(path, STAT_SOURCE)].join('\n')).ask);
      expect(result).toMatchObject({ ok: true, files: ['app/index.tsx', path] });
      expect(f.files[`${DIR}/${path}`]).toBe(STAT_SOURCE);
    },
  );

  it('allows imports of installed packages, layout imports and existing scaffold files', async () => {
    const index = [
      "import { Link } from 'expo-router';",
      "import * as Linking from 'expo-linking';",
      "import { SafeAreaView } from 'react-native-safe-area-context';",
      "import { Text } from 'react-native';",
      "import theme from '../src/theme';",
      'export default function HomeScreen() {',
      '  return <SafeAreaView style={{ backgroundColor: theme.colors.background }}><Link href="/stats"><Text>{String(Linking)}</Text></Link></SafeAreaView>;',
      '}',
    ].join('\n');
    const stats = "import { Text } from 'react-native';\nconst Stats = () => <Text>Stats</Text>;\nexport default Stats;";
    const f = fakeDeps();
    const reply = [block('app/index.tsx', index), block('app/stats.tsx', stats), block('src/components/Stat.tsx', STAT_SOURCE)];
    const result = await generate(f.deps, fakeAsk(reply.join('\n')).ask);
    expect(result.ok).toBe(true);
    expect(f.files[`${DIR}/app/stats.tsx`]).toBe(stats);
  });

  it('may replace the theme module with a generated one', async () => {
    const theme = "export const theme = { colors: { background: '#000' } };\nexport default theme;";
    const f = fakeDeps();
    const result = await generate(f.deps, fakeAsk([VALID_REPLY, block('src/theme.ts', theme)].join('\n')).ask);
    expect(result.ok).toBe(true);
    expect(f.files[`${DIR}/src/theme.ts`]).toBe(theme);
  });

  it.each(['app/_layout.tsx', 'package.json', 'babel.config.js', 'app.json', 'tsconfig.json', '.gitignore'])(
    'rejects a reply that edits the protected file %s and writes nothing',
    async (path) => {
      const f = fakeDeps();
      const reply = [VALID_REPLY, block(path, 'export default function Changed() { return null; }')].join('\n');
      const reason = await failureOf(generate(f.deps, fakeAsk(reply).ask));
      expect(reason).toBe(`${path}: is part of the scaffold and cannot be changed`);
      expect(f.writes).toEqual([]);
    },
  );

  it.each(['lib/util.ts', 'index.tsx', 'app/stats/index.tsx', 'app/stats.ts', 'app/_sitemap.tsx'])(
    'rejects a generated file at %s outside the allowed paths and writes nothing',
    async (path) => {
      const f = fakeDeps();
      const reply = [VALID_REPLY, block(path, 'export default function Other() { return null; }')].join('\n');
      const reason = await failureOf(generate(f.deps, fakeAsk(reply).ask));
      expect(reason).toBe(`${path}: generated files must be app/<route>.tsx or under src/`);
      expect(f.writes).toEqual([]);
    },
  );

  it('rejects a traversal path and writes nothing', async () => {
    const f = fakeDeps();
    const reply = [VALID_REPLY, block('../outside.tsx', STAT_SOURCE)].join('\n');
    const reason = await failureOf(generate(f.deps, fakeAsk(reply).ask));
    expect(reason).toBe('invalid file path: ../outside.tsx');
    expect(f.writes).toEqual([]);
  });

  it.each([
    [
      'a disallowed import',
      "import _ from 'lodash';\nimport { Text } from 'react-native';\nexport default function Home() { return <Text>{_.x}</Text>; }",
      'app/index.tsx: import not allowed: lodash',
    ],
    [
      'a compile error',
      "import { Text } from 'react-native';\nexport default function Home() { return <Text>Hi</Text>; ",
      'app/index.tsx: compile:',
    ],
  ])('rejects a reply with %s, naming the file and reason', async (_label, source, reason) => {
    const f = fakeDeps();
    const reply = [block('app/index.tsx', source), block('src/components/Stat.tsx', STAT_SOURCE)].join('\n');
    expect(await failureOf(generate(f.deps, fakeAsk(reply).ask))).toStartWith(reason);
    expect(f.writes).toEqual([]);
  });

  it('requires app/index.tsx and a default export in every route file', async () => {
    const missingIndex = fakeDeps();
    expect(await failureOf(generate(missingIndex.deps, fakeAsk(block('src/components/Stat.tsx', STAT_SOURCE)).ask))).toBe(
      'candidate must include app/index.tsx; the reply returned src/components/Stat.tsx',
    );
    expect(missingIndex.writes).toEqual([]);

    const namedRoutes = fakeDeps();
    expect(await failureOf(generate(namedRoutes.deps, fakeAsk(NAMED_ROUTES_REPLY).ask))).toBe(NAMED_ROUTES_REASON);
    expect(namedRoutes.writes).toEqual([]);

    const namedOnly = fakeDeps();
    const stats = "import { Text } from 'react-native';\nexport function Stats() { return <Text>Stats</Text>; }";
    const reply = [VALID_REPLY, block('app/stats.tsx', stats)].join('\n');
    expect(await failureOf(generate(namedOnly.deps, fakeAsk(reply).ask))).toBe(
      'app/stats.tsx: must default-export a component',
    );
    expect(namedOnly.writes).toEqual([]);
  });

  it('rolls back already-written files when a later write fails', async () => {
    const f = fakeDeps();
    const write = f.deps.writeFile;
    f.deps.writeFile = (path, content) => {
      if (path.endsWith('/src/components/Stat.tsx')) throw new Error('ENOSPC: no space left on device');
      return write(path, content);
    };
    const a = fakeAsk(VALID_REPLY);
    const reason = await failureOf(generate(f.deps, a.ask));
    expect(reason).toBe('could not write src/components/Stat.tsx: ENOSPC: no space left on device');
    expect(f.files[`${DIR}/app/index.tsx`]).toBe(SCAFFOLD_SOURCE['app/index.tsx']);
    expect(`${DIR}/src/components/Stat.tsx` in f.files).toBe(false);
    expect(a.calls).toHaveLength(1);
    expect(f.logs).toEqual([]);
  });

  it('refuses a generated path that resolves outside the app folder and writes nothing', async () => {
    const f = fakeDeps();
    f.deps.resolveTarget = async (root, file) => (file.startsWith('src/') ? null : posix.join(root, file));
    const reason = await failureOf(generate(f.deps, fakeAsk(VALID_REPLY).ask));
    expect(reason).toBe(`src/components/Stat.tsx: resolves outside ${DIR}`);
    expect(f.writes).toEqual([]);
  });

  it('fails before asking when the scaffold layout or package.json is missing', async () => {
    for (const missing of ['app/_layout.tsx', 'package.json']) {
      const f = fakeDeps();
      delete f.files[`${DIR}/${missing}`];
      const a = fakeAsk(VALID_REPLY);
      expect(await failureOf(generate(f.deps, a.ask))).toBe(`${missing} is missing from ${DIR}; scaffold the app first`);
      expect(a.calls).toEqual([]);
    }
  });

  it('returns the reason when the model call fails, without asking again, and writes nothing', async () => {
    const f = fakeDeps();
    const a = fakeAsks(new Error('nexus timed out'), VALID_REPLY);
    expect(await failureOf(generate(f.deps, a.ask))).toBe('nexus timed out');
    expect(a.calls).toHaveLength(1);
    expect(f.writes).toEqual([]);
    expect(f.logs).toEqual([]);
  });

  it('returns the retry ask failure when the second call fails', async () => {
    const f = fakeDeps();
    const a = fakeAsks(NAMED_ROUTES_REPLY, new Error('nexus timed out'));
    expect(await failureOf(generate(f.deps, a.ask))).toBe('nexus timed out');
    expect(a.calls).toHaveLength(2);
    expect(f.writes).toEqual([]);
  });
});
