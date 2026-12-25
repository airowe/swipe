import { afterEach, describe, expect, it } from 'bun:test';
import type { ModuleMap } from './evaluate';
import {
  evaluateInsertVersion,
  insertDestination,
  isComponentName,
  startInsert,
  streamInsert,
  type InsertStartInput,
  type InsertVersionPayload,
} from './insertClient';
import { clearPairing, getPairing, setPairing, setPairingStorage } from './pairing';
import { createMemoryPairingStorage } from './pairingStorage';
import type { VersionPayload } from './redesignClient';
import type { SwipeMeta } from './types';

const SERVER = 'http://127.0.0.1:4318';

const request: InsertStartInput = {
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: 'useState',
  allowedImports: ['react', 'react-native'],
  complaint: 'a small promo banner',
  componentName: 'PromoBanner',
};

const REACT_NATIVE = { Text: 'Text', View: 'View' };
const THEME = { colors: { primary: '#FF5A1F' } };

const baseModulesFn = (): ModuleMap => ({ react: {}, 'react-native': REACT_NATIVE });

const ADDED_CODE = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PromoBanner = PromoBanner;
var _reactNative = require("react-native");
function PromoBanner() { return { type: _reactNative.Text, label: "Sale" }; }
`;

const ADDED_WITH_TOKEN_CODE = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PromoBanner = PromoBanner;
var _reactNative = require("react-native");
var _theme = require("../theme");
function PromoBanner() { return { type: _reactNative.Text, label: _theme.colors.primary }; }
`;

const ADDED_WITH_PARENT_IMPORT_CODE = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PromoBanner = PromoBanner;
var _format = require("./format");
function PromoBanner() { return { type: "Text", label: _format.price(5) }; }
`;

const PARENT_CODE = `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Card = Card;
var _reactNative = require("react-native");
var _PromoBanner = require("./PromoBanner");
function Card(props) { return { type: _reactNative.View, title: props.title, child: (0, _PromoBanner.PromoBanner)() }; }
`;

const meta: SwipeMeta = {
  id: 'src/components/Card.tsx#Card',
  file: '/app/src/components/Card.tsx',
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: 'useState',
  imports: [{ source: './format', module: { price: (value: number) => `$${value}` } }],
};

function insertVersion(addedCode: string, extra: Partial<VersionPayload> = {}): InsertVersionPayload {
  return {
    index: 0,
    code: PARENT_CODE,
    source: 'export function Card() {}',
    signature: 'useState',
    name: 'Card',
    direction: 'Bold',
    added: {
      relativeFile: 'src/components/PromoBanner.tsx',
      name: 'PromoBanner',
      source: 'export function PromoBanner() {}',
      code: addedCode,
      importSource: './PromoBanner',
    },
    ...extra,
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

describe('startInsert', () => {
  it('posts /insert with the auth header and request body and returns the job id', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    const body = { ...request, componentFile: 'src/components/PromoBanner.tsx' };
    const jobId = await startInsert(SERVER, body, fetchFn, 'tok');
    expect(jobId).toBe('job-insert');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SERVER}/insert`);
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toEqual({ 'content-type': 'application/json', 'x-swipe-token': 'tok' });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(body);
  });

  it('sends the Open UI selection id with the request', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    await startInsert(SERVER, { ...request, openUi: { id: '119' } }, fetchFn);
    expect(sent).toEqual({ ...request, openUi: { id: '119' } });
  });

  it('sends the Reusables reference with the request', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    await startInsert(SERVER, { ...request, reusables: { name: 'button' } }, fetchFn);
    expect(sent).toEqual({ ...request, reusables: { name: 'button' } });
  });

  it('sends the placement and literal props with the request', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    const options = { placement: 'start' as const, props: { label: 'Today', count: 3, enabled: true } };
    await startInsert(SERVER, { ...request, ...options }, fetchFn);
    expect(sent).toEqual({ ...request, ...options });
  });

  it('sends the Luce reference with the request', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    await startInsert(SERVER, { ...request, luce: { slug: 'stream-text' } }, fetchFn);
    expect(sent).toEqual({ ...request, luce: { slug: 'stream-text' } });
  });

  it('sends the reference image, notes and Mobbin inspiration with the request', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    const reference = {
      image: { base64: 'aGVsbG8=', mimeType: 'image/png' },
      referenceNotes: 'FRAME "Card" 320x200',
      inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/abc' },
    };
    await startInsert(SERVER, { ...request, ...reference }, fetchFn);
    expect(sent).toEqual({ ...request, ...reference });
  });

  it('sends a reference image alongside an Open UI selection', async () => {
    let sent: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    const image = { base64: 'aGVsbG8=', mimeType: 'image/jpeg' };
    await startInsert(SERVER, { ...request, openUi: { id: '119' }, image }, fetchFn);
    expect(sent).toEqual({ ...request, openUi: { id: '119' }, image });
  });

  it('omits the token header when no token is given', async () => {
    let headers: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      headers = init?.headers;
      return jsonResponse({ jobId: 'job-insert' });
    }) as unknown as typeof fetch;
    await startInsert(SERVER, request, fetchFn);
    expect(headers).toEqual({ 'content-type': 'application/json' });
  });

  it('surfaces the server error message', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: 'src/components/PromoBanner.tsx already exists; choose another component name' }, 400)) as unknown as typeof fetch;
    await expect(startInsert(SERVER, request, fetchFn)).rejects.toThrow(
      'Swipe: insert failed: src/components/PromoBanner.tsx already exists; choose another component name',
    );
  });

  it('throws when the server returns no job id', async () => {
    const fetchFn = (async () => jsonResponse({})) as unknown as typeof fetch;
    await expect(startInsert(SERVER, request, fetchFn)).rejects.toThrow('Swipe: server did not return a job id');
  });

  it('clears a rejected pairing on 401', async () => {
    setPairingStorage(createMemoryPairingStorage());
    setPairing({ serverUrl: SERVER, token: 'stale' });
    const fetchFn = (async () => jsonResponse({ error: 'unauthorized' }, 401)) as unknown as typeof fetch;
    await expect(startInsert(SERVER, request, fetchFn, 'stale')).rejects.toThrow('Swipe: insert failed: unauthorized');
    expect(getPairing()).toBeNull();
  });
});

