import { afterEach, describe, expect, it, jest } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LUCE_CATALOG_URL,
  LuceError,
  createLuceService,
  luceCacheDir,
  luceDocsUrl,
  lucePromptUrl,
  parseLuceCatalog,
  searchLuceRecords,
  type LuceRecord,
  type LuceServiceOptions,
} from './luce';

const LUCE_BASE = 'https://luceui.dev/';
const MINUTE_MS = 60_000;
const CATALOG_TTL_MS = 24 * 60 * MINUTE_MS;
const REFRESH_RETRY_MS = 5 * MINUTE_MS;
const MAX_CATALOG_BYTES = 64 * 1024;
const START_MS = 1_700_000_000_000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const MAX_SLUG_CHARS = 40;
const MAX_NAME = 120;
const MAX_DESCRIPTION = 1000;
const STALL_TIMEOUT_MS = 20;
const SETTLE_TURNS = 20;
const MAX_PROMPT_BYTES = 32 * 1024;
const SHORT_BUDGET_MS = 200;
const SLOW_TIMEOUT_MS = 5_000;
const TEXT_PLAIN = 'text/plain; charset=utf-8';
const TEXT_HTML = 'text/html; charset=utf-8';
const TEXT_MARKDOWN = 'text/markdown; charset=utf-8';

const CATALOG_FORMAT = 'Luce returned a catalog in an unexpected format';
const NO_COMPONENTS = 'Luce returned a catalog with no readable components';
const WRONG_TYPE = 'Luce sent a file in an unexpected format';
const TOO_LARGE = 'Luce sent a file larger than its size limit';
const UNKNOWN_COMPONENT = 'Unknown Luce component';
const NO_ANSWER = 'Luce did not answer in time';

// Lines follow the shape of the live llms.txt. Names, slugs and descriptions are our own placeholders.
const STREAM_DESCRIPTION = 'Placeholder: reveals a reply a few characters at a time.';
const SHIMMER_DESCRIPTION = 'Placeholder: a soft light sweeps across a label while work runs.';

function line(name: string, slug: string, packageName = `@luce-ui/${slug}`, description?: string): string {
  const base = `- [${name}](/prompts/${slug}.md) (${packageName})`;
  return description === undefined ? base : `${base}: ${description}`;
}

const STREAM_LINE = line('StreamText', 'stream-text', undefined, STREAM_DESCRIPTION);
const SHIMMER_LINE = line('ShimmerText', 'shimmer-text', undefined, SHIMMER_DESCRIPTION);
const AVATAR_LINE = line('BotAvatar', 'bot-avatar');
const UNUSABLE_LINES = [
  line('Double Hyphen', 'a--b', undefined, 'Placeholder: a slug with a double hyphen.'),
  line('Too Long', 'x'.repeat(MAX_SLUG_CHARS + 1), undefined, 'Placeholder: a slug over the limit.'),
  line('Mismatch', 'mismatch', '@luce-ui/other', 'Placeholder: a package that names another slug.'),
  line('   ', 'blank-name', undefined, 'Placeholder: a name with nothing in it.'),
];
const MALFORMED_LINES = [
  'not a component line',
  '- [Bad Slug](/prompts/Bad Slug.md) (@luce-ui/Bad Slug): Placeholder: spaces and capitals.',
  '- [Wrong Path](/docs/wrong-path.md) (@luce-ui/wrong-path): Placeholder: not a prompt link.',
  '- [Other Scope](/prompts/other-scope.md) (@other/other-scope): Placeholder: another scope.',
];

const CATALOG = [
  '# Luce',
  '',
  '> Placeholder summary written for Swipe tests.',
  '',
  '## Docs',
  '',
  '- [Getting started](/docs/getting-started.md): Placeholder docs line.',
  line('Docs Only', 'docs-only', undefined, 'Placeholder: a component-shaped line outside the section.'),
  '',
  '## Components',
  '',
  STREAM_LINE,
  SHIMMER_LINE,
  ...MALFORMED_LINES,
  line('Second Copy', 'stream-text', undefined, 'Placeholder: a duplicate slug.'),
  ...UNUSABLE_LINES,
  AVATAR_LINE,
  '',
  '## Examples',
  '',
  line('After Section', 'after-section', undefined, 'Placeholder: a component-shaped line after the section.'),
  '',
].join('\n');
const CATALOG_SLUGS = ['stream-text', 'shimmer-text', 'bot-avatar'];

const STREAM_RECORD: LuceRecord = {
  slug: 'stream-text',
  name: 'StreamText',
  packageName: '@luce-ui/stream-text',
  description: STREAM_DESCRIPTION,
  docsUrl: `${LUCE_BASE}components/stream-text`,
};

type Route = ((init?: RequestInit) => Response | Promise<Response>) | Error;
type Call = { url: string; init?: RequestInit };

type TextInit = { status?: number; headers?: Record<string, string> };

function textResponse(body: Uint8Array | string, init: TextInit = {}): () => Response {
  return () => new Response(body, { status: init.status, headers: { 'content-type': TEXT_PLAIN, ...init.headers } });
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
      { headers: { 'content-type': TEXT_PLAIN } },
    );
}

