import { afterEach, describe, expect, it, jest } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OPEN_UI_CATALOG_URL,
  OpenUiError,
  createOpenUiService,
  openUiCacheDir,
  openUiGuideUrl,
  openUiMediaUrl,
  openUiSourceUrl,
  parseOpenUiCatalog,
  searchOpenUiRecords,
  sniffImageType,
  type OpenUiRecord,
  type OpenUiServiceOptions,
} from './openUi';

const RAW_BASE = 'https://raw.githubusercontent.com/21ar/open-ui/main/';
const MINUTE_MS = 60_000;
const CATALOG_TTL_MS = 24 * 60 * MINUTE_MS;
const REFRESH_RETRY_MS = 5 * MINUTE_MS;
const MAX_CATALOG_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 512 * 1024;
const START_MS = 1_700_000_000_000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;
const STALL_TIMEOUT_MS = 20;
const SETTLE_TURNS = 20;

const PNG_1x1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==';
const PNG_BYTES = new Uint8Array(Buffer.from(PNG_1x1, 'base64'));
// SOI, a 16-byte APP0 segment, then SOF0 declaring height 2, width 3.
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  0xff, 0xd9,
]);
const GIF_BYTES = new Uint8Array(Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'));
const PNG_SIGNATURE_ONLY = PNG_BYTES.slice(0, 8);
const PNG_PREVIEW = { base64: Buffer.from(PNG_BYTES).toString('base64'), mimeType: 'image/png' };
const JPEG_PREVIEW = { base64: Buffer.from(JPEG_BYTES).toString('base64'), mimeType: 'image/jpeg' };

// Metadata (ids, titles, apps, categories, tags, media, Built With, Requires, Slug) is copied
// from the live catalog. Short Description, Long Description and Code are our own placeholders.
const GUMLET = 'https://video.gumlet.io/66b49d08225b7b88f78b7b44/';
const THINGS_DIR = 'by-app/Things 3/snippets/119-drag-plus-into-list-create-row-interaction';
const SNIPPET_119 = {
  id: '119',
  title: 'Drag Plus Into List Create Row',
  app: 'Things 3',
  Category: 'Productivity',
  Interaction: ['Drag', 'Grow', 'Shrink', 'Morph', 'Typing', 'Input', 'Tap', 'Button', 'Card', 'New', 'Spring Physics', 'Text', 'Slide', 'Reveal'],
  fields: {
    'Short Description': 'Placeholder: a plus button dragged into a list to add a row.',
    'Long Description': 'Placeholder long description.',
    Code: '// Placeholder Swift written for Swipe tests\nstruct DemoRow: View {}\n',
    'Built With': 'TimelineView, DragGesture, springs',
    Requires: 'iOS 17+',
    Slug: 'drag-plus-into-list-create-row-interaction',
  },
  media: [
    {
      url: `${GUMLET}6b1e2fa88ec7ec0faf83c511/thumbnail-1-0.png?time=2&width=160`,
      file: `${THINGS_DIR}/image-0.png`,
      bytes: 1058,
      sha256: '890e6b7da98feb5b6087cb273095bfcfa86de1f5e60bd1bf88eab158607560b7',
      quality: 'JPEG 160x179',
    },
    {
      url: `${GUMLET}6b1e2fa88ec7ec0faf83c511/thumbnail-1-0.png?width=800`,
      file: `${THINGS_DIR}/image-1.png`,
      bytes: 17048,
      sha256: '6ae596635777ad6d0cbd06d1185048b3d4a6ae25a3686fa6b3aee71536bc62e8',
      quality: 'PNG 800x896',
    },
    {
      url: `${GUMLET}6b1e2fa88ec7ec0faf83c511/main.mp4`,
      file: `${THINGS_DIR}/video.mp4`,
      bytes: 95082,
      sha256: '89f8604baceee2dafb65a0058f36794126dd8fe0b2015d0dae220e50c106704f',
      quality: { codec_name: 'h264', width: 1180, height: 1322, avg_frame_rate: '25/1', duration: '8.160000', bit_rate: '90615', nb_read_packets: '204' },
    },
  ],
  section: 'snippets',
  app_id: 'ouF8Vacho',
  app_inferred: false,
  cms_id: 'NIfCEhmlX',
  code_file: `${THINGS_DIR}/source.swift`,
  source_path: '/snippets/drag-plus-into-list-create-row-interaction',
  motion_tags: [],
  Impacts: null,
  Psychology: null,
};
const ALMA_DIR = 'by-app/Alma/snippets/056-score-ring-fill-count-animation';
const SNIPPET_056 = {
  id: '056',
  title: 'Score Ring Fill Count Animation',
  app: 'Alma',
  Category: 'Health & Fitness',
  Interaction: ['Progress', 'Card', 'Onboarding', 'Fade', 'Slide', 'Sequence', 'Stats', 'Stagger', 'Draw'],
  fields: {
    'Short Description': 'Placeholder: a ring that fills while a score counts up.',
    Code: '// Placeholder Swift for 056\n',
    'Built With': 'TimelineView',
    Requires: 'iOS 17+',
    Slug: 'score-ring-fill-count-animation',
  },
  media: [
    {
      url: `${GUMLET}6b12ce1ef7d67ad455031a87/thumbnail-1-0.png?width=160`,
      file: `${ALMA_DIR}/image-0.png`,
      bytes: 5878,
      sha256: 'ea2a47013963c002490c043ea33845aca8df79a5b718c023d71a0b17f63f9594',
      quality: 'PNG 160x161',
      original_url: `${GUMLET}6b12ce1ef7d67ad455031a87/thumbnail-1-0.png?time=2&width=160`,
      note: 'Source returned empty AVIF data at two seconds. Used the default timestamp.',
    },
    {
      url: `${GUMLET}6b12ce1ef7d67ad455031a87/thumbnail-1-0.png?width=800`,
      file: `${ALMA_DIR}/image-1.png`,
      bytes: 18488,
      sha256: 'c2a4c13bdd31c657c5fab762c9debaffa2fb55d1bf1ccacd9ddca1b12471a5a0',
      quality: 'PNG 472x476',
    },
    {
      url: `${GUMLET}6b12ce1ef7d67ad455031a87/main.mp4`,
      file: `${ALMA_DIR}/video.mp4`,
      bytes: 18028,
      sha256: '1aadcc1a55475e752dc278fdb4d70c8038f4216f0dfcee56e2f06dde93a1f086',
      quality: { codec_name: 'h264', width: 472, height: 476, avg_frame_rate: '60/1', duration: '1.850000', bit_rate: '70257', nb_read_packets: '111' },
    },
  ],
};
const APPLE_DIR = 'by-app/Apple/snippets/109-widget-size-carousel-swipe-interaction';
const SNIPPET_109 = {
  id: '109',
  title: 'Widget Size Carousel Swipe Interaction',
  app: 'Apple',
  Category: null,
  Interaction: ['Widget', 'Apple', 'Bottom Sheet', 'Swipe', 'Card', 'Slide', 'Carousel', 'Spring Physics', 'Graph'],
  fields: {
    'Short Description': 'Placeholder: a carousel of widget sizes moved by swiping.',
    Code: '// Placeholder Swift for 109\n',
    'Built With': 'DragGesture, springs',
    Requires: 'iOS 17+',
    Slug: 'widget-size-carousel-swipe-interaction',
  },
  media: [
    {
      url: `${GUMLET}6b1cdd443b70eba9568e7404/thumbnail-1-0.png?time=2&width=160`,
      file: `${APPLE_DIR}/image-0.png`,
      bytes: 3937,
      sha256: 'a9ec0d524d093475d34043573f1e052abe7a3fe149091cd9c7dc1446bdf411e0',
      quality: 'JPEG 160x126',
    },
    {
      url: `${GUMLET}6b1cdd443b70eba9568e7404/thumbnail-1-0.png?width=800`,
      file: `${APPLE_DIR}/image-1.png`,
      bytes: 55736,
      sha256: '6332526e04ad68c13d4ee8b37ba3c544d3a103f2a909b02af45dbe054400c3bd',
      quality: 'PNG 800x631',
    },
    {
      url: `${GUMLET}6b1cdd443b70eba9568e7404/main.mp4`,
      file: `${APPLE_DIR}/video.mp4`,
      bytes: 293647,
      sha256: '6a526632a6c46fb1cc1779e47d052030f4d2ee8ef10db0f3ecf6b221e6cc88f9',
      quality: { codec_name: 'h264', width: 1180, height: 930, avg_frame_rate: '25/1', duration: '8.760000', bit_rate: '265621', nb_read_packets: '219' },
    },
  ],
};
const APPLE_TV_DIR = 'by-app/Apple TV/snippets/025-plus-to-tick-button-animation';
const SNIPPET_025 = {
  id: '025',
  title: 'Plus to Tick Button Animation',
  app: 'Apple TV',
  Category: 'Entertainment',
  Interaction: ['Apple', 'Tap', 'Button', 'Icon', 'Morph', 'Spring Physics', 'Success State', 'Quick Actions', 'Checkmark'],
  fields: {
    'Short Description': 'Placeholder: a plus icon that morphs into a tick.',
    Code: '// Placeholder Swift for 025\n',
    'Built With': 'custom Shape, haptics',
    Requires: 'iOS 17+',
    Slug: 'plus-to-tick-button-animation',
  },
  media: [
    {
      url: `${GUMLET}6ad642e0e3f3cd8d1a457b94/thumbnail-1-0.png?time=2&width=160`,
      file: `${APPLE_TV_DIR}/image-0.png`,
      bytes: 1174,
      sha256: 'a7a1ace0dc90b0cb51412599e713179548921999db0576c67c103ca4fb48c665',
      quality: 'JPEG 160x30',
    },
    {
      url: `${GUMLET}6ad642e0e3f3cd8d1a457b94/thumbnail-1-0.png?width=800`,
      file: `${APPLE_TV_DIR}/image-1.png`,
      bytes: 12033,
      sha256: '6f4c38625a4154f0e5e281816bfebc2172a55dc643b3303108d375a9cae1bf7d',
      quality: 'PNG 800x151',
    },
    {
      url: `${GUMLET}6ad642e0e3f3cd8d1a457b94/main.mp4`,
      file: `${APPLE_TV_DIR}/video.mp4`,
      bytes: 19615,
      sha256: '0b436b175c633964186f3705242e9185bf5d0dd1ca24c72a1df93a870d13423a',
      quality: { codec_name: 'h264', width: 1102, height: 208, avg_frame_rate: '60/1', duration: '3.483333', bit_rate: '38967', nb_read_packets: '209' },
    },
  ],
};
const DUOLINGO_DIR = 'by-app/Duolingo/snippets/027-tactile-button-interaction';
// Our Code for 027 is deliberately empty, to cover a snippet without Swift source.
const SNIPPET_027 = {
  id: '027',
  title: 'Tactile Button Interaction',
  app: 'Duolingo',
  Category: 'Education',
  Interaction: ['Button', 'Mascot', 'Illustration', 'Tap', 'Get Started', 'Bottom Sheet', 'Spring Physics', 'Skeuomorphic', 'Gamification'],
  fields: {
    'Short Description': 'Placeholder: a chunky button that presses down when tapped.',
    Code: '',
    'Built With': 'haptics',
    Requires: 'iOS 17+',
    Slug: 'tactile-button-interaction',
  },
  media: [
    {
      url: `${GUMLET}6ad642e0aa4040a9352b9a38/thumbnail-1-0.png?time=2&width=160`,
      file: `${DUOLINGO_DIR}/image-0.png`,
      bytes: 1684,
      sha256: '0c43cce73be67478681836592a42604ec175f610cb2ec5b3d0e7e138336a3aea',
      quality: 'JPEG 160x65',
    },
    {
      url: `${GUMLET}6ad642e0aa4040a9352b9a38/thumbnail-1-0.png?width=800`,
      file: `${DUOLINGO_DIR}/image-1.png`,
      bytes: 12114,
      sha256: '95c070fa58f96aaa2c740a420b91b110dd2f2d4fdadcb3ad05ff7937b2e7ea2d',
      quality: 'PNG 800x324',
    },
    {
      url: `${GUMLET}6ad642e0aa4040a9352b9a38/main.mp4`,
      file: `${DUOLINGO_DIR}/video.mp4`,
      bytes: 30310,
      sha256: '3ef0809e170706249210aefad3298f6bffbe43280cbad5b4495b3eccc98e1574',
      quality: { codec_name: 'h264', width: 1180, height: 478, avg_frame_rate: '60/1', duration: '3.566667', bit_rate: '62106', nb_read_packets: '214' },
    },
  ],
};
const MALFORMED_ID = { id: '12a', title: 'Malformed Id', app: 'Nowhere', Category: 'Lists', Interaction: [] };
const BLANK_TITLE = { id: '030', title: '   ', app: 'Nowhere', Category: 'Lists', Interaction: [] };
const CATALOG = [SNIPPET_119, SNIPPET_056, SNIPPET_109, SNIPPET_025, SNIPPET_027, MALFORMED_ID, BLANK_TITLE];
const CATALOG_JSON = JSON.stringify(CATALOG);
const CATALOG_IDS = ['025', '027', '056', '109', '119'];

// Variants of real records, for shapes the live data does not happen to contain.
const SNIPPET_027_VIDEO_ONLY = { ...SNIPPET_027, media: SNIPPET_027.media.filter((entry) => entry.file.endsWith('.mp4')) };
const SNIPPET_119_POSTER_FIRST = { ...SNIPPET_119, media: [...SNIPPET_119.media].reverse() };
const { bytes: _unknownSize, ...ALMA_THUMB_UNSIZED } = SNIPPET_056.media[0]!;
const SNIPPET_056_PARTLY_SIZED = { ...SNIPPET_056, media: [SNIPPET_056.media[1]!, ALMA_THUMB_UNSIZED] };
const SNIPPET_109_ONE_UPPERCASE_IMAGE = {
  ...SNIPPET_109,
  media: [{ ...SNIPPET_109.media[0]!, file: `${APPLE_DIR}/image-0.PNG` }],
};

function catalogWith(variant: { id: string }): string {
  return JSON.stringify(CATALOG.map((entry) => (entry.id === variant.id ? variant : entry)));
}

const THUMB_119_URL = `${RAW_BASE}library/by-app/Things%203/snippets/119-drag-plus-into-list-create-row-interaction/image-0.png`;
const PREVIEW_056_URL = `${RAW_BASE}library/${ALMA_DIR}/image-0.png`;
const PREVIEW_109_URL = `${RAW_BASE}library/${APPLE_DIR}/image-0.png`;
const PREVIEW_025_URL = `${RAW_BASE}library/by-app/Apple%20TV/snippets/025-plus-to-tick-button-animation/image-0.png`;
const PREVIEW_027_URL = `${RAW_BASE}library/${DUOLINGO_DIR}/image-0.png`;

type Route = (() => Response | Promise<Response>) | Error;
type Call = { url: string; init?: RequestInit };

function bytesResponse(bytes: Uint8Array | string, init: ResponseInit = {}): () => Response {
  return () => new Response(bytes, init);
}

function defaultRoutes(): Record<string, Route> {
  return {
    [OPEN_UI_CATALOG_URL]: bytesResponse(CATALOG_JSON),
    [THUMB_119_URL]: bytesResponse(JPEG_BYTES, { headers: { 'content-type': 'image/png' } }),
    [PREVIEW_056_URL]: bytesResponse(PNG_BYTES, { headers: { 'content-type': 'application/octet-stream' } }),
    [PREVIEW_109_URL]: bytesResponse(JPEG_BYTES),
    [PREVIEW_025_URL]: bytesResponse(JPEG_BYTES),
    [PREVIEW_027_URL]: bytesResponse(JPEG_BYTES),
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
    return route();
  }) as typeof fetch;
  const urls = () => calls.map((call) => call.url);
  const count = (url: string) => calls.filter((call) => call.url === url).length;
  return { fetchFn, calls, urls, count };
}