describe('streamInsert', () => {
  it('yields the plan, insert versions with added files, then done, polling with an increasing since', async () => {
    const polls: string[] = [];
    const first = insertVersion(ADDED_CODE);
    const second = { ...insertVersion(ADDED_CODE), index: 1, direction: 'Calm' };
    const snapshots = [
      { versions: [], dropped: 0, done: false, plan: 'Adding a banner', question: null },
      { versions: [first], dropped: 0, done: false, plan: 'Adding a banner', question: null },
      { versions: [second], dropped: 2, done: true, plan: 'Adding a banner', question: null },
    ];
    let index = 0;
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ jobId: 'job-1' });
      polls.push(String(url));
      return jsonResponse(snapshots[Math.min(index++, snapshots.length - 1)]);
    }) as unknown as typeof fetch;
    const events = [];
    for await (const event of streamInsert({ ...request, serverUrl: SERVER, token: 'tok' }, { fetchFn })) {
      events.push(event);
    }
    expect(events.map((event) => event.type)).toEqual(['plan', 'version', 'version', 'done']);
    expect(events[1]).toEqual({ type: 'version', jobId: 'job-1', version: first, readyCount: 1, dropped: 0 });
    expect(events[2]).toEqual({ type: 'version', jobId: 'job-1', version: second, readyCount: 2, dropped: 2 });
    expect(events[3]).toEqual({ type: 'done', jobId: 'job-1', readyCount: 2, dropped: 2 });
    expect(polls).toEqual([
      `${SERVER}/jobs/job-1?since=0`,
      `${SERVER}/jobs/job-1?since=0`,
      `${SERVER}/jobs/job-1?since=1`,
    ]);
  });

  it('surfaces polling errors from the server', async () => {
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse({ jobId: 'job-1' });
      return jsonResponse({ error: 'unknown job' }, 404);
    }) as unknown as typeof fetch;
    const run = async () => {
      for await (const event of streamInsert({ ...request, serverUrl: SERVER }, { fetchFn })) void event;
    };
    await expect(run()).rejects.toThrow('Swipe: polling failed: unknown job');
  });
});

