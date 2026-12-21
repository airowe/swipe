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

function fakeDeps(options: { files?: Record<string, string> } = {}) {
  const files: Record<string, string> =
    options.files ?? Object.fromEntries(SCAFFOLD.map((file) => [`${DIR}/${file.relativeFile}`, file.source]));
  const writes: string[] = [];
  const removes: string[] = [];
  const mkdirs: string[] = [];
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
  };
  return { deps, files, writes, removes, mkdirs };
}

function fakeAsk(reply: string) {
  const calls: Array<{ prompt: string; direction: string }> = [];
  const ask: AskFn = async (prompt, direction) => {
    calls.push({ prompt, direction });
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
  });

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
    const result = await generate(f.deps, fakeAsk([block('app/index.tsx', index), block('app/stats.tsx', stats)].join('\n')).ask);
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
      'candidate must include app/index.tsx',
    );
    expect(missingIndex.writes).toEqual([]);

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
    const reason = await failureOf(generate(f.deps, fakeAsk(VALID_REPLY).ask));
    expect(reason).toBe('could not write src/components/Stat.tsx: ENOSPC: no space left on device');
    expect(f.files[`${DIR}/app/index.tsx`]).toBe(SCAFFOLD_SOURCE['app/index.tsx']);
    expect(`${DIR}/src/components/Stat.tsx` in f.files).toBe(false);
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

  it('returns the reason when the model call fails and writes nothing', async () => {
    const f = fakeDeps();
    const ask: AskFn = async () => {
      throw new Error('nexus timed out');
    };
    expect(await failureOf(generate(f.deps, ask))).toBe('nexus timed out');
    expect(f.writes).toEqual([]);
  });
});
