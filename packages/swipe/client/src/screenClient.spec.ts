import { afterEach, describe, expect, it } from 'bun:test';
import type { ModuleMap } from './evaluate';
import { clearPairing, getPairing, setPairing, setPairingStorage } from './pairing';
import { createMemoryPairingStorage } from './pairingStorage';
import type { VersionPayload } from './redesignClient';
import {
  evaluateScreenVersion,
  isRouteSlug,
  routerFrom,
  screenKeepNote,
  screenLinkText,
  screenRoutePath,
  startScreen,
  streamScreen,
  type ScreenStartPayload,
} from './screenClient';
import type { SwipeMeta } from './types';

const SERVER = 'http://127.0.0.1:4318';
const PAYLOAD: ScreenStartPayload = { prompt: 'a promo page with three feature rows', route: 'promo' };
const REFERENCE_IMAGE = { base64: 'aGVsbG8=', mimeType: 'image/png' };
const REFERENCE_NOTES = 'FRAME "Promo" 390x844';
const INSPIRATION = { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/abc' };
const NOT_EXPO_ROUTER =
  'New screen needs an Expo Router app (app/_layout.tsx or src/app/_layout.tsx). This project has neither, so no screen was generated; React Navigation apps are not supported yet.';

const REACT_NATIVE = { Text: 'Text', View: 'View' };
const ROUTER = { Link: 'Link' };

const baseModulesFn = (): ModuleMap => ({ react: {}, 'react-native': REACT_NATIVE });

const SCREEN_CODE = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = PromoScreen;
var _reactNative = require("react-native");
function PromoScreen() { return { type: _reactNative.View, label: "Promo" }; }
`;

const SCREEN_WITH_ROUTER_CODE = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = PromoScreen;
var _expoRouter = require("expo-router");
function PromoScreen() { return { type: _expoRouter.Link, href: "/" }; }
`;

const layoutMeta: SwipeMeta = {
  id: 'app/_layout.tsx#RootLayout',
  file: '/app/app/_layout.tsx',
  relativeFile: 'app/_layout.tsx',
  name: 'RootLayout',
  signature: '',
  imports: [{ source: 'expo-router', module: ROUTER }],
};

function screenVersion(code: string, index = 0): VersionPayload {
  return {
    index,
    code,
    source: 'export default function PromoScreen() {}',
    signature: '',
    name: 'PromoScreen',
    direction: 'Bold',
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  clearPairing();
  setPairingStorage(null);
});

describe('startScreen', () => {
  it('posts /generate/screen with the auth header and the route and prompt', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ jobId: 'job-screen' });
    }) as unknown as typeof fetch;
    const jobId = await startScreen(SERVER, PAYLOAD, fetchFn, 'tok');
    expect(jobId).toBe('job-screen');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SERVER}/generate/screen`);
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toEqual({ 'content-type': 'application/json', 'x-swipe-token': 'tok' });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(PAYLOAD);
  });

  it('sends the reference image, notes and Mobbin inspiration with the request', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-screen' });
    }) as unknown as typeof fetch;
    const reference = {
      image: REFERENCE_IMAGE,
      referenceNotes: REFERENCE_NOTES,
      inspiration: INSPIRATION,
    };
    await startScreen(SERVER, { ...PAYLOAD, ...reference }, fetchFn);
    expect(sent).toEqual({ ...PAYLOAD, ...reference });
  });

  it('sends the Open UI id alongside the reference image', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-screen' });
    }) as unknown as typeof fetch;
    await startScreen(SERVER, { ...PAYLOAD, image: REFERENCE_IMAGE, openUi: { id: '119' } }, fetchFn);
    expect(sent).toEqual({ ...PAYLOAD, image: REFERENCE_IMAGE, openUi: { id: '119' } });
  });

  it('sends only the image when the reference has no notes or inspiration', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-screen' });
    }) as unknown as typeof fetch;
    await startScreen(SERVER, { ...PAYLOAD, image: REFERENCE_IMAGE }, fetchFn);
    expect(sent).toEqual({ ...PAYLOAD, image: REFERENCE_IMAGE });
  });

  it('does not forward the stream-only server url or token in the body', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        sent = JSON.parse(String(init.body));
        return jsonResponse({ jobId: 'job-screen' });
      }
      return jsonResponse({ versions: [], dropped: 0, done: true, plan: null, question: null });
    }) as unknown as typeof fetch;
    const input = { ...PAYLOAD, image: REFERENCE_IMAGE, serverUrl: SERVER, token: 'tok' };
    for await (const event of streamScreen(input, { fetchFn })) void event;
    expect(sent).toEqual({ ...PAYLOAD, image: REFERENCE_IMAGE });
  });

  it('omits the token header when no token is given', async () => {
    let headers: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      headers = init?.headers;
      return jsonResponse({ jobId: 'job-screen' });
    }) as unknown as typeof fetch;
    await startScreen(SERVER, PAYLOAD, fetchFn);
    expect(headers).toEqual({ 'content-type': 'application/json' });
  });

  it('surfaces the server Expo Router message on 400', async () => {
    const fetchFn = (async () => jsonResponse({ error: NOT_EXPO_ROUTER }, 400)) as unknown as typeof fetch;
    await expect(startScreen(SERVER, PAYLOAD, fetchFn)).rejects.toThrow(`Swipe: new screen failed: ${NOT_EXPO_ROUTER}`);
  });

  it('falls back to the status code when the error body is not JSON', async () => {
    const fetchFn = (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch;
    await expect(startScreen(SERVER, PAYLOAD, fetchFn)).rejects.toThrow('Swipe: new screen failed: HTTP 500');
  });

  it('throws when the server returns no job id', async () => {
    const fetchFn = (async () => jsonResponse({})) as unknown as typeof fetch;
    await expect(startScreen(SERVER, PAYLOAD, fetchFn)).rejects.toThrow('Swipe: server did not return a job id');
  });

  it('clears a rejected pairing on 401', async () => {
    setPairingStorage(createMemoryPairingStorage());
    setPairing({ serverUrl: SERVER, token: 'stale' });
    const fetchFn = (async () => jsonResponse({ error: 'unauthorized' }, 401)) as unknown as typeof fetch;
    await expect(startScreen(SERVER, PAYLOAD, fetchFn, 'stale')).rejects.toThrow(
      'Swipe: new screen failed: unauthorized',
    );
    expect(getPairing()).toBeNull();
  });
});

describe('streamScreen', () => {
  it('yields screen versions then done, polling with an increasing since', async () => {
    const polls: string[] = [];
    const first = screenVersion(SCREEN_CODE, 0);
    const second = { ...screenVersion(SCREEN_CODE, 1), direction: 'Calm' };
    const snapshots = [
      { versions: [], dropped: 0, done: false, plan: null, question: null },
      { versions: [first], dropped: 0, done: false, plan: null, question: null },
      { versions: [second], dropped: 2, done: true, plan: null, question: null },
    ];
    let index = 0;
    let posted: unknown;
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted = JSON.parse(String(init.body));
        return jsonResponse({ jobId: 'job-1' });
      }
      polls.push(String(url));
      return jsonResponse(snapshots[Math.min(index++, snapshots.length - 1)]);
    }) as unknown as typeof fetch;
    const events = [];
    for await (const event of streamScreen({ ...PAYLOAD, serverUrl: SERVER, token: 'tok' }, { fetchFn })) {
      events.push(event);
    }
    expect(posted).toEqual(PAYLOAD);
    expect(events).toEqual([
      { type: 'version', jobId: 'job-1', version: first, readyCount: 1, dropped: 0 },
      { type: 'version', jobId: 'job-1', version: second, readyCount: 2, dropped: 2 },
      { type: 'done', jobId: 'job-1', readyCount: 2, dropped: 2 },
    ]);
    expect(polls).toEqual([
      `${SERVER}/jobs/job-1?since=0`,
      `${SERVER}/jobs/job-1?since=0`,
      `${SERVER}/jobs/job-1?since=1`,
    ]);
  });

  it('surfaces the start error before polling', async () => {
    const polls: string[] = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ error: NOT_EXPO_ROUTER }, 400);
      polls.push(String(url));
      return jsonResponse({ versions: [], dropped: 0, done: true });
    }) as unknown as typeof fetch;
    const run = async () => {
      for await (const event of streamScreen({ ...PAYLOAD, serverUrl: SERVER }, { fetchFn })) void event;
    };
    await expect(run()).rejects.toThrow(NOT_EXPO_ROUTER);
    expect(polls).toEqual([]);
  });
});

describe('evaluateScreenVersion', () => {
  it('returns the default-exported screen component', () => {
    const screen = evaluateScreenVersion(layoutMeta, screenVersion(SCREEN_CODE), baseModulesFn);
    expect(screen({})).toEqual({ type: 'View', label: 'Promo' });
  });

  it('resolves a package the root layout imports', () => {
    const screen = evaluateScreenVersion(layoutMeta, screenVersion(SCREEN_WITH_ROUTER_CODE), baseModulesFn);
    expect(screen({})).toEqual({ type: 'Link', href: '/' });
  });

  it('evaluates with only the base modules when the root layout is not registered', () => {
    const screen = evaluateScreenVersion(null, screenVersion(SCREEN_CODE), baseModulesFn);
    expect(screen({})).toEqual({ type: 'View', label: 'Promo' });
  });

  it('fails clearly when the screen imports a module the layout does not provide', () => {
    expect(() => evaluateScreenVersion(null, screenVersion(SCREEN_WITH_ROUTER_CODE), baseModulesFn)).toThrow(
      'Swipe: version imported unavailable module expo-router',
    );
  });

  it('fails clearly when the module exports no component', () => {
    expect(() =>
      evaluateScreenVersion(layoutMeta, screenVersion('exports.default = 42;'), baseModulesFn),
    ).toThrow('Swipe: version does not export a component named PromoScreen');
  });
});

describe('isRouteSlug', () => {
  const cases: Array<[string, boolean]> = [
    ['promo', true],
    ['new-screen', true],
    ['2fa', true],
    ['Promo', false],
    ['-promo', false],
    ['promo/page', false],
    ['promo page', false],
    ['', false],
  ];
  for (const [route, expected] of cases) {
    it(`treats ${JSON.stringify(route)} as ${expected ? 'valid' : 'invalid'}`, () => {
      expect(isRouteSlug(route)).toBe(expected);
    });
  }
});

describe('screenRoutePath', () => {
  it('prefixes the route slug with a slash', () => {
    expect(screenRoutePath('promo')).toBe('/promo');
  });
});

describe('routerFrom', () => {
  const metaWith = (imports: SwipeMeta['imports']): SwipeMeta => ({ ...layoutMeta, imports });

  it("returns the root layout's expo-router router when it can push", () => {
    const pushed: string[] = [];
    const router = { push: (href: string) => pushed.push(href) };
    const found = routerFrom(metaWith([{ source: 'expo-router', module: { ...ROUTER, router } }]));
    found?.push('/weekly');
    expect(found).toBe(router);
    expect(pushed).toEqual(['/weekly']);
  });

  it.each([
    ['no layout meta', null],
    ['no expo-router import', metaWith([{ source: 'react-native', module: REACT_NATIVE }])],
    ['no router export', metaWith([{ source: 'expo-router', module: ROUTER }])],
    ['a router without push', metaWith([{ source: 'expo-router', module: { router: { back: () => {} } } }])],
    ['a router that is not an object', metaWith([{ source: 'expo-router', module: { router: 'router' } }])],
  ])('returns null with %s', (_label, meta) => {
    expect(routerFrom(meta)).toBeNull();
  });
});

describe('screenLinkText', () => {
  it.each([
    [{ file: 'app/index.tsx', ok: true }, 'Linked from app/index.tsx'],
    [
      { file: 'app/index.tsx', ok: false, reason: 'home screen redirects; add a link where you want it' },
      'Not linked: home screen redirects; add a link where you want it',
    ],
    [{ file: 'src/app/index.tsx', ok: false }, 'Not linked from src/app/index.tsx'],
    [
      { file: 'App.tsx', ok: true, note: 'add "Promo: undefined" to Routes' },
      'Linked from App.tsx; add "Promo: undefined" to Routes',
    ],
    [undefined, null],
  ])('describes %j as %j', (link, expected) => {
    expect(screenLinkText(link)).toBe(expected);
  });
});

describe('screenKeepNote', () => {
  it.each([
    ['app/_layout.tsx', 'weekly', 'Keep writes app/weekly.tsx and adds a link on the home screen when it can.'],
    ['src/app/_layout.tsx', 'weekly', 'Keep writes src/app/weekly.tsx and adds a link on the home screen when it can.'],
    ['app/_layout.tsx', 'Not A Slug', 'Keep writes app/<route>.tsx and adds a link on the home screen when it can.'],
    [null, 'weekly', 'Keep writes app/weekly.tsx and adds a link on the home screen when it can.'],
    [
      'src/RootLayout.tsx',
      'weekly-plan',
      'Keep writes src/screens/WeeklyPlanScreen.tsx and registers it in src/RootLayout.tsx when it can.',
    ],
    [
      'App.tsx',
      'Not A Slug',
      'Keep writes src/screens/<Name>Screen.tsx and registers it in App.tsx when it can.',
    ],
  ])('with the layout at %s and route %j', (layoutFile, route, expected) => {
    const meta = layoutFile ? { ...layoutMeta, relativeFile: layoutFile } : null;
    expect(screenKeepNote(meta, route)).toBe(expected);
  });
});