describe('evaluateInsertVersion', () => {
  it('resolves the added module under its import source and returns the parent component', () => {
    const impl = evaluateInsertVersion(meta, insertVersion(ADDED_CODE), baseModulesFn);
    expect(impl({ title: 'Shoes' })).toEqual({
      type: 'View',
      title: 'Shoes',
      child: { type: 'Text', label: 'Sale' },
    });
  });

  it('resolves a design-token import in the added component from the version token module', () => {
    const version = insertVersion(ADDED_WITH_TOKEN_CODE, { tokenModule: { source: '../theme', module: THEME } });
    const impl = evaluateInsertVersion(meta, version, baseModulesFn);
    expect(impl({ title: 'Shoes' })).toMatchObject({ child: { type: 'Text', label: THEME.colors.primary } });
  });

  it('fails clearly when the added component imports a token module the version did not send', () => {
    expect(() => evaluateInsertVersion(meta, insertVersion(ADDED_WITH_TOKEN_CODE), baseModulesFn)).toThrow(
      'Swipe: version imported unavailable module ../theme',
    );
  });

  it('lets the added component use a module the parent already imports', () => {
    const impl = evaluateInsertVersion(meta, insertVersion(ADDED_WITH_PARENT_IMPORT_CODE), baseModulesFn);
    expect(impl({})).toMatchObject({ child: { label: '$5' } });
  });

  it('gives the parent the images its file requires', () => {
    const version = { ...insertVersion(ADDED_CODE), code: `exports.${meta.name} = () => require('./photo.png');` };
    const withPhoto = { ...meta, requires: [{ source: './photo.png', load: () => 7 }] };
    expect(evaluateInsertVersion(withPhoto, version, baseModulesFn)({})).toBe(7);
  });

  it('throws when the version has no added component', () => {
    const { added: _added, ...plain } = insertVersion(ADDED_CODE);
    expect(() => evaluateInsertVersion(meta, plain, baseModulesFn)).toThrow(
      'Swipe: insert version is missing the added component',
    );
  });

  it('does not mutate the base module map it was given', () => {
    const shared = baseModulesFn();
    const version = insertVersion(ADDED_WITH_TOKEN_CODE, { tokenModule: { source: '../theme', module: THEME } });
    evaluateInsertVersion(meta, version, () => shared);
    expect(Object.keys(shared).sort()).toEqual(['react', 'react-native']);
  });
});

describe('insertDestination', () => {
  const cases: Array<[string, string, string | undefined, string]> = [
    ['PromoBanner', 'src/components/Card.tsx', undefined, 'src/components/PromoBanner.tsx'],
    ['PromoBanner', 'app/(tabs)/index.tsx', undefined, 'components/PromoBanner.tsx'],
    ['PromoBanner', 'App.tsx', '   ', 'components/PromoBanner.tsx'],
    ['PromoBanner', 'src/components/Card.tsx', ' src/ui/PromoBanner.tsx ', 'src/ui/PromoBanner.tsx'],
  ];
  for (const [name, parent, override, expected] of cases) {
    it(`resolves ${name} for ${parent} with override ${JSON.stringify(override)} to ${expected}`, () => {
      expect(insertDestination(name, parent, override)).toBe(expected);
    });
  }
});

describe('isComponentName', () => {
  const cases: Array<[string, boolean]> = [
    ['PromoBanner', true],
    ['Banner2', true],
    ['promoBanner', false],
    ['Promo-Banner', false],
    ['', false],
    ['2Banner', false],
  ];
  for (const [name, expected] of cases) {
    it(`treats ${JSON.stringify(name)} as ${expected ? 'valid' : 'invalid'}`, () => {
      expect(isComponentName(name)).toBe(expected);
    });
  }
});