function clock(start = START_MS) {
  let value = start;
  return { now: () => value, set: (next: number) => (value = next) };
}

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-openui-'));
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

function setup(routes: Record<string, Route> = defaultRoutes(), options: OpenUiServiceOptions = {}) {
  const cacheDir = options.cacheDir ?? tempDir();
  const time = clock();
  const fake = fakeFetch(routes);
  const service = createOpenUiService({ fetchFn: fake.fetchFn, now: time.now, ...options, cacheDir });
  return { service, cacheDir, time, fake };
}

async function rejection(promise: Promise<unknown>): Promise<OpenUiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(OpenUiError);
    return error as OpenUiError;
  }
  throw new Error('expected a rejection');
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
  const path = join(cacheDir, 'snippets.json');
  writeFileSync(path, body);
  utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

function record(overrides: Partial<OpenUiRecord> & { id: string }): OpenUiRecord {
  return { title: 'Plain', app: 'App', category: null, tags: [], description: '', swift: '', ...overrides };
}

describe('openUiCacheDir', () => {
  const fallback = join(homedir(), '.swipe', 'openui');

  it.each([
    ['an override', { SWIPE_OPENUI_CACHE_DIR: '/var/cache/openui' }, '/var/cache/openui'],
    ['nothing set', {}, fallback],
    ['an empty override', { SWIPE_OPENUI_CACHE_DIR: '' }, fallback],
  ])('uses the right folder for %s', (_label, env, expected) => {
    expect(openUiCacheDir(env)).toBe(expected);
  });
});

