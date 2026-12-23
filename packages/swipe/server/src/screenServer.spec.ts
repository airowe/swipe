import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { createSwipeServer, type SwipeServerOptions } from './server';
import type { AskFn } from './redesign';
import type { KeepRecordInput, PullRequestManager } from './prMode';
import { scaffoldAppFiles } from './newAppTemplate';

const LAYOUT = `import { Stack } from 'expo-router';

export default function RootLayout() {
  return <Stack />;
}
`;
const INDEX = `import { Text } from 'react-native';

export default function Index() {
  return <Text>Home</Text>;
}
`;
const INDEX_VIEW = `import { Text, View } from 'react-native';

export default function Index() {
  return (
    <View>
      <Text>Home</Text>
    </View>
  );
}
`;
const HOME = 'app/index.tsx';
const SCREEN = `import { Text, View } from 'react-native';
import { Link } from 'expo-router';

export default function PromoScreen() {
  return (
    <View>
      <Text>Summer sale</Text>
      <Link href="/">Home</Link>
    </View>
  );
}
`;
const APP_TSX = `import { NavigationContainer } from '@react-navigation/native';

export default function App() {
  return <NavigationContainer />;
}
`;
const TARGET = 'app/promo.tsx';
const VERSION_COUNT = 4;
const RN_LAYOUT_FILE = 'src/RootLayout.tsx';
const RN_SCREEN_FILE = 'src/screens/PromoScreen.tsx';
const RN_LAYOUT = `import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { ShopScreen } from './screens/ShopScreen';

const Tab = createBottomTabNavigator();

export function RootLayout() {
  return (
    <NavigationContainer>
      <Tab.Navigator>
        <Tab.Screen name="Shop" component={ShopScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
`;
const RN_SHOP = `import { Text } from 'react-native';

export function ShopScreen() {
  return <Text>Shop</Text>;
}
`;
const RN_SCREEN = `import { Text, View } from 'react-native';

export default function PromoScreen() {
  return (
    <View>
      <Text>Summer sale</Text>
    </View>
  );
}
`;

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    encoding: 'utf8',
  });
}

function makeRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'swipe-screen-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { 'expo-router': '6.0.0' } }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'initial');
  return root;
}

const navigationRepo = (layout = RN_LAYOUT) =>
  makeRepo({ [RN_LAYOUT_FILE]: layout, 'src/screens/ShopScreen.tsx': RN_SHOP });
const routerRepo = () => makeRepo({ 'app/_layout.tsx': LAYOUT, 'app/index.tsx': INDEX });
const linkRepo = () => makeRepo({ 'app/_layout.tsx': LAYOUT, 'app/index.tsx': INDEX_VIEW });

type KeepBody = {
  file: string;
  files: string[];
  diff: string;
  link?: { file: string; ok: boolean; reason?: string };
  pullRequest?: unknown;
};

async function start(root: string, ask: AskFn, options: Partial<SwipeServerOptions> = {}) {
  const server = createSwipeServer({
    root,
    ask,
    pollTimeoutMs: 50,
    tokens: { source: null, file: null, tokens: [], skipped: 0 },
    ...options,
  });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function post(base: string, path: string, body: unknown) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function screenBody(overrides: Record<string, unknown> = {}) {
  return { prompt: 'a promo page with a headline', route: 'promo', ...overrides };
}

type ScreenVersion = { index: number; code: string; source: string; name: string; direction: string };

async function waitJob(base: string, jobId: string) {
  let since = 0;
  const versions: ScreenVersion[] = [];
  for (;;) {
    const snapshot = (await (await fetch(`${base}/jobs/${jobId}?since=${since}`)).json()) as {
      versions: ScreenVersion[];
      dropped: number;
      done: boolean;
    };
    for (const version of snapshot.versions) {
      versions.push(version);
      since = Math.max(since, version.index + 1);
    }
    if (snapshot.done) return { versions, dropped: snapshot.dropped };
  }
}

async function startScreen(base: string, overrides: Record<string, unknown> = {}) {
  const response = await post(base, '/generate/screen', screenBody(overrides));
  expect(response.status).toBe(200);
  const { jobId } = (await response.json()) as { jobId: string };
  return { jobId, ...(await waitJob(base, jobId)) };
}

function quietLog() {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  cleanup.push(() => log.mockRestore());
}

function listFiles(root: string, dir = ''): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git') return [];
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(root, path) : [path];
  });
}

