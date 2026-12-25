import { afterEach, describe, expect, it, jest } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REUSABLES_CATALOG_URL,
  ReusablesError,
  createReusablesService,
  parseReusablesCatalog,
  pickDependencies,
  reusablesCacheDir,
  reusablesDocsUrl,
  reusablesItemUrl,
  searchReusablesRecords,
  type ReusablesKind,
  type ReusablesRecord,
  type ReusablesServiceOptions,
} from './reusables';

const RAW_BASE = 'https://raw.githubusercontent.com/founded-labs/react-native-reusables/main/';
const REGISTRY_URL = 'https://reactnativereusables.com/r/nativewind/';
const COMPONENT_DOCS = 'https://reactnativereusables.com/docs/components/';
const BLOCK_DOCS = 'https://reactnativereusables.com/docs/blocks/authentication/';
const MINUTE_MS = 60_000;
const CATALOG_TTL_MS = 24 * 60 * MINUTE_MS;
const REFRESH_RETRY_MS = 5 * MINUTE_MS;
const MAX_CATALOG_BYTES = 512 * 1024;
const MAX_ITEM_BYTES = 64 * 1024;
const START_MS = 1_700_000_000_000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 48;
const MAX_NAME_CHARS = 40;
const MAX_TITLE = 120;
const MAX_DESCRIPTION = 1000;
const MAX_PACKAGES = 20;
const MAX_PACKAGE_CHARS = 80;
const STALL_TIMEOUT_MS = 20;
const SETTLE_TURNS = 20;

const UNKNOWN_COMPONENT = 'Unknown React Native Reusables component';
const ITEM_FORMAT = 'React Native Reusables returned an item in an unexpected format';
const CATALOG_FORMAT = 'React Native Reusables returned a catalog in an unexpected format';
const NO_COMPONENTS = 'React Native Reusables returned a catalog with no readable components';

// Record keys and item names follow the live nativewind registry. Titles, descriptions,
// package lists and source text are our own placeholders, not RNU content.
function registryFile(name: string, type = 'registry:ui') {
  const folder = type === 'registry:ui' ? 'components/ui' : 'blocks';
  return [{ path: `registry/nativewind/${folder}/${name}.tsx`, type }];
}

const BUTTON = {
  name: 'button',
  type: 'registry:ui',
  title: 'Button',
  description: 'Placeholder: a pressable control with a few visual variants.',
  registryDependencies: [`${REGISTRY_URL}text.json`],
  dependencies: ['@rn-primitives/slot', 'class-variance-authority'],
  files: registryFile('button'),
};
const TEXT = {
  name: 'text',
  type: 'registry:ui',
  title: 'Text',
  description: 'Placeholder: themed text with typographic variants.',
  dependencies: ['@rn-primitives/slot'],
  files: registryFile('text'),
};
const CARD = {
  name: 'card',
  type: 'registry:ui',
  title: 'Card',
  description: 'Placeholder: a bordered surface that groups related content.',
  registryDependencies: [`${REGISTRY_URL}text.json`],
  files: registryFile('card'),
};
const DIALOG = {
  name: 'dialog',
  type: 'registry:ui',
  title: 'Dialog',
  description: 'Placeholder: a modal window layered over the screen.',
  registryDependencies: [`${REGISTRY_URL}icon.json`, `${REGISTRY_URL}native-only-animated-view.json`, `${REGISTRY_URL}text.json`],
  dependencies: ['@rn-primitives/dialog', 'lucide-react-native', 'react-native-reanimated'],
  files: registryFile('dialog'),
};
const SWITCH = {
  name: 'switch',
  type: 'registry:ui',
  title: 'Switch',
  dependencies: ['@rn-primitives/switch'],
  files: registryFile('switch'),
};
const SIGN_IN_FORM = {
  name: 'sign-in-form',
  type: 'registry:component',
  title: 'Sign In Form',
  description: 'Placeholder: an email and password form with a submit button.',
  registryDependencies: [`${REGISTRY_URL}button.json`, `${REGISTRY_URL}card.json`, 'input', `${REGISTRY_URL}text.json`],
  files: registryFile('sign-in-form', 'registry:component'),
};
const FORGOT_PASSWORD_FORM = {
  name: 'forgot-password-form',
  type: 'registry:component',
  title: 'Forgot Password Form',
  description: 'Placeholder: asks for an email to send a reset link to.',
  registryDependencies: [`${REGISTRY_URL}button.json`, `${REGISTRY_URL}card.json`],
  files: registryFile('forgot-password-form', 'registry:component'),
};
const CLERK_SIGN_IN = {
  name: 'sign-in-form-clerk',
  type: 'registry:component',
  title: 'Sign In Form (Clerk)',
  description: 'Placeholder: the sign-in form wired to a hosted auth service.',
  registryDependencies: [`${REGISTRY_URL}button.json`],
  dependencies: ['@clerk/expo', 'expo-auth-session'],
  files: registryFile('sign-in-form-clerk', 'registry:component'),
};
const ICON = { name: 'icon', type: 'registry:ui', title: 'Icon', dependencies: ['lucide-react-native'], files: registryFile('icon') };
const ANIMATED_VIEW = {
  name: 'native-only-animated-view',
  type: 'registry:ui',
  title: 'Native Only Animated View',
  files: registryFile('native-only-animated-view'),
};
const MALFORMED = [
  { ...BUTTON, name: '../x' },
  { ...BUTTON, name: 'Button' },
  { ...BUTTON, name: 'a--b' },
  { ...BUTTON, name: 'x'.repeat(MAX_NAME_CHARS + 1) },
  { ...CARD, name: 'no-title', title: undefined },
  { ...CARD, name: 'blank-title', title: '   ' },
  { ...CARD, name: 'bad-type', type: 'registry:lib' },
];
const CATALOG = {
  $schema: 'https://ui.shadcn.com/schema/registry.json',
  name: 'react-native-reusables',
  homepage: 'https://reactnativereusables.com',
  items: [BUTTON, TEXT, CARD, DIALOG, SWITCH, SIGN_IN_FORM, FORGOT_PASSWORD_FORM, CLERK_SIGN_IN, ICON, ANIMATED_VIEW, ...MALFORMED],
};
const CATALOG_JSON = JSON.stringify(CATALOG);
const CATALOG_NAMES = ['button', 'text', 'card', 'dialog', 'switch', 'sign-in-form', 'forgot-password-form'];