function defaultRoutes(): Record<string, Route> {
  return { [LUCE_CATALOG_URL]: textResponse(CATALOG) };
}

function fakeFetch(routes: Record<string, Route>) {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes[url];
    if (route === undefined) return new Response('not found', { status: 404, headers: { 'content-type': TEXT_PLAIN } });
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
  const dir = mkdtempSync(join(tmpdir(), 'swipe-luce-'));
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

function setup(routes: Record<string, Route> = defaultRoutes(), options: LuceServiceOptions = {}) {
  const cacheDir = options.cacheDir ?? tempDir();
  const time = clock();
  const fake = fakeFetch(routes);
  const service = createLuceService({ fetchFn: fake.fetchFn, now: time.now, ...options, cacheDir });
  return { service, cacheDir, time, fake };
}

async function rejection(promise: Promise<unknown>): Promise<LuceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(LuceError);
    return error as LuceError;
  }
  throw new Error('expected a rejection');
}

function thrownBy(run: () => unknown): LuceError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(LuceError);
    return error as LuceError;
  }
  throw new Error('expected a throw');
}

function writeDiskFile(cacheDir: string, relative: string, body: string, mtimeMs: number): void {
  const path = join(cacheDir, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
  utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

function writeDiskCatalog(cacheDir: string, body: string, mtimeMs: number): void {
  writeDiskFile(cacheDir, 'llms.txt', body, mtimeMs);
}

function componentsOf(...lines: string[]): string {
  return ['# Luce', '', '## Components', '', ...lines, ''].join('\n');
}

function slugs(entries: readonly { slug: string }[]): string[] {
  return entries.map((entry) => entry.slug);
}

function record(overrides: Partial<LuceRecord> & { slug: string }): LuceRecord {
  return {
    name: 'Plain',
    packageName: `@luce-ui/${overrides.slug}`,
    description: '',
    docsUrl: luceDocsUrl(overrides.slug),
    ...overrides,
  };
}

describe('luceCacheDir', () => {
  const fallback = join(homedir(), '.swipe', 'luce');

  it.each([
    ['an override', { SWIPE_LUCE_CACHE_DIR: '/var/cache/luce' }, '/var/cache/luce'],
    ['nothing set', {}, fallback],
    ['an empty override', { SWIPE_LUCE_CACHE_DIR: '' }, fallback],
  ])('uses the right folder for %s', (_label, env, expected) => {
    expect(luceCacheDir(env)).toBe(expected);
  });
});

describe('Luce URLs', () => {
  it('points the catalog at llms.txt', () => {
    expect(LUCE_CATALOG_URL).toBe(`${LUCE_BASE}llms.txt`);
  });

  it('builds the prompt URL from the slug', () => {
    expect(lucePromptUrl('stream-text')).toBe(`${LUCE_BASE}prompts/stream-text.md`);
  });

  it('builds the docs URL from the slug', () => {
    expect(luceDocsUrl('stream-text')).toBe(`${LUCE_BASE}components/stream-text`);
  });
});

describe('parseLuceCatalog', () => {
  it('parses a real-shaped component line', () => {
    expect(parseLuceCatalog(componentsOf(STREAM_LINE))).toStrictEqual([STREAM_RECORD]);
  });

  it('keeps only usable lines under ## Components, in catalog order', () => {
    expect(slugs(parseLuceCatalog(CATALOG))).toEqual(CATALOG_SLUGS);
  });

  it('defaults a missing description to an empty string', () => {
    expect(parseLuceCatalog(componentsOf(AVATAR_LINE))).toStrictEqual([
      {
        slug: 'bot-avatar',
        name: 'BotAvatar',
        packageName: '@luce-ui/bot-avatar',
        description: '',
        docsUrl: `${LUCE_BASE}components/bot-avatar`,
      },
    ]);
  });

  it('accepts CRLF line endings', () => {
    const body = componentsOf(STREAM_LINE, SHIMMER_LINE).replace(/\n/g, '\r\n');
    expect(parseLuceCatalog(body)).toStrictEqual(parseLuceCatalog(componentsOf(STREAM_LINE, SHIMMER_LINE)));
  });

  it('accepts a slug of exactly the maximum length', () => {
    const slug = 'x'.repeat(MAX_SLUG_CHARS);
    expect(slugs(parseLuceCatalog(componentsOf(line('Longest', slug))))).toEqual([slug]);
  });

  it('keeps the first line for a duplicate slug', () => {
    const duplicate = line('Second Copy', 'stream-text', undefined, 'Placeholder: a duplicate slug.');
    expect(parseLuceCatalog(componentsOf(STREAM_LINE, duplicate)).map((entry) => entry.name)).toEqual(['StreamText']);
  });

  it.each([
    ['a double hyphen', UNUSABLE_LINES[0]!],
    ['a slug over the length limit', UNUSABLE_LINES[1]!],
    ['a package naming another slug', UNUSABLE_LINES[2]!],
    ['a blank name', UNUSABLE_LINES[3]!],
    ['spaces and capitals in the slug', MALFORMED_LINES[1]!],
    ['a link outside /prompts/', MALFORMED_LINES[2]!],
    ['another package scope', MALFORMED_LINES[3]!],
  ])('drops a line with %s', (_label, bad) => {
    expect(slugs(parseLuceCatalog(componentsOf(bad, SHIMMER_LINE)))).toEqual(['shimmer-text']);
  });

  it('collapses control characters and applies the text caps', () => {
    const name = `  Stream\u0000Text\tWith\t\tTabs ${'n'.repeat(MAX_NAME + 30)}`;
    const description = `Line one\u0007\rline two\u009f ${'d'.repeat(MAX_DESCRIPTION + 100)}`;
    const [parsed] = parseLuceCatalog(componentsOf(line(name, 'stream-text', undefined, description)));
    expect(parsed!.name).toBe(`Stream Text With Tabs ${'n'.repeat(MAX_NAME + 30)}`.slice(0, MAX_NAME));
    expect(parsed!.description).toBe(`Line one line two ${'d'.repeat(MAX_DESCRIPTION + 100)}`.slice(0, MAX_DESCRIPTION));
  });

  it.each([
    ['an empty body', '', CATALOG_FORMAT],
    ['no ## Components section', ['# Luce', '## Docs', STREAM_LINE].join('\n'), CATALOG_FORMAT],
    ['a section with no parseable lines', componentsOf(...MALFORMED_LINES), CATALOG_FORMAT],
    ['a section that is empty', componentsOf(), CATALOG_FORMAT],
    ['an HTML page', '<!doctype html><html><body>## Components</body></html>', CATALOG_FORMAT],
    ['a section whose lines are all unusable', componentsOf(...UNUSABLE_LINES), NO_COMPONENTS],
  ])('rejects %s', (_label, body, message) => {
    const error = thrownBy(() => parseLuceCatalog(body));
    expect(error.code).toBe('invalid');
    expect(error.message).toBe(message);
  });
});

describe('searchLuceRecords', () => {
  const RANKED = [
    record({ slug: 'unrelated', name: 'Unrelated' }),
    record({ slug: 'dots', name: 'Dots', description: 'Placeholder: dots with a soft glow behind them.' }),
    record({ slug: 'glow-bar', name: 'Bar' }),
    record({ slug: 'working-glow', name: 'WorkingGlow' }),
    record({ slug: 'glow-ring', name: 'GlowRing' }),
    record({ slug: 'glow', name: 'Glow' }),
  ];

  it('ranks exact name, name prefix, name, description, then every-word matches', () => {
    expect(slugs(searchLuceRecords(RANKED, { query: '  GLOW ' }))).toEqual([
      'glow',
      'glow-ring',
      'working-glow',
      'dots',
      'glow-bar',
    ]);
  });

  it('matches every word of a multi-word query across name, slug, package and description', () => {
    const records = [
      record({ slug: 'stream-only', name: 'Stream' }),
      record({ slug: 'typing', name: 'Typing', description: 'Placeholder: streams text as it arrives.' }),
      record({ slug: 'shimmer', name: 'Shimmer', description: 'Placeholder: a stream text effect.' }),
      record({ slug: 'stream-text', name: 'StreamText' }),
    ];
    expect(slugs(searchLuceRecords(records, { query: 'stream text' }))).toEqual(['shimmer', 'typing', 'stream-text']);
  });

  it('matches a package name', () => {
    const records = [record({ slug: 'bot-avatar', name: 'BotAvatar' }), record({ slug: 'input-bar', name: 'InputBar' })];
    expect(slugs(searchLuceRecords(records, { query: '@luce-ui/input-bar' }))).toEqual(['input-bar']);
  });

  it('breaks ties by catalog order', () => {
    const records = [record({ slug: 'zeta', name: 'Glow' }), record({ slug: 'alpha', name: 'Glow' })];
    expect(slugs(searchLuceRecords(records, { query: 'glow' }))).toEqual(['zeta', 'alpha']);
  });

  it('returns every record in catalog order for an empty query', () => {
    expect(slugs(searchLuceRecords(RANKED, { query: '  ' }))).toEqual(slugs(RANKED));
    expect(slugs(searchLuceRecords(RANKED, {}))).toEqual(slugs(RANKED));
  });

  const MANY = Array.from({ length: MAX_LIMIT + 6 }, (_, index) => record({ slug: `item-${index}` }));

  it.each([
    ['the default', undefined, DEFAULT_LIMIT],
    ['5', 5, 5],
    ['100', 100, MAX_LIMIT],
    ['0', 0, 1],
    ['3.9', 3.9, 3],
    ['NaN', Number.NaN, DEFAULT_LIMIT],
    ['Infinity', Number.POSITIVE_INFINITY, DEFAULT_LIMIT],
  ])('applies a limit of %s', (_label, limit, expected) => {
    expect(searchLuceRecords(MANY, { limit })).toHaveLength(expected);
  });
});

describe('createLuceService search', () => {
  it('touches neither disk nor network when constructed', () => {
    const cacheDir = join(tempDir(), 'not-yet');
    const fake = fakeFetch(defaultRoutes());
    createLuceService({ fetchFn: fake.fetchFn, cacheDir });
    expect(fake.calls).toHaveLength(0);
    expect(existsSync(cacheDir)).toBe(false);
  });

  it('downloads the catalog once and returns summaries', async () => {
    const { service, fake } = setup();
    const entries = await service.search({});
    expect(slugs(entries)).toEqual(CATALOG_SLUGS);
    expect(entries[0]).toStrictEqual(STREAM_RECORD);
    expect(fake.calls.map((call) => call.url)).toEqual([LUCE_CATALOG_URL]);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('passes the query and limit through', async () => {
    const { service } = setup();
    expect(slugs(await service.search({ query: 'text', limit: 1 }))).toEqual(['stream-text']);
  });

  it('keeps the catalog in memory until the TTL passes', async () => {
    const { service, fake, time } = setup();
    await service.search({});
    time.set(START_MS + CATALOG_TTL_MS - 1);
    await service.search({ query: 'stream' });
    expect(fake.count(LUCE_CATALOG_URL)).toBe(1);
    time.set(START_MS + CATALOG_TTL_MS);
    await service.search({ query: 'stream' });
    expect(fake.count(LUCE_CATALOG_URL)).toBe(2);
  });

  it('shares one catalog download between concurrent searches', async () => {
    const { service, fake } = setup();
    const [first, second] = await Promise.all([service.search({}), service.search({ query: 'avatar' })]);
    expect(slugs(first)).toEqual(CATALOG_SLUGS);
    expect(slugs(second)).toEqual(['bot-avatar']);
    expect(fake.count(LUCE_CATALOG_URL)).toBe(1);
  });

  it('writes llms.txt and a new service reads the fresh copy without downloading', async () => {
    const { service, cacheDir } = setup();
    await service.search({});
    const path = join(cacheDir, 'llms.txt');
    expect(readFileSync(path, 'utf8')).toBe(CATALOG);
    expect(Math.round(statSync(path).mtimeMs)).toBe(START_MS);

    const offline = fakeFetch({});
    const time = clock(START_MS + CATALOG_TTL_MS - MINUTE_MS);
    const next = createLuceService({ fetchFn: offline.fetchFn, now: time.now, cacheDir });
    expect(slugs(await next.search({ query: 'avatar' }))).toEqual(['bot-avatar']);
    expect(offline.calls).toHaveLength(0);
  });

  it('serves a stale disk copy when the refresh fails', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const { service, fake } = setup({ [LUCE_CATALOG_URL]: textResponse('down', { status: 500 }) }, { cacheDir });
    expect(slugs(await service.search({}))).toEqual(CATALOG_SLUGS);
    await service.search({});
    expect(fake.count(LUCE_CATALOG_URL)).toBe(1);
  });

  it('serves the stale in-memory copy after a failed refresh and retries after five minutes', async () => {
    const routes = defaultRoutes();
    const { service, fake, time } = setup(routes);
    await service.search({});
    routes[LUCE_CATALOG_URL] = textResponse('down', { status: 500 });
    const failedAt = START_MS + CATALOG_TTL_MS;
    time.set(failedAt);
    expect(slugs(await service.search({}))).toEqual(CATALOG_SLUGS);
    expect(fake.count(LUCE_CATALOG_URL)).toBe(2);
    time.set(failedAt + REFRESH_RETRY_MS - 1);
    await service.search({});
    expect(fake.count(LUCE_CATALOG_URL)).toBe(2);
    time.set(failedAt + REFRESH_RETRY_MS);
    await service.search({});
    expect(fake.count(LUCE_CATALOG_URL)).toBe(3);
  });

  it('ignores and replaces a corrupt disk copy', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, '<html>not a catalog</html>', START_MS);
    const { service, fake } = setup(defaultRoutes(), { cacheDir });
    expect(slugs(await service.search({}))).toEqual(CATALOG_SLUGS);
    expect(fake.count(LUCE_CATALOG_URL)).toBe(1);
    expect(readFileSync(join(cacheDir, 'llms.txt'), 'utf8')).toBe(CATALOG);
  });

  it('still answers when the cache folder cannot be written', async () => {
    const blocker = join(tempDir(), 'a-file');
    writeFileSync(blocker, 'not a folder');
    const { service } = setup(defaultRoutes(), { cacheDir: join(blocker, 'cache') });
    expect(slugs(await service.search({}))).toEqual(CATALOG_SLUGS);
  });

  const declaredTooLarge = textResponse(CATALOG, { headers: { 'content-length': String(MAX_CATALOG_BYTES + 1) } });
  const half = new Uint8Array(MAX_CATALOG_BYTES / 2 + 1);
  const html = () => new Response(CATALOG, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  const untyped = () => new Response(new TextEncoder().encode(CATALOG));

  it.each<[string, Route, LuceError['code'], string]>([
    ['a network failure', new TypeError('fetch failed'), 'network', 'Could not reach Luce'],
    ['HTTP 500', textResponse('down', { status: 500 }), 'network', 'Luce request failed (HTTP 500)'],
    ['HTTP 404', textResponse('gone', { status: 404 }), 'network', 'Luce request failed (HTTP 404)'],
    [
      'a broken stream',
      streamResponse([new TextEncoder().encode('## Components\n')], true),
      'network',
      'The connection to Luce broke before the download finished',
    ],
    ['a declared size over 64 KB', declaredTooLarge, 'invalid', TOO_LARGE],
    ['a streamed size over 64 KB', streamResponse([half, half]), 'invalid', TOO_LARGE],
    ['an HTML content type', html, 'invalid', WRONG_TYPE],
    ['no content type', untyped, 'invalid', WRONG_TYPE],
    ['no ## Components section', textResponse('# Luce\n\n## Docs\n'), 'invalid', CATALOG_FORMAT],
    ['zero usable lines', textResponse(componentsOf(...UNUSABLE_LINES)), 'invalid', NO_COMPONENTS],
  ])('rejects a catalog with %s', async (_label, route, code, message) => {
    const { service } = setup({ [LUCE_CATALOG_URL]: route });
    const error = await rejection(service.search({}));
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
  });

  it('rejects a stalled catalog with a timeout and aborts the request', async () => {
    let seen: RequestInit['signal'];
    const stalled: Route = () => new Promise<Response>(() => {});
    const fake = fakeFetch({ [LUCE_CATALOG_URL]: stalled });
    const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal;
      return fake.fetchFn(input, init);
    }) as typeof fetch;
    const service = createLuceService({ fetchFn, cacheDir: tempDir(), catalogTimeoutMs: STALL_TIMEOUT_MS });
    const error = await rejection(service.search({}));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe(NO_ANSWER);
    expect(seen?.aborted).toBe(true);
  });
});