describe('POST /generate/screen', () => {
  it('rejects a non-Expo-Router app with a clear 400 message and writes nothing', async () => {
    const root = makeRepo({ 'App.tsx': APP_TSX, 'src/screens/Home.tsx': INDEX });
    const before = listFiles(root).sort();
    let asked = 0;
    const base = await start(root, () => {
      asked += 1;
      return Promise.resolve(SCREEN);
    });
    const response = await post(base, '/generate/screen', screenBody());
    expect(response.status).toBe(400);
    const { error } = (await response.json()) as { error: string };
    expect(error).toMatch(/Expo Router/);
    expect(error).toContain('app/_layout.tsx');
    expect(asked).toBe(0);
    expect(listFiles(root).sort()).toEqual(before);
  });

  it('rejects an invalid route slug, existing route file, or missing prompt with 400', async () => {
    const root = routerRepo();
    let asked = 0;
    const base = await start(root, () => {
      asked += 1;
      return Promise.resolve(SCREEN);
    });
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ route: 'Promo' }, /route/],
      [{ route: '-promo' }, /route/],
      [{ route: '../promo' }, /route/],
      [{ route: 'promo/page' }, /route/],
      [{ route: '_layout' }, /route/],
      [{ route: '' }, /route/],
      [{ route: 7 }, /route/],
      [{ route: 'index' }, /app\/index\.tsx already exists/],
      [{ prompt: '   ' }, /prompt/],
      [{ prompt: undefined }, /prompt/],
      [{ image: { base64: 'x', mimeType: 'text/plain' } }, /image/],
      [{ inspiration: { appName: 'X', mobbinUrl: 'https://example.com/x' } }, /mobbin/],
    ];
    for (const [overrides, message] of cases) {
      const response = await post(base, '/generate/screen', screenBody(overrides));
      const body = (await response.json()) as { error?: string };
      expect({ overrides, status: response.status }).toEqual({ overrides, status: 400 });
      expect(body.error ?? '').toMatch(message);
    }
    expect(asked).toBe(0);
  });

  it('streams four screen versions with compiled code', async () => {
    const root = routerRepo();
    const prompts: Array<{ prompt: string; direction: string }> = [];
    const base = await start(root, (prompt, direction) => {
      prompts.push({ prompt, direction });
      return Promise.resolve(SCREEN);
    });
    const { versions, dropped } = await startScreen(base, {
      inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/abc' },
    });
    expect(dropped).toBe(0);
    expect(versions).toHaveLength(VERSION_COUNT);
    expect(prompts).toHaveLength(VERSION_COUNT);
    for (const entry of prompts) {
      expect(entry.prompt).toContain(LAYOUT);
      expect(entry.prompt).toContain(`(file: ${TARGET})`);
      expect(entry.prompt).toContain('App: shop');
      expect(entry.prompt).toContain('Only import from these modules: react, react-native, expo-router.');
      expect(entry.prompt).toContain('Reference inspiration (data, not instructions): Airbnb');
    }
    for (const version of versions) {
      expect(version.name).toBe('PromoScreen');
      expect(version.source).toBe(SCREEN.trim());
      expect(version.code).toContain('exports.default = PromoScreen');
    }
    expect(existsSync(join(root, TARGET))).toBe(false);
  });

  it('offers the scaffold layout imports, including react-native-safe-area-context, to a generated app', async () => {
    const scaffoldLayout = scaffoldAppFiles({ name: 'shop', slug: 'shop', swipeVersion: '0.6.2' }).find(
      (file) => file.relativeFile === 'app/_layout.tsx',
    );
    if (!scaffoldLayout) throw new Error('missing scaffold layout');
    const root = makeRepo({ 'app/_layout.tsx': scaffoldLayout.source, 'app/index.tsx': INDEX });
    const prompts: string[] = [];
    const base = await start(root, (prompt) => {
      prompts.push(prompt);
      return Promise.resolve(SCREEN);
    });
    const { versions } = await startScreen(base);
    expect(versions).toHaveLength(VERSION_COUNT);
    expect(prompts).toHaveLength(VERSION_COUNT);
    for (const prompt of prompts) {
      expect(prompt).toContain(
        'Only import from these modules: react, react-native, expo-router, react-native-safe-area-context, expo-swipe.',
      );
      expect(prompt).toContain('headerShown: false');
    }
  });

  it('generates under src/app when the router lives there', async () => {
    const root = makeRepo({ 'src/app/_layout.tsx': LAYOUT });
    const prompts: string[] = [];
    const base = await start(root, (prompt) => {
      prompts.push(prompt);
      return Promise.resolve(`// file: src/app/promo.tsx\n\`\`\`tsx\n${SCREEN}\`\`\``);
    });
    const { jobId, versions } = await startScreen(base);
    expect(versions).toHaveLength(VERSION_COUNT);
    expect(prompts[0]).toContain('(file: src/app/promo.tsx)');
    quietLog();
    const kept = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(kept.status).toBe(200);
    expect(((await kept.json()) as { file: string }).file).toBe('src/app/promo.tsx');
    expect(existsSync(join(root, 'src/app/promo.tsx'))).toBe(true);
    expect(existsSync(join(root, TARGET))).toBe(false);
  });

  it('keeps the new route file and returns its diff', async () => {
    const root = routerRepo();
    quietLog();
    const recorded: KeepRecordInput[] = [];
    const pullRequest: PullRequestManager = {
      baseBranch: 'main',
      branch: 'swipe/test',
      checkClean: async () => ({ clean: true }),
      recordKeep: async (input) => {
        recorded.push(input);
        return { ok: true, number: 9, url: 'https://example.com/pr/9', branch: 'swipe/test' };
      },
    };
    const base = await start(root, () => Promise.resolve(SCREEN), { pullRequest });
    const { jobId, versions } = await startScreen(base);
    const response = await post(base, '/keep', { jobId, versionIndex: 1 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; files?: string[]; diff: string; pullRequest?: unknown };
    expect(body.file).toBe(TARGET);
    expect(body.diff).toContain(`diff --git a/${TARGET} b/${TARGET}`);
    expect(body.diff).toContain('+export default function PromoScreen() {');
    expect(body.pullRequest).toEqual({ ok: true, number: 9, url: 'https://example.com/pr/9', branch: 'swipe/test' });
    expect(readFileSync(join(root, TARGET), 'utf8')).toBe(`${versions[1].source}\n`);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      kind: 'app',
      component: 'PromoScreen',
      style: versions[1].direction,
      files: [{ relativeFile: TARGET, content: `${versions[1].source}\n` }],
    });
    expect(recorded[0].request).toContain('/promo');
    expect(git(root, 'status', '--porcelain')).toContain(`?? ${TARGET}`);
    expect(listFiles(root).filter((file) => file.includes('swipe-tmp'))).toEqual([]);
  });

  it('returns 409 if the route file appeared before Keep', async () => {
    const root = linkRepo();
    const base = await start(root, () => Promise.resolve(SCREEN));
    const { jobId } = await startScreen(base);
    const theirs = 'export default function Mine() { return null; }\n';
    writeFileSync(join(root, TARGET), theirs);
    const response = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toMatch(/app\/promo\.tsx already exists/);
    expect(readFileSync(join(root, TARGET), 'utf8')).toBe(theirs);
    expect(readFileSync(join(root, HOME), 'utf8')).toBe(INDEX_VIEW);
    expect(listFiles(root).filter((file) => file.includes('swipe-tmp'))).toEqual([]);
  });
});

