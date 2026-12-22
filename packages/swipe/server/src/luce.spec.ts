import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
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
const TEXT_PLAIN = 'text/plain; charset=utf-8';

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

function writeDiskCatalog(cacheDir: string, body: string, mtimeMs: number): void {
  mkdirSync(cacheDir, { recursive: true });
  const path = join(cacheDir, 'llms.txt');
  writeFileSync(path, body);
  utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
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
    let seen: AbortSignal | undefined;
    const stalled: Route = () => new Promise<Response>(() => {});
    const fake = fakeFetch({ [LUCE_CATALOG_URL]: stalled });
    const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal ?? undefined;
      return fake.fetchFn(input, init);
    }) as typeof fetch;
    const service = createLuceService({ fetchFn, cacheDir: tempDir(), catalogTimeoutMs: STALL_TIMEOUT_MS });
    const error = await rejection(service.search({}));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe(NO_ANSWER);
    expect(seen?.aborted).toBe(true);
  });
});

describe('createLuceService reference', () => {
  it('returns the catalog fields for a known slug', async () => {
    const { service, fake } = setup();
    expect(await service.reference('stream-text')).toStrictEqual(STREAM_RECORD);
    expect(fake.calls.map((call) => call.url)).toEqual([LUCE_CATALOG_URL]);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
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

  it('rejects with the catalog error when there is no catalog', async () => {
    const { service } = setup({ [LUCE_CATALOG_URL]: textResponse('down', { status: 503 }) });
    const error = await rejection(service.reference('stream-text'));
    expect(error.code).toBe('network');
    expect(error.message).toBe('Luce request failed (HTTP 503)');
  });

  it('answers from a stale disk catalog when the refresh fails', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const { service } = setup({ [LUCE_CATALOG_URL]: textResponse('down', { status: 500 }) }, { cacheDir });
    expect(await service.reference('stream-text')).toStrictEqual(STREAM_RECORD);
  });
});