describe('Open UI URLs', () => {
  it('points the catalog at the raw library index', () => {
    expect(OPEN_UI_CATALOG_URL).toBe(`${RAW_BASE}library/index/snippets.json`);
  });

  it.each([
    ['by-app/Things 3/snippets/119-x/image-1.png', 'by-app/Things%203/snippets/119-x/image-1.png'],
    ['by-app/A&B #1?/café.png', 'by-app/A%26B%20%231%3F/caf%C3%A9.png'],
  ])('encodes each segment of %s', (file, encoded) => {
    expect(openUiMediaUrl(file)).toBe(`${RAW_BASE}library/${encoded}`);
  });

  it('builds the guide and attribution URLs from the id', () => {
    expect(openUiGuideUrl('119')).toBe(`${RAW_BASE}guides/snippets/119/DESIGN.md`);
    expect(openUiSourceUrl('119')).toBe('https://github.com/21ar/open-ui/blob/main/guides/snippets/119/DESIGN.md');
  });
});

describe('sniffImageType', () => {
  it.each([
    ['PNG', PNG_BYTES, 'image/png'],
    ['JPEG', JPEG_BYTES, 'image/jpeg'],
    ['GIF', GIF_BYTES, null],
    ['empty', new Uint8Array(), null],
  ])('reads %s bytes', (_label, bytes, expected) => {
    expect(sniffImageType(bytes)).toBe(expected as ReturnType<typeof sniffImageType>);
  });
});