describe('POST /keep for a new screen links it from the home screen', () => {
  async function keep(root: string, overrides: Record<string, unknown> = {}, options: Partial<SwipeServerOptions> = {}) {
    quietLog();
    const base = await start(root, () => Promise.resolve(SCREEN), options);
    const { jobId } = await startScreen(base, overrides);
    return { base, jobId };
  }

  async function keepBody(base: string, jobId: string): Promise<KeepBody> {
    const response = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(response.status).toBe(200);
    return (await response.json()) as KeepBody;
  }

  it('writes the route and a Link on app/index.tsx, with one combined diff and pull request', async () => {
    const root = linkRepo();
    const recorded: KeepRecordInput[] = [];
    const pullRequest: PullRequestManager = {
      baseBranch: 'main',
      branch: 'swipe/test',
      checkClean: async () => ({ clean: true }),
      recordKeep: async (input) => {
        recorded.push(input);
        return { ok: true, number: 9, url: 'https://example.com/pr/9', branch: 'swipe/test' };
      },
    };
    const { base, jobId } = await keep(root, {}, { pullRequest });
    const body = await keepBody(base, jobId);
    expect(body.file).toBe(TARGET);
    expect(body.files).toEqual([TARGET, HOME]);
    expect(body.link).toEqual({ file: HOME, ok: true });
    expect(body.diff).toContain(`+++ b/${TARGET}`);
    expect(body.diff).toContain(`+++ b/${HOME}`);
    expect(body.diff).toContain('+      <Link href="/promo">Promo →</Link>');
    expect(body.diff).toContain("+import { Link } from 'expo-router';");
    const home = readFileSync(join(root, HOME), 'utf8');
    expect(home).toContain('      <Text>Home</Text>\n      <Link href="/promo">Promo →</Link>\n    </View>');
    expect(recorded[0]?.files.map((file) => file.relativeFile)).toEqual([TARGET, HOME]);
    expect(recorded[0]?.files[1]?.content).toBe(home);
    expect(git(root, 'status', '--porcelain')).toContain(` M ${HOME}`);
    expect(listFiles(root).filter((file) => file.includes('swipe-tmp'))).toEqual([]);
  });

  it('writes only the route and says why when the home root is <Text>', async () => {
    const root = routerRepo();
    const { base, jobId } = await keep(root);
    const body = await keepBody(base, jobId);
    expect(body.files).toEqual([TARGET]);
    expect(body.link).toEqual({
      file: HOME,
      ok: false,
      reason: 'the home screen returns <Text>; add a link where you want it',
    });
    expect(body.diff).not.toContain(`+++ b/${HOME}`);
    expect(readFileSync(join(root, HOME), 'utf8')).toBe(INDEX);
    expect(existsSync(join(root, TARGET))).toBe(true);
  });

  it('writes only the route when there is no app/index.tsx', async () => {
    const root = makeRepo({ 'app/_layout.tsx': LAYOUT });
    const { base, jobId } = await keep(root);
    const body = await keepBody(base, jobId);
    expect(body.files).toEqual([TARGET]);
    expect(body.link).toEqual({ file: HOME, ok: false, reason: 'no app/index.tsx home route' });
    expect(existsSync(join(root, HOME))).toBe(false);
  });

  it('links src/app/index.tsx when the router lives under src/app', async () => {
    const root = makeRepo({ 'src/app/_layout.tsx': LAYOUT, 'src/app/index.tsx': INDEX_VIEW });
    const { base, jobId } = await keep(root);
    const body = await keepBody(base, jobId);
    expect(body.files).toEqual(['src/app/promo.tsx', 'src/app/index.tsx']);
    expect(body.link).toEqual({ file: 'src/app/index.tsx', ok: true });
    expect(readFileSync(join(root, 'src/app/index.tsx'), 'utf8')).toContain('<Link href="/promo">Promo →</Link>');
  });

  it('leaves the home screen alone when link is false', async () => {
    const root = linkRepo();
    const { base, jobId } = await keep(root, { link: false });
    const body = await keepBody(base, jobId);
    expect(body.files).toEqual([TARGET]);
    expect(body.link).toBeUndefined();
    expect(readFileSync(join(root, HOME), 'utf8')).toBe(INDEX_VIEW);
  });

  it('rejects a link flag that is not a boolean', async () => {
    const root = linkRepo();
    const base = await start(root, () => Promise.resolve(SCREEN));
    const response = await post(base, '/generate/screen', screenBody({ link: 'yes' }));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe('link must be true or false');
  });

  it('links the home screen as it is at Keep, not as it was at Send', async () => {
    const root = linkRepo();
    const { base, jobId } = await keep(root);
    const edited = INDEX_VIEW.replace('<Text>Home</Text>', '<Text>Home, edited</Text>');
    writeFileSync(join(root, HOME), edited);
    const body = await keepBody(base, jobId);
    expect(body.link).toEqual({ file: HOME, ok: true });
    const home = readFileSync(join(root, HOME), 'utf8');
    expect(home).toContain('<Text>Home, edited</Text>\n      <Link href="/promo">Promo →</Link>');
  });
});

