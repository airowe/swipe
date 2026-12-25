import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test';
import { createSwipeServer } from './server';
import type { AskFn } from './redesign';

// Real git commands can take longer than Bun's 5 s default on a loaded machine.
setDefaultTimeout(60_000);

const THEME = `export type Theme = {
  colors: {
    background: string;
    surface: string;
    text: string;
  };
};

export const theme: Theme = {
  colors: {
    background: '#FAFAF9',
    surface: '#FFFFFF',
    text: '#111827',
  },
};
`;

const LAYOUT = `import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useTheme } from './themeRuntime';
import { ShopScreen } from './screens/ShopScreen';
import { AboutScreen } from './screens/AboutScreen';

const Tab = createBottomTabNavigator();

export function RootLayout() {
  const { colors } = useTheme();
  return (
    <NavigationContainer>
      <Tab.Navigator screenOptions={{ tabBarActiveTintColor: colors.accent }}>
        <Tab.Screen name="Shop" component={ShopScreen} />
        <Tab.Screen name="About" component={AboutScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
`;

const PACKAGE_JSON = JSON.stringify({
  name: 'example',
  dependencies: {
    react: '19.3.0',
    'react-native': '0.88.2',
    '@react-navigation/native': '^7.5.4',
    '@react-navigation/bottom-tabs': '^7.23.0',
    '@react-navigation/drawer': '^7.14.7',
    '@react-navigation/native-stack': '^7.21.3',
  },
});

const ALLOWED_IMPORTS = [
  'react',
  'react-native',
  '@react-navigation/native',
  '@react-navigation/bottom-tabs',
  '@react-navigation/drawer',
  '@react-navigation/native-stack',
  './themeRuntime',
  './screens/ShopScreen',
  './screens/AboutScreen',
];

const PALETTES: Record<string, { background: string; surface: string; text: string }> = {
  'Light and warm': { background: '#FFF7ED', surface: '#FFFFFF', text: '#1C1917' },
  'Dark and high-contrast': { background: '#0B1220', surface: '#111827', text: '#F9FAFB' },
  'Soft pastel': { background: '#FDF2F8', surface: '#FFFFFF', text: '#4A044E' },
  'Bold and vivid': { background: '#FDE047', surface: '#FFFFFF', text: '#111827' },
};

function themeReply(direction: string): string {
  const palette = PALETTES[direction] ?? PALETTES['Light and warm'];
  return `export type Theme = {
  colors: {
    background: string;
    surface: string;
    text: string;
  };
};

export const theme: Theme = {
  colors: {
    background: '${palette.background}',
    surface: '${palette.surface}',
    text: '${palette.text}',
  },
};
`;
}

function layoutReply(direction: string): string {
  const navImport =
    direction === 'Drawer menu'
      ? `import { createDrawerNavigator } from '@react-navigation/drawer';\nconst Nav = createDrawerNavigator();`
      : direction === 'Stack with header menu'
        ? `import { createNativeStackNavigator } from '@react-navigation/native-stack';\nimport { useState } from 'react';\nconst Nav = createNativeStackNavigator();`
        : `import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';\nconst Nav = createBottomTabNavigator();`;
  return `import { NavigationContainer } from '@react-navigation/native';
${navImport}
import { ShopScreen } from './screens/ShopScreen';
import { AboutScreen } from './screens/AboutScreen';

export function RootLayout() {
  return (
    <NavigationContainer>
      <Nav.Navigator>
        <Nav.Screen name="Shop" component={ShopScreen} />
        <Nav.Screen name="About" component={AboutScreen} />
      </Nav.Navigator>
    </NavigationContainer>
  );
}
`;
}