describe('parseOpenUiCatalog', () => {
  it('parses a real-shaped record and ignores unknown keys and videos', () => {
    expect(parseOpenUiCatalog([SNIPPET_119])).toStrictEqual([
      {
        id: '119',
        title: 'Drag Plus Into List Create Row',
        app: 'Things 3',
        category: 'Productivity',
        tags: SNIPPET_119.Interaction,
        description: SNIPPET_119.fields['Short Description'],
        swift: SNIPPET_119.fields.Code,
        previewFile: `${THINGS_DIR}/image-0.png`,
        posterFile: `${THINGS_DIR}/image-1.png`,
      },
    ]);
  });

  it('ranks images by size rather than list order when every size is known', () => {
    const [parsed] = parseOpenUiCatalog([SNIPPET_119_POSTER_FIRST]);
    expect(parsed!.previewFile).toBe(`${THINGS_DIR}/image-0.png`);
    expect(parsed!.posterFile).toBe(`${THINGS_DIR}/image-1.png`);
  });

  it('keeps a null category', () => {
    expect(parseOpenUiCatalog([SNIPPET_109])[0]!.category).toBeNull();
  });

  it('keeps an empty Code and a record without images', () => {
    expect(parseOpenUiCatalog([SNIPPET_027_VIDEO_ONLY])).toStrictEqual([
      {
        id: '027',
        title: 'Tactile Button Interaction',
        app: 'Duolingo',
        category: 'Education',
        tags: SNIPPET_027.Interaction,
        description: SNIPPET_027.fields['Short Description'],
        swift: '',
      },
    ]);
  });

  it('picks images in list order when some sizes are missing', () => {
    const [parsed] = parseOpenUiCatalog([SNIPPET_056_PARTLY_SIZED]);
    expect(parsed!.previewFile).toBe(`${ALMA_DIR}/image-1.png`);
    expect(parsed!.posterFile).toBe(`${ALMA_DIR}/image-0.png`);
  });

  it('uses one image as both preview and poster, matching the extension case-insensitively', () => {
    const [parsed] = parseOpenUiCatalog([SNIPPET_109_ONE_UPPERCASE_IMAGE]);
    expect(parsed!.previewFile).toBe(`${APPLE_DIR}/image-0.PNG`);
    expect(parsed!.posterFile).toBe(`${APPLE_DIR}/image-0.PNG`);
  });

  it.each([
    ['a parent segment', '../escape.png'],
    ['a nested parent segment', 'by-app/../escape.png'],
    ['a leading slash', '/etc/escape.png'],
    ['an empty segment', 'by-app//escape.png'],
    ['a dot segment', './escape.png'],
    ['a backslash', 'by-app\\escape.png'],
    ['a control character', 'by-app/esc\u0001ape.png'],
    ['a GIF', 'by-app/escape.gif'],
    ['a non-string', 42],
  ])('ignores a media file with %s', (_label, file) => {
    const raw = { ...SNIPPET_025, media: [{ file, bytes: 1 }, { file: 'by-app/safe/image-1.png', bytes: 5 }] };
    const [parsed] = parseOpenUiCatalog([raw]);
    expect(parsed!.previewFile).toBe('by-app/safe/image-1.png');
    expect(parsed!.posterFile).toBe('by-app/safe/image-1.png');
  });

  it('collapses control characters and applies the text caps', () => {
    const tags = [...Array.from({ length: 34 }, (_, index) => `Tag ${index}`), 'Tag 0', 7, 'x'.repeat(70)];
    const raw = {
      ...SNIPPET_025,
      title: `  Pull\u0000\nDown\t\tSearch ${'t'.repeat(250)}`,
      app: 'a'.repeat(130),
      Category: `Nav\u0007igation ${'c'.repeat(130)}`,
      Interaction: ['x'.repeat(70), ...tags],
      fields: { 'Short Description': 'd'.repeat(1100), Code: SNIPPET_025.fields.Code },
    };
    const [parsed] = parseOpenUiCatalog([raw]);
    expect(parsed!.title).toBe(`Pull Down Search ${'t'.repeat(250)}`.slice(0, 200));
    expect(parsed!.app).toBe('a'.repeat(120));
    expect(parsed!.category).toBe(`Nav igation ${'c'.repeat(130)}`.slice(0, 120));
    expect(parsed!.description).toBe('d'.repeat(1000));
    expect(parsed!.tags).toHaveLength(30);
    expect(parsed!.tags[0]).toBe('x'.repeat(60));
    expect(parsed!.tags.slice(1, 4)).toEqual(['Tag 0', 'Tag 1', 'Tag 2']);
  });

  it('keeps the first record for a duplicate id', () => {
    const duplicate = { ...SNIPPET_119, title: 'Second Copy' };
    expect(parseOpenUiCatalog([SNIPPET_119, duplicate]).map((entry) => entry.title)).toEqual([SNIPPET_119.title]);
  });

  it('drops malformed records and keeps the readable ones', () => {
    expect(parseOpenUiCatalog(CATALOG).map((entry) => entry.id)).toEqual(['119', '056', '109', '025', '027']);
  });

  it.each([
    ['a non-array', {}, 'Open UI returned a catalog in an unexpected format'],
    ['an empty array', [], 'Open UI returned a catalog with no readable snippets'],
    ['only malformed records', [MALFORMED_ID, BLANK_TITLE, null, 'x'], 'Open UI returned a catalog with no readable snippets'],
  ])('rejects %s', (_label, body, message) => {
    let thrown: unknown;
    try {
      parseOpenUiCatalog(body);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OpenUiError);
    expect((thrown as OpenUiError).code).toBe('invalid');
    expect((thrown as OpenUiError).message).toBe(message);
  });
});

describe('searchOpenUiRecords', () => {
  const RANKED = [
    record({ id: '100', title: 'Unrelated', app: 'Nothing' }),
    record({ id: '400', title: 'Row', category: 'Drag and Drop' }),
    record({ id: '500', title: 'Row', tags: ['Long Drag'] }),
    record({ id: '600', title: 'Row', app: 'Dragster' }),
    record({ id: '700', title: 'Quick Drag Row' }),
    record({ id: '800', title: 'Drag Handle' }),
    record({ id: '900', title: 'Drag' }),
  ];

  it('ranks exact title, title prefix, title, app, tag, then category matches', () => {
    expect(searchOpenUiRecords(RANKED, { query: 'DRAG' }).map((entry) => entry.id)).toEqual([
      '900',
      '800',
      '700',
      '600',
      '500',
      '400',
    ]);
  });

  it('matches every word of a multi-word query after the phrase tiers', () => {
    const records = [
      record({ id: '001', title: 'Plus Into Row', app: 'Things 3' }),
      record({ id: '002', title: 'Plus Button' }),
      record({ id: '003', title: 'Create Plus Row' }),
      record({ id: '004', title: 'Plus', tags: ['Row'] }),
    ];
    expect(searchOpenUiRecords(records, { query: 'plus row' }).map((entry) => entry.id)).toEqual([
      '003',
      '001',
      '004',
    ]);
  });

  it('breaks ties by id', () => {
    const records = [record({ id: '020', title: 'Drag' }), record({ id: '010', title: 'Drag' })];
    expect(searchOpenUiRecords(records, { query: 'drag' }).map((entry) => entry.id)).toEqual(['010', '020']);
  });

  it('returns every record by id for an empty query', () => {
    expect(searchOpenUiRecords(RANKED, { query: '  ' }).map((entry) => entry.id)).toEqual([
      '100',
      '400',
      '500',
      '600',
      '700',
      '800',
      '900',
    ]);
  });

  it('filters by category case-insensitively and drops records without one', () => {
    const records = [
      record({ id: '001', category: 'Lists' }),
      record({ id: '002', category: 'Gestures' }),
      record({ id: '003', category: null }),
      record({ id: '004', category: 'lists' }),
    ];
    expect(searchOpenUiRecords(records, { category: 'LISTS' }).map((entry) => entry.id)).toEqual(['001', '004']);
  });

  const MANY = Array.from({ length: 40 }, (_, index) => record({ id: String(index).padStart(3, '0') }));

  it.each([
    ['the default', undefined, DEFAULT_LIMIT],
    ['5', 5, 5],
    ['100', 100, MAX_LIMIT],
    ['0', 0, 1],
    ['3.9', 3.9, 3],
    ['NaN', Number.NaN, DEFAULT_LIMIT],
  ])('applies a limit of %s', (_label, limit, expected) => {
    expect(searchOpenUiRecords(MANY, { limit })).toHaveLength(expected);
  });
});

