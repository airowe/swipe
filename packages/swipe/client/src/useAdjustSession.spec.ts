import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { renderHook } from '../../testing/renderHook';
import type { AdjustModel, AdjustValues } from '../../shared/adjust';
import { initialState } from './previewState';
import { getCurrentImpl, registerComponent } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';
import { useAdjustSession } from './useAdjustSession';

const SERVER = 'http://127.0.0.1:9';
const OTHER_SERVER = 'http://127.0.0.1:10';
const original: SwipeImpl = () => null;
const styled: SwipeImpl = () => null;
const meta: SwipeMeta = {
  id: 'src/Card.tsx#Card',
  file: '/app/src/Card.tsx',
  relativeFile: 'src/Card.tsx',
  name: 'Card',
  signature: '',
  imports: [],
};
const model = {
  width: { value: 100 },
  height: null,
  colors: [],
  numbers: [],
  reorder: { reorderable: false, children: [] },
} as unknown as AdjustModel;

type Call = { url: string; body: { changes?: unknown }; answer: (response: Response) => void };

const realFetch = globalThis.fetch;
let calls: Call[] = [];

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function settle(ms = 5): Promise<void> {
  await flush();
  jest.advanceTimersByTime(ms);
  await flush();
}

const PREVIEW_WAIT_MS = 90;

function callsTo(path: string): Call[] {
  return calls.filter((call) => new URL(call.url).pathname === path);
}

const preview = () =>
  Response.json({ ok: true, baseSource: 'base', source: 'next', code: 'code', applied: [], unsupported: [] });

function openSession() {
  let serverUrl = SERVER;
  const prepareVersion = async () => styled;
  const commit = () => initialState;
  const session = renderHook(() =>
    useAdjustSession({ meta, serverUrl, metroOrigin: null, prepareVersion, commit }),
  );
  return {
    session,
    width: (width: number) => session.current.applyValues({ ...session.current.valuesRef.current, width } as AdjustValues),
    useServer: (next: string) => {
      serverUrl = next;
      session.rerender();
    },
  };
}

async function openLoadedSession() {
  const opened = openSession();
  await settle();
  callsTo('/adjust/inspect')[0].answer(Response.json({ model }));
  await settle();
  return opened;
}

beforeEach(() => {
  jest.useFakeTimers();
  calls = [];
  registerComponent(meta, original);
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((answer) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)), answer });
    })) as typeof fetch;
});

afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = realFetch;
});

describe('useAdjustSession previews', () => {
  it('previews a changed value on the component', async () => {
    const { session, width } = await openLoadedSession();
    width(110);
    await settle(PREVIEW_WAIT_MS);
    callsTo('/adjust/preview')[0].answer(preview());
    await settle();
    expect(getCurrentImpl(meta.id)).toBe(styled);
    session.unmount();
  });

  it('shows previews during a drag that outpaces the server, then sends the last value once', async () => {
    const { session, width } = await openLoadedSession();
    width(110);
    await settle(PREVIEW_WAIT_MS);
    width(120);
    await settle(PREVIEW_WAIT_MS);
    width(130);
    await settle(PREVIEW_WAIT_MS);
    expect(callsTo('/adjust/preview')).toHaveLength(1);
    callsTo('/adjust/preview')[0].answer(preview());
    await settle();
    expect(getCurrentImpl(meta.id)).toBe(styled);
    await settle(PREVIEW_WAIT_MS);
    expect(callsTo('/adjust/preview')).toHaveLength(2);
    expect(JSON.stringify(callsTo('/adjust/preview')[1].body.changes)).toContain('130');
    callsTo('/adjust/preview')[1].answer(preview());
    await settle(PREVIEW_WAIT_MS);
    expect(callsTo('/adjust/preview')).toHaveLength(2);
    session.unmount();
  });

  it.each(['unmount', 'reset'] as const)('sends no further preview after %s', async (end) => {
    const { session, width } = await openLoadedSession();
    width(110);
    await settle(PREVIEW_WAIT_MS);
    width(120);
    if (end === 'unmount') session.unmount();
    else session.current.reset();
    callsTo('/adjust/preview')[0].answer(preview());
    await settle();
    expect(getCurrentImpl(meta.id)).toBe(original);
    await settle(PREVIEW_WAIT_MS);
    expect(callsTo('/adjust/preview')).toHaveLength(1);
    expect(getCurrentImpl(meta.id)).toBe(original);
    session.unmount();
  });

  it('previews a change made after a reset without waiting for the abandoned request', async () => {
    const { session, width } = await openLoadedSession();
    width(110);
    await settle(PREVIEW_WAIT_MS);
    session.current.reset();
    width(140);
    await settle(PREVIEW_WAIT_MS);
    expect(callsTo('/adjust/preview')).toHaveLength(2);
    session.unmount();
  });

  it('sends no preview once a keep has started', async () => {
    const { session, width } = await openLoadedSession();
    width(110);
    await settle(PREVIEW_WAIT_MS);
    width(120);
    void session.current.keep();
    callsTo('/adjust/preview')[0].answer(preview());
    await settle(PREVIEW_WAIT_MS);
    expect(callsTo('/adjust/keep')).toHaveLength(1);
    expect(callsTo('/adjust/preview')).toHaveLength(1);
    session.unmount();
  });
});

describe('useAdjustSession model', () => {
  it('reads the styles again when the server address changes while the first read is running', async () => {
    const { session, useServer } = openSession();
    await settle();
    useServer(OTHER_SERVER);
    await settle();
    expect(callsTo('/adjust/inspect').map((call) => call.url)).toEqual([
      `${SERVER}/adjust/inspect`,
      `${OTHER_SERVER}/adjust/inspect`,
    ]);
    callsTo('/adjust/inspect')[1].answer(Response.json({ model }));
    await settle();
    callsTo('/adjust/inspect')[0].answer(Response.json({ error: 'gone' }, { status: 500 }));
    await settle();
    expect(session.current.model).toEqual(model);
    expect(session.current.error).toBeNull();
    expect(session.current.loading).toBe(false);
    session.unmount();
  });

  it('clears an earlier read error when a later read works', async () => {
    const { session, useServer } = openSession();
    await settle();
    callsTo('/adjust/inspect')[0].answer(Response.json({ error: 'gone' }, { status: 500 }));
    await settle();
    expect(session.current.error).toContain('gone');
    useServer(OTHER_SERVER);
    await settle();
    callsTo('/adjust/inspect')[1].answer(Response.json({ model }));
    await settle();
    expect(session.current.model).toEqual(model);
    expect(session.current.error).toBeNull();
    session.unmount();
  });
});