const BUTTON_SOURCE = "// Placeholder source written for Swipe tests\nexport function Button() {\n  return null;\n}\n";

function itemBody(raw: { name: string; type: string; title: string; description?: string }, content: unknown) {
  const { name, type, title, description } = raw;
  return {
    $schema: 'https://ui.shadcn.com/schema/registry-item.json',
    name,
    type,
    title,
    description,
    files: [{ path: `registry/nativewind/components/ui/${name}.tsx`, content, type }],
  };
}

const BUTTON_ITEM_JSON = JSON.stringify(itemBody(BUTTON, BUTTON_SOURCE));
const BUTTON_ITEM_URL = `${RAW_BASE}apps/docs/public/r/nativewind/button.json`;

type Route = ((init?: RequestInit) => Response | Promise<Response>) | Error;
type Call = { url: string; init?: RequestInit };

function bytesResponse(bytes: Uint8Array | string, init: ResponseInit = {}): () => Response {
  return () => new Response(bytes, init);
}

function defaultRoutes(): Record<string, Route> {
  return {
    [REUSABLES_CATALOG_URL]: bytesResponse(CATALOG_JSON),
    [BUTTON_ITEM_URL]: bytesResponse(BUTTON_ITEM_JSON),
  };
}

function fakeFetch(routes: Record<string, Route>) {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes[url];
    if (route === undefined) return new Response('not found', { status: 404 });
    if (route instanceof Error) throw route;
    return route(init);
  }) as typeof fetch;
  const count = (url: string) => calls.filter((call) => call.url === url).length;
  return { fetchFn, calls, count };
}

function clock(start = START_MS) {
  let value = start;
  return { now: () => value, set: (next: number) => (value = next) };
}

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-reusables-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  jest.useRealTimers();
});

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await nextTurn();
}

// Starts the call on a fake clock, which stands still until `ready` and then moves straight to the time limit.
async function atTimeLimit<T>(call: () => Promise<T>, ready: () => boolean, limitMs: number): Promise<T> {
  jest.useFakeTimers();
  const pending = call();
  await until(ready);
  jest.advanceTimersByTime(limitMs);
  return pending;
}

// A download is used right after its cache copy gets the clock's time, once the write has reported back.
async function untilDownloaded(...paths: string[]): Promise<void> {
  await until(() => paths.every((path) => existsSync(path) && Math.round(statSync(path).mtimeMs) === START_MS));
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) await stat(tmpdir());
}

function setup(routes: Record<string, Route> = defaultRoutes(), options: ReusablesServiceOptions = {}) {
  const cacheDir = options.cacheDir ?? tempDir();
  const time = clock();
  const fake = fakeFetch(routes);
  const service = createReusablesService({ fetchFn: fake.fetchFn, now: time.now, ...options, cacheDir });
  return { service, cacheDir, time, fake };
}

async function rejection(promise: Promise<unknown>): Promise<ReusablesError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ReusablesError);
    return error as ReusablesError;
  }
  throw new Error('expected a rejection');
}

function thrownBy(run: () => unknown): ReusablesError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ReusablesError);
    return error as ReusablesError;
  }
  throw new Error('expected a throw');
}

function streamResponse(chunks: Uint8Array[], failAfter = false): () => Response {
  return () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          if (failAfter) controller.error(new Error('socket hang up'));
          else controller.close();
        },
      }),
    );
}