describe('createOpenUiService search', () => {
  it('touches neither disk nor network when constructed', () => {
    const cacheDir = join(tempDir(), 'not-yet');
    const fake = fakeFetch(defaultRoutes());
    createOpenUiService({ fetchFn: fake.fetchFn, cacheDir });
    expect(fake.calls).toHaveLength(0);
    expect(existsSync(cacheDir)).toBe(false);
  });

  it('downloads the catalog and returns summaries with the smallest image as preview', async () => {
    const { service, fake } = setup();
    const entries = await service.search({});
    expect(entries.map((entry) => entry.id)).toEqual(CATALOG_IDS);
    expect(entries.find((entry) => entry.id === '119')).toStrictEqual({
      id: '119',
      title: 'Drag Plus Into List Create Row',
      app: 'Things 3',
      category: 'Productivity',
      tags: SNIPPET_119.Interaction,
      description: SNIPPET_119.fields['Short Description'],
      preview: JPEG_PREVIEW,
    });
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
    expect(fake.count(THUMB_119_URL)).toBe(1);
    expect(fake.urls().some((url) => url.endsWith('/image-1.png'))).toBe(false);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('accepts a PNG preview and leaves entries without images unpreviewed', async () => {
    const routes = defaultRoutes();
    routes[OPEN_UI_CATALOG_URL] = bytesResponse(catalogWith(SNIPPET_027_VIDEO_ONLY));
    const { service, fake } = setup(routes);
    const entries = await service.search({});
    expect(entries.find((entry) => entry.id === '056')!.preview).toEqual(PNG_PREVIEW);
    expect(entries.find((entry) => entry.id === '109')!.preview).toEqual(JPEG_PREVIEW);
    expect('preview' in entries.find((entry) => entry.id === '027')!).toBe(false);
    expect(fake.urls().some((url) => url.includes('/027-'))).toBe(false);
  });

  const oversized = new Uint8Array(MAX_PREVIEW_BYTES + 1);
  oversized.set(JPEG_BYTES);

  it.each<[string, Route | undefined]>([
    ['a 404', undefined],
    ['non-image bytes', bytesResponse(GIF_BYTES)],
    ['a broken header', bytesResponse(PNG_SIGNATURE_ONLY)],
    ['a file over 512 KB', streamResponse([oversized])],
    ['a network failure', new TypeError('fetch failed')],
  ])('omits the preview but still answers on %s', async (_label, route) => {
    const routes = defaultRoutes();
    if (route === undefined) delete routes[THUMB_119_URL];
    else routes[THUMB_119_URL] = route;
    const { service } = setup(routes);
    const entries = await service.search({});
    expect(entries.map((entry) => entry.id)).toEqual(CATALOG_IDS);
    expect('preview' in entries.find((entry) => entry.id === '119')!).toBe(false);
    expect(entries.find((entry) => entry.id === '056')!.preview).toEqual(PNG_PREVIEW);
  });

  it('keeps the catalog in memory until the TTL passes', async () => {
    const { service, fake, time } = setup();
    await service.search({});
    time.set(START_MS + CATALOG_TTL_MS - 1);
    await service.search({ query: 'drag' });
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
    time.set(START_MS + CATALOG_TTL_MS);
    await service.search({ query: 'drag' });
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(2);
  });

  it('shares one catalog download between concurrent searches', async () => {
    const { service, fake } = setup();
    const [first, second] = await Promise.all([service.search({}), service.search({ query: 'drag' })]);
    expect(first.map((entry) => entry.id)).toEqual(CATALOG_IDS);
    expect(second.map((entry) => entry.id)).toEqual(['119']);
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
  });

  it('writes snippets.json and a new service reads the fresh copy without downloading', async () => {
    const { service, cacheDir } = setup();
    await service.search({});
    const path = join(cacheDir, 'snippets.json');
    expect(readFileSync(path, 'utf8')).toBe(CATALOG_JSON);
    expect(Math.round(statSync(path).mtimeMs)).toBe(START_MS);

    const offline = fakeFetch({});
    const time = clock(START_MS + CATALOG_TTL_MS - MINUTE_MS);
    const next = createOpenUiService({ fetchFn: offline.fetchFn, now: time.now, cacheDir });
    expect((await next.search({ query: 'drag' })).map((entry) => entry.id)).toEqual(['119']);
    expect(offline.count(OPEN_UI_CATALOG_URL)).toBe(0);
  });

  it('serves a stale disk copy when the refresh fails', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const routes = defaultRoutes();
    routes[OPEN_UI_CATALOG_URL] = bytesResponse('down', { status: 500 });
    const { service, fake } = setup(routes, { cacheDir });
    expect((await service.search({})).map((entry) => entry.id)).toEqual(CATALOG_IDS);
    await service.search({});
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
  });

  it('serves the stale in-memory copy after a failed refresh and retries after five minutes', async () => {
    const routes = defaultRoutes();
    const { service, fake, time } = setup(routes);
    await service.search({});
    routes[OPEN_UI_CATALOG_URL] = bytesResponse('down', { status: 500 });
    const failedAt = START_MS + CATALOG_TTL_MS;
    time.set(failedAt);
    expect((await service.search({})).map((entry) => entry.id)).toEqual(CATALOG_IDS);
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(2);
    time.set(failedAt + REFRESH_RETRY_MS - 1);
    await service.search({});
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(2);
    time.set(failedAt + REFRESH_RETRY_MS);
    await service.search({});
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(3);
  });

  it('ignores and replaces a corrupt disk copy', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, '{not json', START_MS);
    const { service, fake } = setup(defaultRoutes(), { cacheDir });
    expect((await service.search({})).map((entry) => entry.id)).toEqual(CATALOG_IDS);
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
    expect(readFileSync(join(cacheDir, 'snippets.json'), 'utf8')).toBe(CATALOG_JSON);
  });

  it('still answers when the cache folder cannot be written', async () => {
    const blocker = join(tempDir(), 'a-file');
    writeFileSync(blocker, 'not a folder');
    const { service } = setup(defaultRoutes(), { cacheDir: join(blocker, 'cache') });
    const entries = await service.search({});
    expect(entries.map((entry) => entry.id)).toEqual(CATALOG_IDS);
    expect(entries.find((entry) => entry.id === '119')!.preview).toEqual(JPEG_PREVIEW);
  });

  const declaredTooLarge = () =>
    new Response('[]', { headers: { 'content-length': String(MAX_CATALOG_BYTES + 1) } });
  const half = new Uint8Array(MAX_CATALOG_BYTES / 2 + 1);

  it.each<[string, Route, string, string]>([
    ['a network failure', new TypeError('fetch failed'), 'network', 'Could not reach Open UI'],
    ['HTTP 500', bytesResponse('down', { status: 500 }), 'network', 'Open UI request failed (HTTP 500)'],
    ['HTTP 404', bytesResponse('gone', { status: 404 }), 'network', 'Open UI request failed (HTTP 404)'],
    [
      'a broken stream',
      streamResponse([new TextEncoder().encode('[{')], true),
      'network',
      'The connection to Open UI broke before the download finished',
    ],
    ['non-JSON', bytesResponse('<html>'), 'invalid', 'Open UI returned a catalog that is not valid JSON'],
    ['an object', bytesResponse('{}'), 'invalid', 'Open UI returned a catalog in an unexpected format'],
    ['an empty array', bytesResponse('[]'), 'invalid', 'Open UI returned a catalog with no readable snippets'],
    ['a declared size over 16 MB', declaredTooLarge, 'invalid', 'Open UI sent a file larger than its size limit'],
    ['a streamed size over 16 MB', streamResponse([half, half]), 'invalid', 'Open UI sent a file larger than its size limit'],
  ])('rejects a catalog with %s', async (_label, route, code, message) => {
    const { service } = setup({ [OPEN_UI_CATALOG_URL]: route });
    const error = await rejection(service.search({}));
    expect(error.code).toBe(code as OpenUiError['code']);
    expect(error.message).toBe(message);
  });

  it('rejects a stalled catalog with a timeout and aborts the request', async () => {
    let seen: RequestInit['signal'];
    const stalled: Route = () => new Promise<Response>(() => {});
    const routes: Record<string, Route> = { [OPEN_UI_CATALOG_URL]: stalled };
    const fake = fakeFetch(routes);
    const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal;
      return fake.fetchFn(input, init);
    }) as typeof fetch;
    const service = createOpenUiService({ fetchFn, cacheDir: tempDir(), catalogTimeoutMs: STALL_TIMEOUT_MS });
    const error = await rejection(service.search({}));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe('Open UI did not answer in time');
    expect(seen?.aborted).toBe(true);
  });

  it('keeps previews in memory once loaded', async () => {
    const { service, fake, cacheDir } = setup();
    await service.search({});
    rmSync(join(cacheDir, 'assets'), { recursive: true, force: true });
    const entries = await service.search({});
    expect(entries.find((entry) => entry.id === '119')!.preview).toEqual(JPEG_PREVIEW);
    expect(fake.count(THUMB_119_URL)).toBe(1);
  });

  it('caches previews on disk and serves them offline', async () => {
    const { service, cacheDir } = setup();
    await service.search({});
    expect(new Uint8Array(readFileSync(join(cacheDir, 'assets', '119', 'preview')))).toEqual(JPEG_BYTES);

    const offline = fakeFetch({});
    const next = createOpenUiService({ fetchFn: offline.fetchFn, now: clock().now, cacheDir });
    const entries = await next.search({});
    expect(entries.find((entry) => entry.id === '119')!.preview).toEqual(JPEG_PREVIEW);
    expect(entries.find((entry) => entry.id === '056')!.preview).toEqual(PNG_PREVIEW);
    expect(offline.calls).toHaveLength(0);
  });
});