const MULTI_FILE_REPLY = [
  'Here are the two files.',
  '```tsx',
  '// file: src/RootLayout.tsx',
  `import { NavigationContainer } from '@react-navigation/native';
import { Menu } from './Menu';
import { ShopScreen } from './screens/ShopScreen';

export function RootLayout() {
  return (
    <NavigationContainer>
      <Menu />
    </NavigationContainer>
  );
}`,
  '```',
  '```tsx',
  '// file: src/Menu.tsx',
  `import { Text, View } from 'react-native';
import { ShopScreen } from './screens/ShopScreen';

export function Menu() {
  return (
    <View>
      <Text>Menu</Text>
    </View>
  );
}`,
  '```',
].join('\n');

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    encoding: 'utf8',
  });
}

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'swipe-app-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/screens'), { recursive: true });
  writeFileSync(join(root, 'package.json'), PACKAGE_JSON);
  writeFileSync(join(root, 'src/theme.ts'), THEME);
  writeFileSync(join(root, 'src/RootLayout.tsx'), LAYOUT);
  writeFileSync(
    join(root, 'src/screens/ShopScreen.tsx'),
    `import { View } from 'react-native';\nexport function ShopScreen() { return <View />; }\n`,
  );
  writeFileSync(
    join(root, 'src/screens/AboutScreen.tsx'),
    `import { View } from 'react-native';\nexport function AboutScreen() { return <View />; }\n`,
  );
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'initial');
  return root;
}