const PROMPT_URL = `${LUCE_BASE}prompts/stream-text.md`;
const MOTION_URL = `${LUCE_BASE}motion.md`;
const PROMPT_PATH = join('prompts', 'stream-text.md');
const MOTION_PATH = 'motion.md';
// Synthetic stand-ins for a component prompt and motion.md. The surrounding whitespace must survive unchanged.
const PROMPT = '\n# StreamText\n\nPlaceholder prompt: show the reply a few characters at a time.\n\n';
const MOTION = '# Motion\n\nPlaceholder guidance: ease out over a short moment.\n';
const OLD_PROMPT = '# StreamText\n\nPlaceholder prompt from an earlier download.\n';
const OLD_MOTION = '# Motion\n\nPlaceholder guidance from an earlier download.\n';
const HTML_PAGE = '<!doctype html><html><body>Placeholder page fallback</body></html>';
const STALE_MS = START_MS - CATALOG_TTL_MS - MINUTE_MS;

const FULL_REFERENCE = { ...STREAM_RECORD, prompt: PROMPT, motion: MOTION };

function htmlPage(): Response {
  return new Response(HTML_PAGE, { headers: { 'content-type': TEXT_HTML } });
}

function assetRoutes(overrides: Record<string, Route> = {}): Record<string, Route> {
  return { ...defaultRoutes(), [PROMPT_URL]: textResponse(PROMPT), [MOTION_URL]: textResponse(MOTION), ...overrides };
}