describe('createOpenUiService reference', () => {
  it('returns the catalog fields and the attribution URL', async () => {
    const { service } = setup();
    expect(await service.reference('119')).toStrictEqual({
      id: '119',
      title: 'Drag Plus Into List Create Row',
      app: 'Things 3',
      url: 'https://github.com/21ar/open-ui/blob/main/guides/snippets/119/DESIGN.md',
      description: SNIPPET_119.fields['Short Description'],
      swift: SNIPPET_119.fields.Code,
    });
  });

  it('omits swift when the snippet has no code', async () => {
    const { service } = setup();
    expect(await service.reference('027')).toStrictEqual({
      id: '027',
      title: 'Tactile Button Interaction',
      app: 'Duolingo',
      url: 'https://github.com/21ar/open-ui/blob/main/guides/snippets/027/DESIGN.md',
      description: SNIPPET_027.fields['Short Description'],
    });
  });

  it.each(['1', '0119', '11a', '../1', '', ' 119', '119\n'])(
    'rejects the malformed id %p before any request',
    async (id) => {
      const { service, fake } = setup();
      const error = await rejection(service.reference(id));
      expect(error.code).toBe('not-found');
      expect(error.message).toBe('Unknown Open UI snippet');
      expect(fake.calls).toHaveLength(0);
    },
  );

  it('rejects an id that is not in the catalog', async () => {
    const { service } = setup();
    const error = await rejection(service.reference('999'));
    expect(error.code).toBe('not-found');
    expect(error.message).toBe('Unknown Open UI snippet');
  });

  const MAX_GUIDE_BYTES = 256 * 1024;
  const MAX_POSTER_BYTES = 4 * 1024 * 1024;
  const BUDGET_MS = 100;
  const GUIDE_119_URL = `${RAW_BASE}guides/snippets/119/DESIGN.md`;
  const GUIDE_056_URL = `${RAW_BASE}guides/snippets/056/DESIGN.md`;
  const GUIDE_027_URL = `${RAW_BASE}guides/snippets/027/DESIGN.md`;
  const POSTER_119_URL = `${RAW_BASE}library/by-app/Things%203/snippets/119-drag-plus-into-list-create-row-interaction/image-1.png`;
  const POSTER_056_URL = `${RAW_BASE}library/${ALMA_DIR}/image-1.png`;
  // Our own placeholder guide; the surrounding whitespace checks the text is kept unchanged.
  const GUIDE_119 = '\n# Placeholder guide for Swipe tests\n\nSpring the row in from the plus button.\n\n';
  const GUIDE_056 = '# Placeholder guide for 056\n';
  const GUIDE_027 = '# Placeholder guide for 027\n';
  const REFERENCE_119 = {
    id: '119',
    title: 'Drag Plus Into List Create Row',
    app: 'Things 3',
    url: 'https://github.com/21ar/open-ui/blob/main/guides/snippets/119/DESIGN.md',
    description: SNIPPET_119.fields['Short Description'],
    swift: SNIPPET_119.fields.Code,
  };
  const stalled: Route = () => new Promise<Response>(() => {});

  function referenceRoutes(): Record<string, Route> {
    return {
      ...defaultRoutes(),
      [GUIDE_119_URL]: bytesResponse(GUIDE_119, { headers: { 'content-type': 'text/plain' } }),
      [GUIDE_056_URL]: bytesResponse(GUIDE_056),
      [GUIDE_027_URL]: bytesResponse(GUIDE_027),
      [POSTER_119_URL]: bytesResponse(JPEG_BYTES, { headers: { 'content-type': 'image/png' } }),
      [POSTER_056_URL]: bytesResponse(PNG_BYTES, { headers: { 'content-type': 'application/octet-stream' } }),
    };
  }

  function signalOf(fake: ReturnType<typeof fakeFetch>, url: string): RequestInit['signal'] {
    return fake.calls.find((call) => call.url === url)?.init?.signal;
  }

  it('resolves the guide, the Swift source and the largest image as poster', async () => {
    const { service, fake } = setup(referenceRoutes());
    expect(await service.reference('119')).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119, poster: JPEG_PREVIEW });
    expect([...fake.urls()].sort()).toEqual([GUIDE_119_URL, POSTER_119_URL, OPEN_UI_CATALOG_URL]);
    expect(fake.calls.every((call) => call.init?.redirect === 'error')).toBe(true);
  });

  it('types the poster from its bytes, not its name or content type', async () => {
    const { service } = setup(referenceRoutes());
    expect((await service.reference('056')).poster).toEqual(PNG_PREVIEW);
    expect((await service.reference('119')).poster).toEqual(JPEG_PREVIEW);
  });

  const guideTooLarge = new Uint8Array(MAX_GUIDE_BYTES + 1).fill(0x61);

  it.each<[string, Route | undefined]>([
    ['a 404', undefined],
    ['HTTP 500', bytesResponse('down', { status: 500 })],
    ['a network failure', new TypeError('fetch failed')],
    ['blank text', bytesResponse(' \n\t \n')],
    ['a file over 256 KB', streamResponse([guideTooLarge])],
  ])('omits only the guide on %s', async (_label, route) => {
    const routes = referenceRoutes();
    if (route === undefined) delete routes[GUIDE_119_URL];
    else routes[GUIDE_119_URL] = route;
    const { service, cacheDir } = setup(routes);
    expect(await service.reference('119')).toStrictEqual({ ...REFERENCE_119, poster: JPEG_PREVIEW });
    expect(existsSync(join(cacheDir, 'assets', '119', 'DESIGN.md'))).toBe(false);
  });

  const posterTooLarge = new Uint8Array(MAX_POSTER_BYTES + 1);
  posterTooLarge.set(JPEG_BYTES);

  it.each<[string, Route | undefined]>([
    ['a 404', undefined],
    ['a network failure', new TypeError('fetch failed')],
    ['non-image bytes', bytesResponse(GIF_BYTES)],
    ['a broken header', bytesResponse(PNG_SIGNATURE_ONLY)],
    ['a file over 4 MB', streamResponse([posterTooLarge])],
  ])('omits only the poster on %s', async (_label, route) => {
    const routes = referenceRoutes();
    if (route === undefined) delete routes[POSTER_119_URL];
    else routes[POSTER_119_URL] = route;
    const { service, cacheDir } = setup(routes);
    expect(await service.reference('119')).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119 });
    expect(existsSync(join(cacheDir, 'assets', '119', 'poster'))).toBe(false);
  });

  it('returns neither swift nor poster for a snippet without code or images', async () => {
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = bytesResponse(catalogWith(SNIPPET_027_VIDEO_ONLY));
    const { service, fake } = setup(routes);
    expect(await service.reference('027')).toStrictEqual({
      id: '027',
      title: 'Tactile Button Interaction',
      app: 'Duolingo',
      url: 'https://github.com/21ar/open-ui/blob/main/guides/snippets/027/DESIGN.md',
      description: SNIPPET_027.fields['Short Description'],
      guide: GUIDE_027,
    });
    expect([...fake.urls()].sort()).toEqual([GUIDE_027_URL, OPEN_UI_CATALOG_URL]);
  });

  it('caches the guide and poster on disk and resolves offline with no requests', async () => {
    const { service, cacheDir } = setup(referenceRoutes());
    await service.reference('119');
    expect(readFileSync(join(cacheDir, 'assets', '119', 'DESIGN.md'), 'utf8')).toBe(GUIDE_119);
    expect(new Uint8Array(readFileSync(join(cacheDir, 'assets', '119', 'poster')))).toEqual(JPEG_BYTES);

    const offline = fakeFetch({});
    const next = createOpenUiService({ fetchFn: offline.fetchFn, now: clock().now, cacheDir });
    expect(await next.reference('119')).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119, poster: JPEG_PREVIEW });
    expect(offline.calls).toHaveLength(0);
  });

  it('does not cache a failed asset and downloads it again on the next call', async () => {
    const routes = referenceRoutes();
    routes[GUIDE_119_URL] = bytesResponse('down', { status: 500 });
    const { service, fake } = setup(routes);
    expect('guide' in (await service.reference('119'))).toBe(false);
    routes[GUIDE_119_URL] = bytesResponse(GUIDE_119);
    expect(await service.reference('119')).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119, poster: JPEG_PREVIEW });
    expect(fake.count(GUIDE_119_URL)).toBe(2);
    expect(fake.count(POSTER_119_URL)).toBe(1);
  });

  it('resolves from a stale disk catalog when the refresh fails', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = bytesResponse('unavailable', { status: 503 });
    const { service, fake } = setup(routes, { cacheDir });
    expect(await service.reference('119')).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119, poster: JPEG_PREVIEW });
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
  });

  it('rejects with the catalog error when there is no cached copy', async () => {
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = new TypeError('fetch failed');
    const { service, fake } = setup(routes);
    const error = await rejection(service.reference('119'));
    expect(error.code).toBe('network');
    expect(error.message).toBe('Could not reach Open UI');
    expect(fake.urls()).toEqual([OPEN_UI_CATALOG_URL]);
  });

  it('drops a stalled guide after the asset timeout and aborts its request', async () => {
    const routes = referenceRoutes();
    routes[GUIDE_119_URL] = stalled;
    const { service, fake, cacheDir } = setup(routes, { assetTimeoutMs: STALL_TIMEOUT_MS });
    jest.useFakeTimers();
    const reference = service.reference('119');
    await untilDownloaded(join(cacheDir, 'assets', '119', 'poster'));
    jest.advanceTimersByTime(STALL_TIMEOUT_MS);
    expect(await reference).toStrictEqual({ ...REFERENCE_119, poster: JPEG_PREVIEW });
    expect(signalOf(fake, GUIDE_119_URL)?.aborted).toBe(true);
  });

  it('keeps settled assets and aborts the rest when the budget runs out during downloads', async () => {
    const routes = referenceRoutes();
    routes[GUIDE_119_URL] = stalled;
    const { service, fake, cacheDir } = setup(routes, { resolveBudgetMs: BUDGET_MS, assetTimeoutMs: BUDGET_MS * 3 });
    jest.useFakeTimers();
    const reference = service.reference('119');
    await untilDownloaded(join(cacheDir, 'assets', '119', 'poster'));
    jest.advanceTimersByTime(BUDGET_MS);
    expect(await reference).toStrictEqual({ ...REFERENCE_119, poster: JPEG_PREVIEW });
    expect(signalOf(fake, GUIDE_119_URL)?.aborted).toBe(true);
  });

  it('answers from a stale catalog copy when the refresh stalls past the budget', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = stalled;
    const refreshTimeoutMs = BUDGET_MS * 3;
    const { service, fake } = setup(routes, {
      cacheDir,
      resolveBudgetMs: STALL_TIMEOUT_MS,
      catalogTimeoutMs: refreshTimeoutMs,
    });
    const refreshing = () => fake.count(OPEN_UI_CATALOG_URL) === 1;
    const reference = () => atTimeLimit(() => service.reference('119'), refreshing, STALL_TIMEOUT_MS);
    expect(await reference()).toStrictEqual(REFERENCE_119);
    expect(signalOf(fake, OPEN_UI_CATALOG_URL)?.aborted).toBe(false);

    expect(await reference()).toStrictEqual(REFERENCE_119);
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);

    jest.advanceTimersByTime(refreshTimeoutMs);
    await nextTurn();
    expect(signalOf(fake, OPEN_UI_CATALOG_URL)?.aborted).toBe(true);
    expect(await service.reference('119')).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119, poster: JPEG_PREVIEW });
    expect(fake.count(OPEN_UI_CATALOG_URL)).toBe(1);
  });

  it('fills the guide and poster from the disk cache when the refresh stalls past the budget', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const assetsDir = join(cacheDir, 'assets', '119');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, 'DESIGN.md'), GUIDE_119);
    writeFileSync(join(assetsDir, 'poster'), JPEG_BYTES);
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = stalled;
    const { service, fake } = setup(routes, {
      cacheDir,
      resolveBudgetMs: STALL_TIMEOUT_MS,
      catalogTimeoutMs: BUDGET_MS * 3,
    });
    const refreshing = () => fake.count(OPEN_UI_CATALOG_URL) === 1;
    const reference = await atTimeLimit(() => service.reference('119'), refreshing, STALL_TIMEOUT_MS);
    expect(reference).toStrictEqual({ ...REFERENCE_119, guide: GUIDE_119, poster: JPEG_PREVIEW });
    expect(fake.count(GUIDE_119_URL)).toBe(0);
    expect(fake.count(POSTER_119_URL)).toBe(0);
  });

  it.each<[string, string | Uint8Array, Uint8Array]>([
    ['a blank guide and a non-image poster', ' \n\t\n', GIF_BYTES],
    ['a blank guide and a broken poster header', '', PNG_SIGNATURE_ONLY],
  ])('leaves out unusable cached assets on the stale fallback: %s', async (_label, guide, poster) => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const assetsDir = join(cacheDir, 'assets', '119');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, 'DESIGN.md'), guide);
    writeFileSync(join(assetsDir, 'poster'), poster);
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = stalled;
    const { service, fake } = setup(routes, {
      cacheDir,
      resolveBudgetMs: STALL_TIMEOUT_MS,
      catalogTimeoutMs: BUDGET_MS * 3,
    });
    const refreshing = () => fake.count(OPEN_UI_CATALOG_URL) === 1;
    const reference = await atTimeLimit(() => service.reference('119'), refreshing, STALL_TIMEOUT_MS);
    expect(reference).toStrictEqual(REFERENCE_119);
    expect(fake.count(GUIDE_119_URL)).toBe(0);
    expect(fake.count(POSTER_119_URL)).toBe(0);
  });

  it('rejects with a timeout when a stale catalog copy does not hold the id', async () => {
    const cacheDir = tempDir();
    writeDiskCatalog(cacheDir, CATALOG_JSON, START_MS - CATALOG_TTL_MS - MINUTE_MS);
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = stalled;
    const { service, fake } = setup(routes, { cacheDir, resolveBudgetMs: STALL_TIMEOUT_MS, catalogTimeoutMs: BUDGET_MS * 3 });
    const refreshing = () => fake.count(OPEN_UI_CATALOG_URL) === 1;
    const error = await rejection(atTimeLimit(() => service.reference('999'), refreshing, STALL_TIMEOUT_MS));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe('Open UI did not answer in time');
  });

  it('rejects with a timeout when the budget runs out before the catalog is read', async () => {
    const routes = referenceRoutes();
    routes[OPEN_UI_CATALOG_URL] = stalled;
    const { service, fake } = setup(routes, { resolveBudgetMs: STALL_TIMEOUT_MS, catalogTimeoutMs: BUDGET_MS * 3 });
    const downloading = () => fake.count(OPEN_UI_CATALOG_URL) === 1;
    const error = await rejection(atTimeLimit(() => service.reference('119'), downloading, STALL_TIMEOUT_MS));
    expect(error.code).toBe('timeout');
    expect(error.message).toBe('Open UI did not answer in time');
    expect(signalOf(fake, OPEN_UI_CATALOG_URL)?.aborted).toBe(false);
  });
});