function writeDiskCatalog(cacheDir: string, body: string, mtimeMs: number): void {
  mkdirSync(cacheDir, { recursive: true });
  const path = join(cacheDir, 'nativewind.json');
  writeFileSync(path, body);
  utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

function catalogOf(...items: unknown[]): string {
  return JSON.stringify({ items });
}

function names(entries: readonly { name: string }[]): string[] {
  return entries.map((entry) => entry.name);
}

function record(overrides: Partial<ReusablesRecord> & { name: string }): ReusablesRecord {
  const kind: ReusablesKind = overrides.kind ?? 'component';
  return {
    title: 'Plain',
    kind,
    description: '',
    dependencies: [],
    registryDependencies: [],
    packages: [],
    docsUrl: reusablesDocsUrl(overrides.name, kind),
    ...overrides,
  };
}

describe('reusablesCacheDir', () => {
  const fallback = join(homedir(), '.swipe', 'reusables');

  it.each([
    ['an override', { SWIPE_REUSABLES_CACHE_DIR: '/var/cache/reusables' }, '/var/cache/reusables'],
    ['nothing set', {}, fallback],
    ['an empty override', { SWIPE_REUSABLES_CACHE_DIR: '' }, fallback],
  ])('uses the right folder for %s', (_label, env, expected) => {
    expect(reusablesCacheDir(env)).toBe(expected);
  });
});

describe('React Native Reusables URLs', () => {
  it('points the catalog at the raw nativewind registry', () => {
    expect(REUSABLES_CATALOG_URL).toBe(`${RAW_BASE}apps/docs/registry/nativewind.json`);
  });

  it('builds the item URL from the name', () => {
    expect(reusablesItemUrl('sign-in-form')).toBe(`${RAW_BASE}apps/docs/public/r/nativewind/sign-in-form.json`);
  });

  it.each<[string, ReusablesKind, string]>([
    ['button', 'component', `${COMPONENT_DOCS}button`],
    ['sign-in-form', 'block', `${BLOCK_DOCS}sign-in-form`],
  ])('builds the docs URL for %s (%s)', (name, kind, expected) => {
    expect(reusablesDocsUrl(name, kind)).toBe(expected);
  });
});

describe('parseReusablesCatalog', () => {
  it('parses a real-shaped component record and ignores unknown keys', () => {
    expect(parseReusablesCatalog({ items: [BUTTON] })).toStrictEqual([
      {
        name: 'button',
        title: 'Button',
        kind: 'component',
        description: BUTTON.description,
        dependencies: BUTTON.dependencies,
        registryDependencies: ['text'],
        packages: BUTTON.dependencies,
        docsUrl: `${COMPONENT_DOCS}button`,
      },
    ]);
  });

  it('maps a registry:component item to a block with the blocks docs URL', () => {
    expect(parseReusablesCatalog({ items: [SIGN_IN_FORM] })).toStrictEqual([
      {
        name: 'sign-in-form',
        title: 'Sign In Form',
        kind: 'block',
        description: SIGN_IN_FORM.description,
        dependencies: [],
        registryDependencies: ['button', 'card', 'input', 'text'],
        packages: [],
        docsUrl: `${BLOCK_DOCS}sign-in-form`,
      },
    ]);
  });

  it.each(['constructor', 'toString', '__proto__', 'registry:lib', 42])('drops an item with type %p', (type) => {
    expect(names(parseReusablesCatalog({ items: [{ ...CARD, type }, TEXT] }))).toEqual(['text']);
  });

  it('defaults a missing description to an empty string', () => {
    expect(parseReusablesCatalog({ items: [SWITCH] })[0]!.description).toBe('');
  });

  it('excludes Clerk items, hidden helpers and malformed records in catalog order', () => {
    expect(names(parseReusablesCatalog(CATALOG))).toEqual(CATALOG_NAMES);
  });

  it.each([
    ['a bare @clerk/expo', ['@clerk/expo']],
    ['a versioned @clerk/expo', ['react', '@clerk/expo@^2.0.0']],
  ])('excludes an item that depends on %s', (_label, dependencies) => {
    const clerk = { ...CARD, name: 'clerk-card', dependencies };
    expect(names(parseReusablesCatalog({ items: [clerk, TEXT] }))).toEqual(['text']);
  });

  it('keeps registry dependency names from URLs and bare names and drops unknown or unsafe entries', () => {
    const raw = {
      ...DIALOG,
      registryDependencies: [
        `${REGISTRY_URL}text.json`,
        'card',
        `${REGISTRY_URL}icon.json`,
        'https://reactnativereusables.com/r/uniwind/button.json',
        'https://example.com/r/nativewind/button.json',
        `${REGISTRY_URL}../button.json`,
        `${REGISTRY_URL}Button.json`,
        '../x',
        'Button',
        'a--b',
        'x'.repeat(MAX_NAME_CHARS + 1),
        42,
        null,
        `${REGISTRY_URL}text.json`,
        'card',
      ],
    };
    expect(parseReusablesCatalog({ items: [raw] })[0]!.registryDependencies).toEqual(['text', 'card', 'icon']);
  });

  it('treats a registryDependencies value that is not an array as empty', () => {
    expect(parseReusablesCatalog({ items: [{ ...CARD, registryDependencies: 'text' }] })[0]!.registryDependencies).toEqual([]);
  });

  it('keeps npm-shaped package names, dropping the rest, and caps the package list', () => {
    const valid = Array.from({ length: MAX_PACKAGES + 5 }, (_, index) => `pkg-${index}`);
    const raw = {
      ...CARD,
      dependencies: [
        '@rn-primitives/slot',
        'react-native-reanimated@~3.17.4',
        'not a package',
        'Capitalized',
        '../escape',
        '@scope',
        `p${'k'.repeat(MAX_PACKAGE_CHARS)}`,
        7,
        '@rn-primitives/slot',
        ...valid,
      ],
    };
    const [parsed] = parseReusablesCatalog({ items: [raw] });
    const kept = ['@rn-primitives/slot', 'react-native-reanimated@~3.17.4', ...valid];
    expect(parsed!.dependencies).toEqual(kept);
    expect(parsed!.packages).toEqual(kept.slice(0, MAX_PACKAGES));
  });

  it('keeps a package name of exactly the maximum length', () => {
    const longest = 'p'.repeat(MAX_PACKAGE_CHARS);
    expect(parseReusablesCatalog({ items: [{ ...CARD, dependencies: [longest] }] })[0]!.packages).toEqual([longest]);
  });

  it('accepts a name of exactly the maximum length', () => {
    const name = 'x'.repeat(MAX_NAME_CHARS);
    expect(names(parseReusablesCatalog({ items: [{ ...CARD, name }] }))).toEqual([name]);
  });

  it('keeps the first record for a duplicate name', () => {
    const duplicate = { ...BUTTON, title: 'Second Copy' };
    expect(parseReusablesCatalog({ items: [BUTTON, duplicate] }).map((entry) => entry.title)).toEqual(['Button']);
  });

  it('collapses control characters and applies the text caps', () => {
    const raw = {
      ...CARD,
      title: `  Card\u0000\nWith\t\tHeader ${'t'.repeat(MAX_TITLE + 30)}`,
      description: `Line one\u0007\r\nline two ${'d'.repeat(MAX_DESCRIPTION + 100)}`,
    };
    const [parsed] = parseReusablesCatalog({ items: [raw] });
    expect(parsed!.title).toBe(`Card With Header ${'t'.repeat(MAX_TITLE + 30)}`.slice(0, MAX_TITLE));
    expect(parsed!.description).toBe(`Line one line two ${'d'.repeat(MAX_DESCRIPTION + 100)}`.slice(0, MAX_DESCRIPTION));
  });

  it.each([
    ['a non-object', [BUTTON], CATALOG_FORMAT],
    ['null', null, CATALOG_FORMAT],
    ['a missing items key', { name: 'react-native-reusables' }, CATALOG_FORMAT],
    ['items that are not an array', { items: { button: BUTTON } }, CATALOG_FORMAT],
    ['an empty items array', { items: [] }, NO_COMPONENTS],
    ['only unusable items', { items: [...MALFORMED, CLERK_SIGN_IN, ICON, ANIMATED_VIEW, null, 'x'] }, NO_COMPONENTS],
  ])('rejects %s', (_label, body, message) => {
    const error = thrownBy(() => parseReusablesCatalog(body));
    expect(error.code).toBe('invalid');
    expect(error.message).toBe(message);
  });
});

describe('searchReusablesRecords', () => {
  const RANKED = [
    record({ name: 'unrelated', title: 'Unrelated' }),
    record({ name: 'panel', title: 'Panel', description: 'A Card-like panel' }),
    record({ name: 'card-stack', title: 'Stack' }),
    record({ name: 'info-card', title: 'Info Card' }),
    record({ name: 'card-header', title: 'Card Header' }),
    record({ name: 'card', title: 'Card' }),
  ];

  it('ranks exact title, title prefix, title, name, then description matches', () => {
    expect(names(searchReusablesRecords(RANKED, { query: '  CARD ' }))).toEqual([
      'card',
      'card-header',
      'info-card',
      'card-stack',
      'panel',
    ]);
  });

  it('matches every word of a multi-word query after the phrase tiers', () => {
    const records = [
      record({ name: 'sign-in-form', title: 'Sign In Form' }),
      record({ name: 'login', title: 'Login', description: 'A form to sign in' }),
      record({ name: 'sign-form', title: 'Sign Form' }),
      record({ name: 'sign-out', title: 'Sign Out' }),
    ];
    expect(names(searchReusablesRecords(records, { query: 'sign form' }))).toEqual(['sign-form', 'sign-in-form', 'login']);
  });

  it('breaks ties by catalog order', () => {
    const records = [record({ name: 'zeta', title: 'Card' }), record({ name: 'alpha', title: 'Card' })];
    expect(names(searchReusablesRecords(records, { query: 'card' }))).toEqual(['zeta', 'alpha']);
  });

  it('returns every record in catalog order for an empty query', () => {
    expect(names(searchReusablesRecords(RANKED, { query: '  ' }))).toEqual(names(RANKED));
    expect(names(searchReusablesRecords(RANKED, {}))).toEqual(names(RANKED));
  });

  const MIXED = [
    record({ name: 'button', kind: 'component' }),
    record({ name: 'sign-in-form', kind: 'block' }),
    record({ name: 'card', kind: 'component' }),
    record({ name: 'sign-up-form', kind: 'block' }),
  ];

  it.each<[string, ReusablesKind | undefined, string[]]>([
    ['component', 'component', ['button', 'card']],
    ['block', 'block', ['sign-in-form', 'sign-up-form']],
    ['no kind', undefined, ['button', 'sign-in-form', 'card', 'sign-up-form']],
  ])('filters by %s', (_label, kind, expected) => {
    expect(names(searchReusablesRecords(MIXED, { kind }))).toEqual(expected);
  });

  const MANY = Array.from({ length: 60 }, (_, index) => record({ name: `item-${index}` }));

  it.each([
    ['the default', undefined, DEFAULT_LIMIT],
    ['5', 5, 5],
    ['100', 100, MAX_LIMIT],
    ['0', 0, 1],
    ['3.9', 3.9, 3],
    ['NaN', Number.NaN, DEFAULT_LIMIT],
  ])('applies a limit of %s', (_label, limit, expected) => {
    expect(searchReusablesRecords(MANY, { limit })).toHaveLength(expected);
  });
});

describe('createReusablesService search', () => {
  it('touches neither disk nor network when constructed', () => {
    const cacheDir = join(tempDir(), 'not-yet');
    const fake = fakeFetch(defaultRoutes());
    createReusablesService({ fetchFn: fake.fetchFn, cacheDir });
    expect(fake.calls).toHaveLength(0);
    expect(existsSync(cacheDir)).toBe(false);
  });

  it('downloads the catalog once and returns summaries', async () => {
    const { service, fake } = setup();
    const entries = await service.search({});
    expect(names(entries)).toEqual(CATALOG_NAMES);
    expect(entries.find((entry) => entry.name === 'sign-in-form')).toStrictEqual({
      name: 'sign-in-form',
      title: 'Sign In Form',
      kind: 'block',
      description: SIGN_IN_FORM.description,
      dependencies: ['button', 'card', 'input', 'text'],
      docsUrl: `${BLOCK_DOCS}sign-in-form`,
    });
    expect(fake.calls.map((call) => call.url)).toEqual([REUSABLES_CATALOG_URL]);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('passes the query, kind and limit through', async () => {
    const { service } = setup();
    expect(names(await service.search({ query: 'form', kind: 'block', limit: 1 }))).toEqual(['sign-in-form']);
  });

  it('keeps the catalog in memory until the TTL passes', async () => {
    const { service, fake, time } = setup();
    await service.search({});
    time.set(START_MS + CATALOG_TTL_MS - 1);
    await service.search({ query: 'card' });
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(1);
    time.set(START_MS + CATALOG_TTL_MS);
    await service.search({ query: 'card' });
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(2);
  });

  it('shares one catalog download between concurrent searches', async () => {
    const { service, fake } = setup();
    const [first, second] = await Promise.all([service.search({}), service.search({ query: 'dialog' })]);
    expect(names(first)).toEqual(CATALOG_NAMES);
    expect(names(second)).toEqual(['dialog']);
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(1);
  });

  it('writes nativewind.json and a new service reads the fresh copy without downloading', async () => {
    const { service, cacheDir } = setup();
    await service.search({});
    const path = join(cacheDir, 'nativewind.json');
    expect(readFileSync(path, 'utf8')).toBe(CATALOG_JSON);
    expect(Math.round(statSync(path).mtimeMs)).toBe(START_MS);

    const offline = fakeFetch({});
    const time = clock(START_MS + CATALOG_TTL_MS - MINUTE_MS);
    const next = createReusablesService({ fetchFn: offline.fetchFn, now: time.now, cacheDir });
    expect(names(await next.search({ query: 'dialog' }))).toEqual(['dialog']);
    expect(offline.calls).toHaveLength(0);
  });

  it('serves a stale disk copy when the refresh fails', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const { service, fake } = setup({ [REUSABLES_CATALOG_URL]: bytesResponse('down', { status: 500 }) }, { cacheDir });
    expect(names(await service.search({}))).toEqual(CATALOG_NAMES);
    await service.search({});
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(1);
  });

  it('serves the stale in-memory copy after a failed refresh and retries after five minutes', async () => {
    const routes = defaultRoutes();
    const { service, fake, time } = setup(routes);
    await service.search({});
    routes[REUSABLES_CATALOG_URL] = bytesResponse('down', { status: 500 });
    const failedAt = START_MS + CATALOG_TTL_MS;
    time.set(failedAt);
    expect(names(await service.search({}))).toEqual(CATALOG_NAMES);
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(2);
    time.set(failedAt + REFRESH_RETRY_MS - 1);
    await service.search({});
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(2);
    time.set(failedAt + REFRESH_RETRY_MS);
    await service.search({});
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(3);
  });

  it('ignores and replaces a corrupt disk copy', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, '{not json', START_MS);
    const { service, fake } = setup(defaultRoutes(), { cacheDir });
    expect(names(await service.search({}))).toEqual(CATALOG_NAMES);
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(1);
    expect(readFileSync(join(cacheDir, 'nativewind.json'), 'utf8')).toBe(CATALOG_JSON);
  });

  it('still answers when the cache folder cannot be written', async () => {
    const blocker = join(tempDir(), 'a-file');
    writeFileSync(blocker, 'not a folder');
    const { service } = setup(defaultRoutes(), { cacheDir: join(blocker, 'cache') });
    expect(names(await service.search({}))).toEqual(CATALOG_NAMES);
  });

  const declaredTooLarge = () =>
    new Response(CATALOG_JSON, { headers: { 'content-length': String(MAX_CATALOG_BYTES + 1) } });
  const half = new Uint8Array(MAX_CATALOG_BYTES / 2 + 1);

  it.each<[string, Route, ReusablesError['code'], string]>([
    ['a network failure', new TypeError('fetch failed'), 'network', 'Could not reach React Native Reusables'],
    ['HTTP 500', bytesResponse('down', { status: 500 }), 'network', 'React Native Reusables request failed (HTTP 500)'],
    ['HTTP 404', bytesResponse('gone', { status: 404 }), 'network', 'React Native Reusables request failed (HTTP 404)'],
    [
      'a broken stream',
      streamResponse([new TextEncoder().encode('{"items":[')], true),
      'network',
      'The connection to React Native Reusables broke before the download finished',
    ],
    ['non-JSON', bytesResponse('<html>'), 'invalid', 'React Native Reusables returned a catalog that is not valid JSON'],
    ['an array', bytesResponse('[]'), 'invalid', CATALOG_FORMAT],
    ['a missing items key', bytesResponse('{}'), 'invalid', CATALOG_FORMAT],
    ['zero usable items', bytesResponse(catalogOf(CLERK_SIGN_IN, ICON)), 'invalid', NO_COMPONENTS],
    ['a declared size over 512 KB', declaredTooLarge, 'invalid', 'React Native Reusables sent a file larger than its size limit'],
    ['a streamed size over 512 KB', streamResponse([half, half]), 'invalid', 'React Native Reusables sent a file larger than its size limit'],
  ])('rejects a catalog with %s', async (_label, route, code, message) => {
    const { service } = setup({ [REUSABLES_CATALOG_URL]: route });
    const error = await rejection(service.search({}));
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
  });

  it('rejects a stalled catalog with a timeout and aborts the request', async () => {
    let seen: RequestInit['signal'];
    const stalled: Route = () => new Promise<Response>(() => {});
    const fake = fakeFetch({ [REUSABLES_CATALOG_URL]: stalled });
    const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal;
      return fake.fetchFn(input, init);
    }) as typeof fetch;
    const service = createReusablesService({ fetchFn, cacheDir: tempDir(), catalogTimeoutMs: STALL_TIMEOUT_MS });
    const error = await rejection(service.search({}));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe('React Native Reusables did not answer in time');
    expect(seen?.aborted).toBe(true);
  });
});