// A request that never answers until its signal aborts or the test releases it.
function stalled() {
  let signal: RequestInit['signal'];
  let release = () => {};
  const route: Route = (init) =>
    new Promise<Response>((_resolve, reject) => {
      signal = init?.signal;
      release = () => reject(new TypeError('released'));
      signal?.addEventListener('abort', release, { once: true });
    });
  return { route, aborted: () => signal?.aborted === true, release: () => release() };
}

function sortedUrls(calls: readonly Call[]): string[] {
  return calls.map((call) => call.url).sort();
}

function cachedText(cacheDir: string, relative: string): string | null {
  const path = join(cacheDir, relative);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

describe('createLuceService reference', () => {
  it('resolves the catalog fields with the prompt and motion.md', async () => {
    const { service, fake } = setup(assetRoutes());
    expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
    expect(sortedUrls(fake.calls)).toEqual([LUCE_CATALOG_URL, MOTION_URL, PROMPT_URL]);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('returns the catalog fields alone when neither asset exists', async () => {
    const { service, fake } = setup();
    expect(await service.reference('stream-text')).toStrictEqual(STREAM_RECORD);
    expect(sortedUrls(fake.calls)).toEqual([LUCE_CATALOG_URL, MOTION_URL, PROMPT_URL]);
  });

  it.each([
    ['an uppercase slug', 'Bad'],
    ['a parent path', '../x'],
    ['a double hyphen', 'a--b'],
    ['a slug over the length limit', 'x'.repeat(MAX_SLUG_CHARS + 1)],
    ['an empty slug', ''],
    ['a leading space', ' stream'],
    ['a trailing newline', 'stream\n'],
  ])('rejects %s before any request', async (_label, slug) => {
    const { service, fake } = setup();
    const error = await rejection(service.reference(slug));
    expect(error.code).toBe('not-found');
    expect(error.message).toBe(UNKNOWN_COMPONENT);
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    ['a number', 42],
    ['null', null],
    ['an object', { slug: 'stream-text' }],
  ])('rejects %s as a slug before any request', async (_label, slug) => {
    const { service, fake } = setup();
    const error = await rejection(service.reference(slug as unknown as string));
    expect(error.code).toBe('not-found');
    expect(error.message).toBe(UNKNOWN_COMPONENT);
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    ['a slug missing from the catalog', 'magic-lasso'],
    ['a slug listed outside ## Components', 'docs-only'],
    ['an object prototype key', 'constructor'],
  ])('rejects %s after reading only the catalog', async (_label, slug) => {
    const { service, fake } = setup();
    const error = await rejection(service.reference(slug));
    expect(error.code).toBe('not-found');
    expect(error.message).toBe(UNKNOWN_COMPONENT);
    expect(fake.calls.map((call) => call.url)).toEqual([LUCE_CATALOG_URL]);
  });

  it('rejects with invalid when the catalog comes back as HTML', async () => {
    const html = () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
    const { service } = setup({ [LUCE_CATALOG_URL]: html });
    const error = await rejection(service.reference('stream-text'));
    expect(error.code).toBe('invalid');
    expect(error.message).toBe(WRONG_TYPE);
  });

  it.each<[string, Route, string]>([
    ['HTTP 503', textResponse('down', { status: 503 }), 'Luce request failed (HTTP 503)'],
    ['no network', new TypeError('fetch failed'), 'Could not reach Luce'],
  ])('rejects with the catalog error on %s when there is no cached catalog', async (_label, route, message) => {
    const { service } = setup(assetRoutes({ [LUCE_CATALOG_URL]: route }));
    const error = await rejection(service.reference('stream-text'));
    expect(error.code).toBe('network');
    expect(error.message).toBe(message);
  });

  it.each<[string, Route]>([
    ['HTTP 500', textResponse('down', { status: 500 })],
    ['HTTP 503', textResponse('down', { status: 503 })],
    ['no network', new TypeError('fetch failed')],
  ])('answers from a stale disk catalog when the refresh fails with %s', async (_label, route) => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG, STALE_MS);
    const { service } = setup(assetRoutes({ [LUCE_CATALOG_URL]: route }), { cacheDir });
    expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
  });

  describe('a missing asset', () => {
    const tooLarge = textResponse('p'.repeat(MAX_PROMPT_BYTES + 1));
    const cases: [string, Route][] = [
      ['HTTP 404', textResponse('gone', { status: 404 })],
      ['HTTP 500', textResponse('down', { status: 500 })],
      ['no network', new TypeError('fetch failed')],
      ['blank text', textResponse(' \n\t\n ')],
      ['an empty body', textResponse('')],
      ['a body over 32 KB', tooLarge],
      ['an HTML page fallback (HTTP 200 text/html)', htmlPage],
    ];

    it.each(cases)('omits only the prompt for %s and does not cache it', async (_label, route) => {
      const { service, cacheDir } = setup(assetRoutes({ [PROMPT_URL]: route }));
      expect(await service.reference('stream-text')).toStrictEqual({ ...STREAM_RECORD, motion: MOTION });
      expect(cachedText(cacheDir, PROMPT_PATH)).toBeNull();
    });

    it.each(cases)('omits only motion.md for %s and does not cache it', async (_label, route) => {
      const { service, cacheDir } = setup(assetRoutes({ [MOTION_URL]: route }));
      expect(await service.reference('stream-text')).toStrictEqual({ ...STREAM_RECORD, prompt: PROMPT });
      expect(cachedText(cacheDir, MOTION_PATH)).toBeNull();
    });

    it('keeps a prompt of exactly 32 KB', async () => {
      const prompt = 'p'.repeat(MAX_PROMPT_BYTES);
      const { service } = setup(assetRoutes({ [PROMPT_URL]: textResponse(prompt) }));
      expect((await service.reference('stream-text')).prompt).toBe(prompt);
    });

    it('never lets an HTML fallback into any field', async () => {
      const { service } = setup(assetRoutes({ [PROMPT_URL]: htmlPage, [MOTION_URL]: htmlPage }));
      const reference = await service.reference('stream-text');
      expect(reference).toStrictEqual(STREAM_RECORD);
      expect(JSON.stringify(reference)).not.toContain('<html');
    });
  });

  // The live site sends llms.txt as text/plain and every other .md file as text/markdown.
  describe('the live content types', () => {
    const markdown = (body: string) => textResponse(body, { headers: { 'content-type': TEXT_MARKDOWN } });
    const liveRoutes = (overrides: Record<string, Route> = {}) =>
      assetRoutes({ [PROMPT_URL]: markdown(PROMPT), [MOTION_URL]: markdown(MOTION), ...overrides });

    it('accepts a text/plain catalog with text/markdown assets and caches both assets', async () => {
      const { service, cacheDir } = setup(liveRoutes());
      expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(cachedText(cacheDir, PROMPT_PATH)).toBe(PROMPT);
      expect(cachedText(cacheDir, MOTION_PATH)).toBe(MOTION);
    });

    it.each<[string, string]>([
      ['the prompt', PROMPT_URL],
      ['motion.md', MOTION_URL],
    ])('omits %s when it comes back as text/html', async (_label, url) => {
      const { service } = setup(liveRoutes({ [url]: htmlPage }));
      const reference = await service.reference('stream-text');
      expect(JSON.stringify(reference)).not.toContain('<html');
      expect(reference).toStrictEqual(
        url === PROMPT_URL ? { ...STREAM_RECORD, motion: MOTION } : { ...STREAM_RECORD, prompt: PROMPT },
      );
    });
  });

  describe('the asset cache', () => {
    it('writes the prompt and motion.md and a new service answers offline with no request', async () => {
      const { service, cacheDir } = setup(assetRoutes());
      await service.reference('stream-text');
      expect(cachedText(cacheDir, PROMPT_PATH)).toBe(PROMPT);
      expect(cachedText(cacheDir, MOTION_PATH)).toBe(MOTION);
      expect(Math.round(statSync(join(cacheDir, PROMPT_PATH)).mtimeMs)).toBe(START_MS);

      const offline = fakeFetch({});
      const time = clock(START_MS + CATALOG_TTL_MS - MINUTE_MS);
      const next = createLuceService({ fetchFn: offline.fetchFn, now: time.now, cacheDir });
      expect(await next.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(offline.calls).toHaveLength(0);
    });

    it('does not download a cached asset again within the TTL', async () => {
      const { service, fake, time } = setup(assetRoutes());
      await service.reference('stream-text');
      time.set(START_MS + CATALOG_TTL_MS - 1);
      expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(fake.count(PROMPT_URL)).toBe(1);
      expect(fake.count(MOTION_URL)).toBe(1);
    });

    it('downloads a failed asset again on the next call', async () => {
      const routes = assetRoutes({ [PROMPT_URL]: textResponse('down', { status: 500 }) });
      const { service, fake, cacheDir } = setup(routes);
      expect(await service.reference('stream-text')).toStrictEqual({ ...STREAM_RECORD, motion: MOTION });
      routes[PROMPT_URL] = textResponse(PROMPT);
      expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(fake.count(PROMPT_URL)).toBe(2);
      expect(fake.count(MOTION_URL)).toBe(1);
      expect(cachedText(cacheDir, PROMPT_PATH)).toBe(PROMPT);
    });

    it('replaces a stale copy with a fresh download', async () => {
      const cacheDir = tempDir();
      writeDiskFile(cacheDir, PROMPT_PATH, OLD_PROMPT, STALE_MS);
      writeDiskFile(cacheDir, MOTION_PATH, OLD_MOTION, STALE_MS);
      const { service } = setup(assetRoutes(), { cacheDir });
      expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(cachedText(cacheDir, PROMPT_PATH)).toBe(PROMPT);
      expect(cachedText(cacheDir, MOTION_PATH)).toBe(MOTION);
    });

    it.each<[string, Route]>([
      ['no network', new TypeError('fetch failed')],
      ['HTTP 500', textResponse('down', { status: 500 })],
      ['blank text', textResponse('   \n')],
      ['an HTML page fallback', htmlPage],
    ])('keeps using a stale copy when the refetch fails with %s', async (_label, route) => {
      const cacheDir = tempDir();
      writeDiskFile(cacheDir, PROMPT_PATH, OLD_PROMPT, STALE_MS);
      writeDiskFile(cacheDir, MOTION_PATH, OLD_MOTION, STALE_MS);
      const { service, fake } = setup(assetRoutes({ [PROMPT_URL]: route, [MOTION_URL]: route }), { cacheDir });
      expect(await service.reference('stream-text')).toStrictEqual({
        ...STREAM_RECORD,
        prompt: OLD_PROMPT,
        motion: OLD_MOTION,
      });
      expect(fake.count(PROMPT_URL)).toBe(1);
      expect(fake.count(MOTION_URL)).toBe(1);
      expect(cachedText(cacheDir, PROMPT_PATH)).toBe(OLD_PROMPT);
    });

    it('ignores a blank cached copy and downloads the asset', async () => {
      const cacheDir = tempDir();
      writeDiskFile(cacheDir, PROMPT_PATH, '  \n', START_MS);
      const { service, fake } = setup(assetRoutes(), { cacheDir });
      expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(fake.count(PROMPT_URL)).toBe(1);
    });

    it('ignores a cached copy over 32 KB and downloads the asset', async () => {
      const cacheDir = tempDir();
      writeDiskFile(cacheDir, PROMPT_PATH, 'p'.repeat(MAX_PROMPT_BYTES + 1), START_MS);
      const { service, fake } = setup(assetRoutes(), { cacheDir });
      expect(await service.reference('stream-text')).toStrictEqual(FULL_REFERENCE);
      expect(fake.count(PROMPT_URL)).toBe(1);
    });
  });

  describe('time limits', () => {
    it('drops a stalled prompt after the asset timeout and aborts its request', async () => {
      const prompt = stalled();
      const { service, cacheDir } = setup(assetRoutes({ [PROMPT_URL]: prompt.route }), {
        assetTimeoutMs: STALL_TIMEOUT_MS,
      });
      jest.useFakeTimers();
      const reference = service.reference('stream-text');
      await untilDownloaded(join(cacheDir, MOTION_PATH));
      jest.advanceTimersByTime(STALL_TIMEOUT_MS);
      expect(await reference).toStrictEqual({ ...STREAM_RECORD, motion: MOTION });
      expect(prompt.aborted()).toBe(true);
      expect(cachedText(cacheDir, PROMPT_PATH)).toBeNull();
    });

    it('returns the settled asset when the budget runs out mid-download and aborts the stalled one', async () => {
      const prompt = stalled();
      const { service, cacheDir } = setup(assetRoutes({ [PROMPT_URL]: prompt.route }), {
        assetTimeoutMs: SLOW_TIMEOUT_MS,
        resolveBudgetMs: SHORT_BUDGET_MS,
      });
      jest.useFakeTimers();
      const reference = service.reference('stream-text');
      await untilDownloaded(join(cacheDir, MOTION_PATH));
      jest.advanceTimersByTime(SHORT_BUDGET_MS);
      expect(await reference).toStrictEqual({ ...STREAM_RECORD, motion: MOTION });
      expect(prompt.aborted()).toBe(true);
    });

    it('leaves the returned reference alone when an asset settles after the budget', async () => {
      const cacheDir = tempDir();
      writeDiskFile(cacheDir, PROMPT_PATH, OLD_PROMPT, STALE_MS);
      const prompt = stalled();
      const { service } = setup(assetRoutes({ [PROMPT_URL]: prompt.route }), {
        cacheDir,
        assetTimeoutMs: SLOW_TIMEOUT_MS,
        resolveBudgetMs: SHORT_BUDGET_MS,
      });
      jest.useFakeTimers();
      const pending = service.reference('stream-text');
      await untilDownloaded(join(cacheDir, MOTION_PATH));
      jest.advanceTimersByTime(SHORT_BUDGET_MS);
      const reference = await pending;
      await nextTurn();
      expect(prompt.aborted()).toBe(true);
      expect(reference).toStrictEqual({ ...STREAM_RECORD, motion: MOTION });
    });

    it('rejects with a timeout when the budget runs out before any catalog is read', async () => {
      const catalog = stalled();
      const { service, fake } = setup(assetRoutes({ [LUCE_CATALOG_URL]: catalog.route }), {
        catalogTimeoutMs: SLOW_TIMEOUT_MS,
        resolveBudgetMs: SHORT_BUDGET_MS,
      });
      const downloading = () => fake.count(LUCE_CATALOG_URL) === 1;
      const error = await rejection(atTimeLimit(() => service.reference('stream-text'), downloading, SHORT_BUDGET_MS));
      expect(error.code).toBe('timeout');
      expect(error.message).toBe(NO_ANSWER);
      catalog.release();
    });

    it('returns the catalog fields from the stale copy when the budget runs out during a refresh', async () => {
      const cacheDir = tempDir();
      writeDiskCatalog(cacheDir, CATALOG, STALE_MS);
      writeDiskFile(cacheDir, PROMPT_PATH, PROMPT, START_MS);
      const catalog = stalled();
      const { service, fake } = setup(assetRoutes({ [LUCE_CATALOG_URL]: catalog.route }), {
        cacheDir,
        catalogTimeoutMs: SLOW_TIMEOUT_MS,
        resolveBudgetMs: SHORT_BUDGET_MS,
      });
      const refreshing = () => fake.count(LUCE_CATALOG_URL) === 1;
      const reference = await atTimeLimit(() => service.reference('stream-text'), refreshing, SHORT_BUDGET_MS);
      expect(reference).toStrictEqual(STREAM_RECORD);
      catalog.release();
    });

    it('still rejects an unknown slug when the budget runs out during a refresh of a stale copy', async () => {
      const cacheDir = tempDir();
      writeDiskCatalog(cacheDir, CATALOG, STALE_MS);
      const catalog = stalled();
      const { service, fake } = setup(assetRoutes({ [LUCE_CATALOG_URL]: catalog.route }), {
        cacheDir,
        catalogTimeoutMs: SLOW_TIMEOUT_MS,
        resolveBudgetMs: SHORT_BUDGET_MS,
      });
      const refreshing = () => fake.count(LUCE_CATALOG_URL) === 1;
      const error = await rejection(atTimeLimit(() => service.reference('magic-lasso'), refreshing, SHORT_BUDGET_MS));
      expect(error.code).toBe('timeout');
      expect(error.message).toBe(NO_ANSWER);
      catalog.release();
    });

    it('answers from a stale disk catalog and a cached prompt within the budget when the refresh stalls', async () => {
      const cacheDir = tempDir();
      writeDiskCatalog(cacheDir, CATALOG, STALE_MS);
      writeDiskFile(cacheDir, PROMPT_PATH, PROMPT, START_MS);
      const catalog = stalled();
      const { service, fake } = setup(
        { [LUCE_CATALOG_URL]: catalog.route, [MOTION_URL]: new TypeError('fetch failed') },
        { cacheDir, catalogTimeoutMs: STALL_TIMEOUT_MS, resolveBudgetMs: SHORT_BUDGET_MS },
      );
      const refreshing = () => fake.count(LUCE_CATALOG_URL) === 1;
      const reference = await atTimeLimit(() => service.reference('stream-text'), refreshing, STALL_TIMEOUT_MS);
      expect(reference).toStrictEqual({ ...STREAM_RECORD, prompt: PROMPT });
      expect(catalog.aborted()).toBe(true);
      expect(sortedUrls(fake.calls)).toEqual([LUCE_CATALOG_URL, MOTION_URL]);
    });
  });
});