async function start(root: string, ask: AskFn) {
  const server = createSwipeServer({ root, ask, pollTimeoutMs: 50 });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${address.port}`, root };
}

async function post(base: string, path: string, body: unknown) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

type Version = {
  index: number;
  code: string;
  source: string;
  direction: string;
  name: string;
  files: Array<{ relativeFile: string; source: string; baseSource: string | null }>;
};

async function waitJob(base: string, jobId: string): Promise<{ versions: Version[]; dropped: number; done: boolean }> {
  let since = 0;
  const versions: Version[] = [];
  for (;;) {
    const snapshot = (await (await fetch(`${base}/jobs/${jobId}?since=${since}`)).json()) as {
      versions: Version[];
      dropped: number;
      done: boolean;
    };
    for (const version of snapshot.versions) {
      versions.push(version);
      since = Math.max(since, version.index + 1);
    }
    if (snapshot.done) return { versions, dropped: snapshot.dropped, done: true };
  }
}

describe('app inspect', () => {
  it('finds the theme file and the root layout file', async () => {
    const root = makeRepo();
    const { base } = await start(root, () => Promise.resolve(''));
    const response = await post(base, '/app/inspect', {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      theme: { relativeFile: 'src/theme.ts' },
      layout: { relativeFile: 'src/RootLayout.tsx', name: 'RootLayout' },
    });
  });
});

describe('app theme job', () => {
  it('asks Nexus for four themes in parallel, validates them and streams the versions', async () => {
    const root = makeRepo();
    const prompts: Array<{ prompt: string; direction: string }> = [];
    const { base } = await start(root, (prompt, direction) => {
      prompts.push({ prompt, direction });
      return Promise.resolve(themeReply(direction));
    });
    const response = await post(base, '/app/theme', { relativeFile: 'src/theme.ts' });
    expect(response.status).toBe(200);
    const { jobId } = (await response.json()) as { jobId: string };
    const snapshot = await waitJob(base, jobId);
    expect(snapshot.done).toBe(true);
    expect(snapshot.dropped).toBe(0);
    expect(snapshot.versions).toHaveLength(4);
    expect(prompts).toHaveLength(4);
    expect(prompts.map((entry) => entry.direction).sort()).toEqual([
      'Bold and vivid',
      'Dark and high-contrast',
      'Light and warm',
      'Soft pastel',
    ]);
    for (const entry of prompts) expect(entry.prompt).toContain(entry.direction);
    const dark = snapshot.versions.find((version) => version.direction === 'Dark and high-contrast');
    expect(dark?.source).toContain("background: '#0B1220'");
    expect(dark?.code).toContain('exports.theme');
    expect(dark?.files).toHaveLength(1);
    expect(dark?.files[0].relativeFile).toBe('src/theme.ts');
    expect(dark?.files[0].baseSource).toBe(THEME);
  });

  it('drops replies that do not match the theme shape', async () => {
    const root = makeRepo();
    const { base } = await start(root, (_prompt, direction) =>
      Promise.resolve(
        direction === 'Soft pastel'
          ? `export const theme = { colors: { background: '#FFFFFF' } };\n`
          : themeReply(direction),
      ),
    );
    const { jobId } = (await (await post(base, '/app/theme', { relativeFile: 'src/theme.ts' })).json()) as {
      jobId: string;
    };
    const snapshot = await waitJob(base, jobId);
    expect(snapshot.versions).toHaveLength(3);
    expect(snapshot.dropped).toBe(1);
  });

  it('re-asks a rejected theme once and logs only the directions that stay rejected', async () => {
    const root = makeRepo();
    const wrongShape = `export const theme = { colors: { background: '#FFFFFF' } };\n`;
    const asks = new Map<string, number>();
    const { base } = await start(root, (_prompt, direction) => {
      const attempt = (asks.get(direction) ?? 0) + 1;
      asks.set(direction, attempt);
      const stillWrong = direction === 'Soft pastel' || (direction === 'Light and warm' && attempt === 1);
      return Promise.resolve(stillWrong ? wrongShape : themeReply(direction));
    });
    const lines: string[] = [];
    const log = spyOn(console, 'log').mockImplementation((line: string) => lines.push(line));
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/theme', { relativeFile: 'src/theme.ts' })).json()) as {
      jobId: string;
    };
    const snapshot = await waitJob(base, jobId);
    expect(snapshot.versions).toHaveLength(3);
    expect(snapshot.versions.map((version) => version.direction)).toContain('Light and warm');
    expect(snapshot.dropped).toBe(1);
    expect(asks.get('Soft pastel')).toBe(2);
    expect(asks.get('Light and warm')).toBe(2);
    expect(asks.get('Bold and vivid')).toBe(1);
    const drops = lines.filter((line) => line.includes('app candidate dropped'));
    expect(drops).toHaveLength(1);
    expect(drops[0]).toMatch(/\[swipe\] app candidate dropped: \S/);
    expect(lines.filter((line) => /\[swipe\] app asked again \((Soft pastel|Light and warm)\): \S/.test(line))).toHaveLength(2);
    expect(lines.filter((line) => line.endsWith('[swipe] app retry accepted (Light and warm)'))).toHaveLength(1);
    expect(lines.filter((line) => line.includes('[swipe] app retry dropped (Soft pastel): '))).toHaveLength(1);
  });

  it('drops a theme whose reply also writes a tool config', async () => {
    const root = makeRepo();
    const { base } = await start(root, (_prompt, direction) =>
      Promise.resolve(
        `${'```'}\n// file: src/theme.ts\n${themeReply(direction)}\n${'```'}\n${'```'}\n// file: metro.config.js\nmodule.exports = {};\n${'```'}`,
      ),
    );
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/theme', { relativeFile: 'src/theme.ts' })).json()) as {
      jobId: string;
    };
    expect((await waitJob(base, jobId)).versions).toHaveLength(0);
    await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(existsSync(join(root, 'metro.config.js'))).toBe(false);
  });

  it('rejects missing or unsafe theme paths', async () => {
    const root = makeRepo();
    const { base } = await start(root, () => Promise.resolve(''));
    expect((await post(base, '/app/theme', { relativeFile: '../outside.ts' })).status).toBe(400);
    expect((await post(base, '/app/theme', { relativeFile: 'src/nope.ts' })).status).toBe(404);
    expect((await post(base, '/app/theme', { relativeFile: 4 })).status).toBe(400);
  });

  it('keeps the chosen theme file with a diff', async () => {
    const root = makeRepo();
    const { base } = await start(root, (_prompt, direction) => Promise.resolve(themeReply(direction)));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/theme', { relativeFile: 'src/theme.ts' })).json()) as {
      jobId: string;
    };
    const snapshot = await waitJob(base, jobId);
    const index = snapshot.versions.findIndex((version) => version.direction === 'Dark and high-contrast');
    const response = await post(base, '/keep', { jobId, versionIndex: index });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; files: string[]; diff: string };
    expect(body.file).toBe('src/theme.ts');
    expect(body.files).toEqual(['src/theme.ts']);
    expect(body.diff).toContain("+    background: '#0B1220',");
    expect(body.diff).not.toContain('RootLayout');
    expect(readFileSync(join(root, 'src/theme.ts'), 'utf8')).toContain("background: '#0B1220'");
    expect(readFileSync(join(root, 'src/RootLayout.tsx'), 'utf8')).toBe(LAYOUT);
  });
});