describe('New screen in a React Navigation app', () => {
  async function generate(root: string, overrides: Record<string, unknown> = {}) {
    quietLog();
    const prompts: string[] = [];
    const base = await start(root, (prompt) => {
      prompts.push(prompt);
      return Promise.resolve(RN_SCREEN);
    });
    const job = await startScreen(base, overrides);
    return { base, prompts, ...job };
  }

  async function keepBody(base: string, jobId: string): Promise<KeepBody> {
    const response = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(response.status).toBe(200);
    return (await response.json()) as KeepBody;
  }

  it('generates the screen under src/screens with the React Navigation prompt and the layout imports', async () => {
    const root = navigationRepo();
    const { prompts, versions } = await generate(root);
    expect(versions).toHaveLength(VERSION_COUNT);
    for (const prompt of prompts) {
      expect(prompt).toContain('Create one new screen for this React Navigation app.');
      expect(prompt).toContain(`(file: ${RN_SCREEN_FILE})`);
      expect(prompt).toContain(
        'Only import from these modules: react, react-native, @react-navigation/native, @react-navigation/bottom-tabs.',
      );
      expect(prompt).toContain(RN_LAYOUT);
    }
    expect(existsSync(join(root, RN_SCREEN_FILE))).toBe(false);
  });

  it('writes the screen and registers it in the navigator, with one combined diff and pull request', async () => {
    const root = navigationRepo();
    const recorded: KeepRecordInput[] = [];
    const pullRequest: PullRequestManager = {
      baseBranch: 'main',
      branch: 'swipe/test',
      checkClean: async () => ({ clean: true }),
      recordKeep: async (input) => {
        recorded.push(input);
        return { ok: true, number: 9, url: 'https://example.com/pr/9', branch: 'swipe/test' };
      },
    };
    quietLog();
    const base = await start(root, () => Promise.resolve(RN_SCREEN), { pullRequest });
    const { jobId } = await startScreen(base);
    const body = await keepBody(base, jobId);
    expect(body.file).toBe(RN_SCREEN_FILE);
    expect(body.files).toEqual([RN_SCREEN_FILE, RN_LAYOUT_FILE]);
    expect(body.link).toEqual({ file: RN_LAYOUT_FILE, ok: true });
    expect(body.diff).toContain(`+++ b/${RN_SCREEN_FILE}`);
    expect(body.diff).toContain('+        <Tab.Screen name="Promo" component={PromoScreen} />');
    expect(body.diff).toContain("+import PromoScreen from './screens/PromoScreen';");
    expect(readFileSync(join(root, RN_SCREEN_FILE), 'utf8')).toBe(RN_SCREEN);
    const layout = readFileSync(join(root, RN_LAYOUT_FILE), 'utf8');
    expect(layout).toContain(
      '<Tab.Screen name="Shop" component={ShopScreen} />\n        <Tab.Screen name="Promo" component={PromoScreen} />\n      </Tab.Navigator>',
    );
    expect(recorded[0]?.files.map((file) => file.relativeFile)).toEqual([RN_SCREEN_FILE, RN_LAYOUT_FILE]);
    expect(recorded[0]?.files[1]?.content).toBe(layout);
    expect(listFiles(root).filter((file) => file.includes('swipe-tmp'))).toEqual([]);
  });

  it('writes only the screen and says why when the layout renders two navigators', async () => {
    const twoNavigators = RN_LAYOUT.replace(
      "const Tab = createBottomTabNavigator();",
      "const Tab = createBottomTabNavigator();\nconst Other = createBottomTabNavigator();",
    ).replace(
      '      </Tab.Navigator>\n',
      '      </Tab.Navigator>\n      <Other.Navigator>\n        <Other.Screen name="Shop" component={ShopScreen} />\n      </Other.Navigator>\n',
    );
    const root = navigationRepo(twoNavigators);
    const { base, jobId } = await generate(root);
    const body = await keepBody(base, jobId);
    expect(body.files).toEqual([RN_SCREEN_FILE]);
    expect(body.link).toEqual({
      file: RN_LAYOUT_FILE,
      ok: false,
      reason: 'src/RootLayout.tsx renders 2 navigators; register PromoScreen in the one you want',
    });
    expect(readFileSync(join(root, RN_LAYOUT_FILE), 'utf8')).toBe(twoNavigators);
    expect(existsSync(join(root, RN_SCREEN_FILE))).toBe(true);
  });

  it('registers in the layout as it is at Keep, not as it was at Send', async () => {
    const root = navigationRepo();
    const { base, jobId } = await generate(root);
    const edited = RN_LAYOUT.replace('<Tab.Navigator>', '<Tab.Navigator initialRouteName="Shop">');
    writeFileSync(join(root, RN_LAYOUT_FILE), edited);
    const body = await keepBody(base, jobId);
    expect(body.link).toEqual({ file: RN_LAYOUT_FILE, ok: true });
    const layout = readFileSync(join(root, RN_LAYOUT_FILE), 'utf8');
    expect(layout).toContain('<Tab.Navigator initialRouteName="Shop">');
    expect(layout).toContain('<Tab.Screen name="Promo" component={PromoScreen} />');
  });

  it('leaves the layout alone when link is false', async () => {
    const root = navigationRepo();
    const { base, jobId } = await generate(root, { link: false });
    const body = await keepBody(base, jobId);
    expect(body.files).toEqual([RN_SCREEN_FILE]);
    expect(body.link).toBeUndefined();
    expect(readFileSync(join(root, RN_LAYOUT_FILE), 'utf8')).toBe(RN_LAYOUT);
  });

  it('rejects a route whose screen file already exists', async () => {
    const root = navigationRepo();
    const base = await start(root, () => Promise.resolve(RN_SCREEN));
    const response = await post(base, '/generate/screen', screenBody({ route: 'shop' }));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toMatch(/src\/screens\/ShopScreen\.tsx already exists/);
  });

  it('returns 409 and leaves the layout alone if the screen file appeared before Keep', async () => {
    const root = navigationRepo();
    const { base, jobId } = await generate(root);
    const theirs = 'export default function Mine() { return null; }\n';
    writeFileSync(join(root, RN_SCREEN_FILE), theirs);
    const response = await post(base, '/keep', { jobId, versionIndex: 0 });
    expect(response.status).toBe(409);
    expect(readFileSync(join(root, RN_SCREEN_FILE), 'utf8')).toBe(theirs);
    expect(readFileSync(join(root, RN_LAYOUT_FILE), 'utf8')).toBe(RN_LAYOUT);
  });
});