describe('createReusablesService reference', () => {
  it('returns the catalog fields, the main item source and the packages', async () => {
    const { service, fake } = setup();
    expect(await service.reference('button')).toStrictEqual({
      name: 'button',
      title: 'Button',
      kind: 'component',
      description: BUTTON.description,
      docsUrl: `${COMPONENT_DOCS}button`,
      source: BUTTON_SOURCE,
      dependencySources: [],
      packages: BUTTON.dependencies,
    });
    expect(fake.calls.map((call) => call.url)).toEqual([REUSABLES_CATALOG_URL, BUTTON_ITEM_URL]);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('takes the first file with a component type and non-empty content', async () => {
    const body = {
      name: 'button',
      type: 'registry:ui',
      title: 'Button',
      files: [
        { path: 'lib/utils.ts', content: 'export const helper = 1;\n', type: 'registry:lib' },
        { path: 'components/ui/empty.tsx', content: '  \n', type: 'registry:ui' },
        { path: 'components/ui/button.tsx', content: BUTTON_SOURCE, type: 'registry:ui' },
        { path: 'components/ui/later.tsx', content: 'export const later = 2;\n', type: 'registry:component' },
      ],
    };
    const { service } = setup({ ...defaultRoutes(), [BUTTON_ITEM_URL]: bytesResponse(JSON.stringify(body)) });
    expect((await service.reference('button')).source).toBe(BUTTON_SOURCE);
  });

  it('accepts a block item whose file has the registry:component type', async () => {
    const url = reusablesItemUrl('sign-in-form');
    const item = itemBody(SIGN_IN_FORM, '// Placeholder block source\n');
    const { service } = setup({ ...defaultRoutes(), [url]: bytesResponse(JSON.stringify(item)) });
    const reference = await service.reference('sign-in-form');
    expect(reference.kind).toBe('block');
    expect(reference.docsUrl).toBe(`${BLOCK_DOCS}sign-in-form`);
    expect(reference.source).toBe('// Placeholder block source\n');
  });

  it.each([
    ['an uppercase name', 'Button'],
    ['a parent path', '../x'],
    ['a double hyphen', 'a--b'],
    ['a name over the length limit', 'x'.repeat(MAX_NAME_CHARS + 1)],
    ['an empty name', ''],
    ['a leading space', ' button'],
    ['a trailing newline', 'button\n'],
  ])('rejects %s before any request', async (_label, name) => {
    const { service, fake } = setup();
    const error = await rejection(service.reference(name));
    expect(error.code).toBe('not-found');
    expect(error.message).toBe(UNKNOWN_COMPONENT);
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    ['a name missing from the catalog', 'calendar'],
    ['a hidden helper', 'icon'],
    ['a Clerk block', 'sign-in-form-clerk'],
  ])('rejects %s without fetching an item', async (_label, name) => {
    const { service, fake } = setup();
    const error = await rejection(service.reference(name));
    expect(error.code).toBe('not-found');
    expect(error.message).toBe(UNKNOWN_COMPONENT);
    expect(fake.calls.map((call) => call.url)).toEqual([REUSABLES_CATALOG_URL]);
  });

  const usableFile = { path: 'components/ui/button.tsx', content: BUTTON_SOURCE, type: 'registry:ui' };

  it.each<[string, string]>([
    ['non-JSON', '<html>'],
    ['an array', '[]'],
    ['a mismatched name', JSON.stringify(itemBody({ ...BUTTON, name: 'card' }, BUTTON_SOURCE))],
    ['a missing name', JSON.stringify({ title: 'Button', files: [usableFile] })],
    ['missing files', JSON.stringify({ name: 'button', title: 'Button' })],
    ['files that are not an array', JSON.stringify({ name: 'button', files: usableFile })],
    ['no files', JSON.stringify({ name: 'button', files: [] })],
    ['only a library file', JSON.stringify({ name: 'button', files: [{ ...usableFile, type: 'registry:lib' }] })],
    ['a prototype-named file type', JSON.stringify({ name: 'button', files: [{ ...usableFile, type: 'constructor' }] })],
    ['empty content', JSON.stringify({ name: 'button', files: [{ ...usableFile, content: '' }] })],
    ['whitespace content', JSON.stringify({ name: 'button', files: [{ ...usableFile, content: ' \n\t' }] })],
    ['non-string content', JSON.stringify({ name: 'button', files: [{ ...usableFile, content: 42 }] })],
    ['a file that is not an object', JSON.stringify({ name: 'button', files: [null, 'x'] })],
  ])('rejects an item with %s as invalid', async (_label, body) => {
    const { service } = setup({ ...defaultRoutes(), [BUTTON_ITEM_URL]: bytesResponse(body) });
    const error = await rejection(service.reference('button'));
    expect(error.code).toBe('invalid');
    expect(error.message).toBe(ITEM_FORMAT);
  });

  it.each<[string, Route, ReusablesError['code'], string]>([
    ['HTTP 500', bytesResponse('down', { status: 500 }), 'network', 'React Native Reusables request failed (HTTP 500)'],
    ['HTTP 404', bytesResponse('gone', { status: 404 }), 'network', 'React Native Reusables request failed (HTTP 404)'],
    ['a network failure', new TypeError('fetch failed'), 'network', 'Could not reach React Native Reusables'],
    [
      'a streamed size over 64 KB',
      streamResponse([new Uint8Array(MAX_ITEM_BYTES / 2 + 1), new Uint8Array(MAX_ITEM_BYTES / 2 + 1)]),
      'invalid',
      'React Native Reusables sent a file larger than its size limit',
    ],
  ])('rejects a main item with %s', async (_label, route, code, message) => {
    const { service } = setup({ ...defaultRoutes(), [BUTTON_ITEM_URL]: route });
    const error = await rejection(service.reference('button'));
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
  });

  it('rejects a stalled main item with a timeout after the item timeout', async () => {
    const stalled: Route = () => new Promise<Response>(() => {});
    const { service } = setup({ ...defaultRoutes(), [BUTTON_ITEM_URL]: stalled }, { itemTimeoutMs: STALL_TIMEOUT_MS });
    const error = await rejection(service.reference('button'));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe('React Native Reusables did not answer in time');
  });

  it('rejects with the catalog error when there is no catalog', async () => {
    const { service, fake } = setup({ [REUSABLES_CATALOG_URL]: bytesResponse('down', { status: 503 }) });
    const error = await rejection(service.reference('button'));
    expect(error.code).toBe('network');
    expect(error.message).toBe('React Native Reusables request failed (HTTP 503)');
    expect(fake.count(BUTTON_ITEM_URL)).toBe(0);
  });
});

const NO_ANSWER = 'React Native Reusables did not answer in time';
const BUDGET_MS = 200;
const OLD_SOURCE = '// Placeholder source from an older download\n';
const HELPERS = ['text', 'icon', 'native-only-animated-view'];

// Synthetic block listing helpers, a repeat and more than three eligible dependencies.
const LOGIN_FORM = {
  name: 'login-form',
  type: 'registry:component',
  title: 'Login Form',
  description: 'Placeholder: a block with many dependencies.',
  registryDependencies: [
    `${REGISTRY_URL}icon.json`,
    `${REGISTRY_URL}button.json`,
    'text',
    `${REGISTRY_URL}card.json`,
    'native-only-animated-view',
    'input',
    'switch',
    'button',
  ],
  dependencies: ['@rn-primitives/slot'],
  files: registryFile('login-form', 'registry:component'),
};
const ITEM_NAMES = ['button', 'card', 'input', 'switch', 'text', 'sign-in-form', 'login-form'];

function sourceOf(name: string): string {
  return `// Placeholder ${name} source written for Swipe tests\n`;
}

function itemJson(name: string, source = sourceOf(name)): string {
  return JSON.stringify(itemBody({ name, type: 'registry:ui', title: name }, source));
}

function dependency(name: string) {
  return { name, source: sourceOf(name) };
}

function referenceRoutes(overrides: Record<string, Route> = {}): Record<string, Route> {
  const routes: Record<string, Route> = { [REUSABLES_CATALOG_URL]: bytesResponse(catalogOf(...CATALOG.items, LOGIN_FORM)) };
  for (const name of ITEM_NAMES) routes[reusablesItemUrl(name)] = bytesResponse(itemJson(name));
  return { ...routes, ...overrides };
}

function itemPath(cacheDir: string, name: string): string {
  return join(cacheDir, 'items', `${name}.json`);
}

function writeDiskItem(cacheDir: string, name: string, body: string, mtimeMs: number): void {
  const path = itemPath(cacheDir, name);
  mkdirSync(join(cacheDir, 'items'), { recursive: true });
  writeFileSync(path, body);
  utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

// Never answers, but rejects once its request is aborted so no timer outlives the test.
function stalledUntilAbort(seen: RequestInit['signal'][] = []): Route {
  return (init) =>
    new Promise<Response>((_resolve, reject) => {
      seen.push(init?.signal);
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
}

describe('pickDependencies', () => {
  it.each<[string, string[], string[]]>([
    ['nothing', [], []],
    ['only helpers', HELPERS, []],
    ['helpers mixed in', ['icon', 'button', 'text', 'card', 'native-only-animated-view'], ['button', 'card']],
    ['repeats', ['card', 'button', 'card'], ['card', 'button']],
    ['more than three', ['button', 'card', 'input', 'switch'], ['button', 'card', 'input']],
    ['helpers before the cap', ['text', 'button', 'icon', 'card', 'input', 'switch'], ['button', 'card', 'input']],
    ['unsafe names', ['../x', 'Button', 'a--b', 'card'], ['card']],
  ])('picks the right names from %s', (_label, input, expected) => {
    expect(pickDependencies(input)).toEqual(expected);
  });
});

describe('createReusablesService reference dependencies', () => {
  it('returns the main source and up to three dependency sources in listed order', async () => {
    const { service, fake } = setup(referenceRoutes());
    expect(await service.reference('sign-in-form')).toStrictEqual({
      name: 'sign-in-form',
      title: 'Sign In Form',
      kind: 'block',
      description: SIGN_IN_FORM.description,
      docsUrl: `${BLOCK_DOCS}sign-in-form`,
      source: sourceOf('sign-in-form'),
      dependencySources: ['button', 'card', 'input'].map(dependency),
      packages: [],
    });
    const expected = [REUSABLES_CATALOG_URL, ...['button', 'card', 'input', 'sign-in-form'].map(reusablesItemUrl)];
    expect(fake.calls.map((call) => call.url).sort()).toEqual(expected.sort());
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('requests only the first three eligible dependencies, once each', async () => {
    const { service, fake } = setup(referenceRoutes());
    const reference = await service.reference('login-form');
    expect(reference.dependencySources).toStrictEqual(['button', 'card', 'input'].map(dependency));
    expect(reference.packages).toEqual(['@rn-primitives/slot']);
    for (const name of ['button', 'card', 'input']) expect(fake.count(reusablesItemUrl(name))).toBe(1);
    for (const name of ['switch', ...HELPERS]) expect(fake.count(reusablesItemUrl(name))).toBe(0);
  });

  it.each<[string, Route]>([
    ['HTTP 404', bytesResponse('gone', { status: 404 })],
    ['HTTP 500', bytesResponse('down', { status: 500 })],
    ['a network failure', new TypeError('fetch failed')],
    ['a streamed size over 64 KB', streamResponse([new Uint8Array(MAX_ITEM_BYTES / 2 + 1), new Uint8Array(MAX_ITEM_BYTES / 2 + 1)])],
    ['non-JSON', bytesResponse('<html>')],
    ['a mismatched name', bytesResponse(itemJson('button'))],
  ])('omits a dependency whose item fails with %s', async (_label, route) => {
    const routes = referenceRoutes({ [reusablesItemUrl('card')]: route });
    const { service, fake } = setup(routes);
    const reference = await service.reference('login-form');
    expect(reference.source).toBe(sourceOf('login-form'));
    expect(reference.dependencySources).toStrictEqual(['button', 'input'].map(dependency));
    expect(fake.count(reusablesItemUrl('switch'))).toBe(0);
  });

  it('omits a dependency whose item stalls past the item timeout', async () => {
    const routes = referenceRoutes({ [reusablesItemUrl('card')]: stalledUntilAbort() });
    const { service, fake, cacheDir } = setup(routes, { itemTimeoutMs: BUDGET_MS });
    jest.useFakeTimers();
    const pending = service.reference('login-form');
    await untilDownloaded(itemPath(cacheDir, 'button'), itemPath(cacheDir, 'input'));
    jest.advanceTimersByTime(BUDGET_MS);
    const reference = await pending;
    expect(reference.source).toBe(sourceOf('login-form'));
    expect(reference.dependencySources).toStrictEqual(['button', 'input'].map(dependency));
    expect(fake.count(reusablesItemUrl('switch'))).toBe(0);
  });

  it('resolves from a stale disk catalog when the refresh fails', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, catalogOf(...CATALOG.items, LOGIN_FORM), START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const routes = referenceRoutes({ [REUSABLES_CATALOG_URL]: bytesResponse('down', { status: 503 }) });
    const { service, fake } = setup(routes, { cacheDir });
    const reference = await service.reference('sign-in-form');
    expect(reference.source).toBe(sourceOf('sign-in-form'));
    expect(reference.dependencySources).toStrictEqual(['button', 'card', 'input'].map(dependency));
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(1);
  });
});

describe('createReusablesService item cache', () => {
  it('writes items/<name>.json and a new service answers from disk without a request', async () => {
    const { service, cacheDir } = setup(referenceRoutes());
    const first = await service.reference('sign-in-form');
    for (const name of ['sign-in-form', 'button', 'card', 'input']) {
      expect(readFileSync(itemPath(cacheDir, name), 'utf8')).toBe(itemJson(name));
      expect(Math.round(statSync(itemPath(cacheDir, name)).mtimeMs)).toBe(START_MS);
    }

    const offline = fakeFetch({});
    const time = clock(START_MS + CATALOG_TTL_MS - MINUTE_MS);
    const next = createReusablesService({ fetchFn: offline.fetchFn, now: time.now, cacheDir });
    expect(await next.reference('sign-in-form')).toStrictEqual(first);
    expect(offline.calls).toHaveLength(0);
  });

  it.each([
    ['just inside the TTL', START_MS - CATALOG_TTL_MS + MINUTE_MS, OLD_SOURCE, 0],
    ['at the TTL', START_MS - CATALOG_TTL_MS, sourceOf('button'), 1],
  ])('uses a cached item %s only while it is fresh', async (_label, mtimeMs, expected, requests) => {
    const cacheDir = tempDir();
    writeDiskItem(cacheDir, 'button', itemJson('button', OLD_SOURCE), mtimeMs);
    const { service, fake } = setup(referenceRoutes(), { cacheDir });
    expect((await service.reference('button')).source).toBe(expected);
    expect(fake.count(reusablesItemUrl('button'))).toBe(requests);
  });

  it('replaces an expired item with the new download', async () => {
    const cacheDir = tempDir();
    writeDiskItem(cacheDir, 'button', itemJson('button', OLD_SOURCE), START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const { service } = setup(referenceRoutes(), { cacheDir });
    await service.reference('button');
    expect(readFileSync(itemPath(cacheDir, 'button'), 'utf8')).toBe(itemJson('button'));
    expect(Math.round(statSync(itemPath(cacheDir, 'button')).mtimeMs)).toBe(START_MS);
  });

  it('serves the stale cached item when the refetch fails', async () => {
    const cacheDir = tempDir();
    writeDiskItem(cacheDir, 'button', itemJson('button', OLD_SOURCE), START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const routes = referenceRoutes({ [reusablesItemUrl('button')]: bytesResponse('down', { status: 500 }) });
    const { service, fake } = setup(routes, { cacheDir });
    expect((await service.reference('button')).source).toBe(OLD_SOURCE);
    expect(fake.count(reusablesItemUrl('button'))).toBe(1);
  });

  it.each([
    ['not JSON', '{not json'],
    ['an item with another name', itemJson('card')],
  ])('ignores and replaces a cached item that is %s', async (_label, body) => {
    const cacheDir = tempDir();
    writeDiskItem(cacheDir, 'button', body, START_MS);
    const { service, fake } = setup(referenceRoutes(), { cacheDir });
    expect((await service.reference('button')).source).toBe(sourceOf('button'));
    expect(fake.count(reusablesItemUrl('button'))).toBe(1);
    expect(readFileSync(itemPath(cacheDir, 'button'), 'utf8')).toBe(itemJson('button'));
  });

  it('rejects with the download error when the only cached copy is corrupt', async () => {
    const cacheDir = tempDir();
    writeDiskItem(cacheDir, 'button', '{not json', START_MS);
    const routes = referenceRoutes({ [reusablesItemUrl('button')]: bytesResponse('down', { status: 500 }) });
    const { service } = setup(routes, { cacheDir });
    const error = await rejection(service.reference('button'));
    expect(error.code).toBe('network');
    expect(error.message).toBe('React Native Reusables request failed (HTTP 500)');
  });
});

describe('createReusablesService reference budget', () => {
  it('aborts and omits a stalled dependency and returns the settled ones in time', async () => {
    const seen: RequestInit['signal'][] = [];
    const routes = referenceRoutes({ [reusablesItemUrl('card')]: stalledUntilAbort(seen) });
    const { service, cacheDir } = setup(routes, { resolveBudgetMs: BUDGET_MS });
    jest.useFakeTimers();
    const pending = service.reference('sign-in-form');
    await untilDownloaded(itemPath(cacheDir, 'button'), itemPath(cacheDir, 'input'));
    jest.advanceTimersByTime(BUDGET_MS);
    const reference = await pending;
    expect(reference.source).toBe(sourceOf('sign-in-form'));
    expect(reference.dependencySources).toStrictEqual(['button', 'input'].map(dependency));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.aborted).toBe(true);
  });

  it('rejects with a timeout when the main item stalls and nothing is cached', async () => {
    const seen: RequestInit['signal'][] = [];
    const routes = referenceRoutes({ [reusablesItemUrl('sign-in-form')]: stalledUntilAbort(seen) });
    const { service, fake } = setup(routes, { resolveBudgetMs: BUDGET_MS });
    const error = await rejection(atTimeLimit(() => service.reference('sign-in-form'), () => seen.length === 1, BUDGET_MS));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe(NO_ANSWER);
    expect(seen[0]?.aborted).toBe(true);
    expect(fake.count(reusablesItemUrl('button'))).toBe(0);
  });

  it('returns the cached main item without dependencies when the main item stalls', async () => {
    const cacheDir = tempDir();
    writeDiskItem(cacheDir, 'sign-in-form', itemJson('sign-in-form', OLD_SOURCE), START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const seen: RequestInit['signal'][] = [];
    const routes = referenceRoutes({ [reusablesItemUrl('sign-in-form')]: stalledUntilAbort(seen) });
    const { service, fake } = setup(routes, { cacheDir, resolveBudgetMs: BUDGET_MS });
    const reference = await atTimeLimit(() => service.reference('sign-in-form'), () => seen.length === 1, BUDGET_MS);
    expect(reference).toStrictEqual({
      name: 'sign-in-form',
      title: 'Sign In Form',
      kind: 'block',
      description: SIGN_IN_FORM.description,
      docsUrl: `${BLOCK_DOCS}sign-in-form`,
      source: OLD_SOURCE,
      dependencySources: [],
      packages: [],
    });
    expect(fake.count(reusablesItemUrl('button'))).toBe(0);
  });

  it('answers from the stale disk catalog and cached item when the network stalls instead of failing', async () => {
    const cacheDir = tempDir();
    const stale = START_MS - CATALOG_TTL_MS - MINUTE_MS;
    writeDiskCatalog(cacheDir, catalogOf(...CATALOG.items, LOGIN_FORM), stale);
    writeDiskItem(cacheDir, 'sign-in-form', itemJson('sign-in-form', OLD_SOURCE), stale);
    const catalogRequests: RequestInit['signal'][] = [];
    const itemRequests: RequestInit['signal'][] = [];
    const routes: Record<string, Route> = { [REUSABLES_CATALOG_URL]: stalledUntilAbort(catalogRequests) };
    for (const name of ITEM_NAMES) routes[reusablesItemUrl(name)] = stalledUntilAbort(itemRequests);
    const { service, fake } = setup(routes, {
      cacheDir,
      catalogTimeoutMs: STALL_TIMEOUT_MS,
      itemTimeoutMs: STALL_TIMEOUT_MS,
      resolveBudgetMs: BUDGET_MS / 2,
    });
    jest.useFakeTimers();
    const pending = service.reference('sign-in-form');
    const started: Array<() => boolean> = [
      () => catalogRequests.length === 1,
      () => itemRequests.length === 1,
      () => itemRequests.length === ['sign-in-form', 'button', 'card', 'input'].length,
    ];
    for (const requested of started) {
      await until(requested);
      jest.advanceTimersByTime(STALL_TIMEOUT_MS);
    }
    const reference = await pending;
    expect(reference.source).toBe(OLD_SOURCE);
    expect(reference.title).toBe('Sign In Form');
    expect(reference.dependencySources).toStrictEqual([]);
    expect(fake.count(REUSABLES_CATALOG_URL)).toBe(1);
    expect(catalogRequests).toHaveLength(1);
    expect(catalogRequests[0]?.aborted).toBe(true);
    expect(fake.count(reusablesItemUrl('sign-in-form'))).toBe(1);
    expect(itemRequests.length).toBeGreaterThan(0);
    expect(itemRequests.every((signal) => signal?.aborted === true)).toBe(true);
  });
});