describe('app theme keep', () => {
  it('adds no final newline to a theme file without one', async () => {
    const root = makeRepo();
    writeFileSync(join(root, 'src/theme.ts'), THEME.trimEnd());
    const { base } = await start(root, (_prompt, direction) => Promise.resolve(themeReply(direction)));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/theme', { relativeFile: 'src/theme.ts' })).json()) as {
      jobId: string;
    };
    const { versions } = await waitJob(base, jobId);
    expect((await post(base, '/keep', { jobId, versionIndex: 0 })).status).toBe(200);
    expect(readFileSync(join(root, 'src/theme.ts'), 'utf8')).toBe(themeReply(versions[0].direction).trimEnd());
  });
});

describe('app navigation job', () => {
  const navigationBody = {
    relativeFile: 'src/RootLayout.tsx',
    name: 'RootLayout',
    allowedImports: ALLOWED_IMPORTS,
  };

  it('asks for four layouts using installed navigators and drops uninstalled imports', async () => {
    const root = makeRepo();
    const { base } = await start(root, (prompt, direction) => {
      if (direction === 'Tabs with header menu') {
        return Promise.resolve(
          `import { createMaterialTopTabNavigator } from '@react-navigation/material-top-tabs';\nexport function RootLayout() { return null; }\n`,
        );
      }
      expect(prompt).toContain(direction);
      return Promise.resolve(layoutReply(direction));
    });
    const response = await post(base, '/app/navigation', navigationBody);
    expect(response.status).toBe(200);
    const { jobId } = (await response.json()) as { jobId: string };
    const snapshot = await waitJob(base, jobId);
    expect(snapshot.done).toBe(true);
    expect(snapshot.versions).toHaveLength(3);
    expect(snapshot.dropped).toBe(1);
    const drawer = snapshot.versions.find((version) => version.direction === 'Drawer menu');
    expect(drawer?.code).toContain('exports.RootLayout');
    expect(drawer?.name).toBe('RootLayout');
    expect(drawer?.files[0].relativeFile).toBe('src/RootLayout.tsx');
  });

  it('keeps the chosen layout file', async () => {
    const root = makeRepo();
    const { base } = await start(root, (_prompt, direction) => Promise.resolve(layoutReply(direction)));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/navigation', navigationBody)).json()) as {
      jobId: string;
    };
    const snapshot = await waitJob(base, jobId);
    const index = snapshot.versions.findIndex((version) => version.direction === 'Drawer menu');
    const response = await post(base, '/keep', { jobId, versionIndex: index });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; files: string[]; diff: string };
    expect(body.file).toBe('src/RootLayout.tsx');
    expect(body.files).toEqual(['src/RootLayout.tsx']);
    expect(body.diff).toContain("+import { createDrawerNavigator } from '@react-navigation/drawer';");
    expect(readFileSync(join(root, 'src/RootLayout.tsx'), 'utf8')).toContain('createDrawerNavigator');
    expect(readFileSync(join(root, 'src/theme.ts'), 'utf8')).toBe(THEME);
  });

  it('writes every file of a multi-file candidate and returns one combined diff', async () => {
    const root = makeRepo();
    const { base } = await start(root, () => Promise.resolve(MULTI_FILE_REPLY));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/navigation', navigationBody)).json()) as {
      jobId: string;
    };
    const snapshot = await waitJob(base, jobId);
    expect(snapshot.versions[0].files.map((file) => file.relativeFile)).toEqual([
      'src/RootLayout.tsx',
      'src/Menu.tsx',
    ]);
    const response = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; files: string[]; diff: string };
    expect(body.file).toBe('src/RootLayout.tsx');
    expect(body.files).toEqual(['src/RootLayout.tsx', 'src/Menu.tsx']);
    expect(body.diff).toContain('diff --git a/src/RootLayout.tsx b/src/RootLayout.tsx');
    expect(body.diff).toContain('diff --git a/src/Menu.tsx b/src/Menu.tsx');
    expect(readFileSync(join(root, 'src/RootLayout.tsx'), 'utf8')).toContain("import { Menu } from './Menu';");
    expect(existsSync(join(root, 'src/Menu.tsx'))).toBe(true);
    expect(readFileSync(join(root, 'src/Menu.tsx'), 'utf8')).toContain('export function Menu()');
  });

  it.each([
    ['.git/config', "[core]\nswipeProbe = 'written'"],
    ['.eslintrc.js', 'module.exports = {};'],
    ['src/.hidden/setup.ts', 'export const a = 1;'],
    ['babel.config.js', 'module.exports = {};'],
    ['Metro.Config.js', 'module.exports = {};'],
    ['app.config.ts', 'export default {};'],
    ['src/app/run+api.ts', 'export const a = 1;'],
    ['src/data.json', '[1]'],
  ])('drops a layout whose reply also writes %s', async (extraFile, extraSource) => {
    const root = makeRepo();
    const reply = `${MULTI_FILE_REPLY}\n${'```'}\n// file: ${extraFile}\n${extraSource}\n${'```'}`;
    const { base } = await start(root, () => Promise.resolve(reply));
    const before = existsSync(join(root, extraFile)) ? readFileSync(join(root, extraFile), 'utf8') : null;
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const { jobId } = (await (await post(base, '/app/navigation', navigationBody)).json()) as { jobId: string };
    const { versions } = await waitJob(base, jobId);
    await post(base, '/keep', { jobId, versionIndex: 0 });
    const after = existsSync(join(root, extraFile)) ? readFileSync(join(root, extraFile), 'utf8') : null;
    expect(after).toBe(before);
    expect(versions).toHaveLength(0);
  });

  it('refuses a multi-file keep when any target changed, writing nothing', async () => {
    const root = makeRepo();
    const { base } = await start(root, () => Promise.resolve(MULTI_FILE_REPLY));
    const { jobId } = (await (await post(base, '/app/navigation', navigationBody)).json()) as {
      jobId: string;
    };
    await waitJob(base, jobId);
    const edited = `${LAYOUT}// edited by hand\n`;
    writeFileSync(join(root, 'src/RootLayout.tsx'), edited);
    const response = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/RootLayout\.tsx changed/);
    expect(readFileSync(join(root, 'src/RootLayout.tsx'), 'utf8')).toBe(edited);
    expect(existsSync(join(root, 'src/Menu.tsx'))).toBe(false);
  });

  it('rejects malformed navigation requests', async () => {
    const root = makeRepo();
    const { base } = await start(root, () => Promise.resolve(''));
    expect((await post(base, '/app/navigation', { ...navigationBody, relativeFile: '../x.tsx' })).status).toBe(400);
    expect((await post(base, '/app/navigation', { ...navigationBody, name: 4 })).status).toBe(400);
    expect((await post(base, '/app/navigation', { ...navigationBody, allowedImports: 'nope' })).status).toBe(400);
    expect((await post(base, '/app/navigation', { ...navigationBody, relativeFile: 'src/Missing.tsx' })).status).toBe(404);
  });
});
