import { describe, expect, it } from 'bun:test';
import { APP_ACTION_LABELS, APP_ACTIONS } from '../../shared/app';
import { inspectApp, startAppJob, streamAppJob } from './appClient';
import type { VersionPayload } from './redesignClient';

describe('app actions', () => {
  it('offers Theme, Navigation and the new-screen action in that order', () => {
    expect(APP_ACTIONS).toEqual(['Theme', 'Navigation', 'Screen']);
  });

  it('labels every action, with Screen shown as New screen', () => {
    expect(APP_ACTION_LABELS).toEqual({ Theme: 'Theme', Navigation: 'Navigation', Screen: 'New screen' });
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const VERSION: VersionPayload = {
  index: 0,
  code: 'exports.theme = { colors: {} };',
  source: 'export const theme = { colors: {} };',
  signature: '',
  name: 'theme',
  direction: 'Dark and high-contrast',
};

describe('app client', () => {
  it('inspects the app for the theme and layout files', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const files = {
      theme: { relativeFile: 'src/theme.ts' },
      layout: { relativeFile: 'src/RootLayout.tsx', name: 'RootLayout' },
    };
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(files);
    }) as unknown as typeof fetch;
    const result = await inspectApp('http://127.0.0.1:4318', fetchFn, 'tok');
    expect(result).toEqual(files);
    expect(calls[0].url).toBe('http://127.0.0.1:4318/app/inspect');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toMatchObject({ 'x-swipe-token': 'tok' });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({});
  });

  it('starts a theme job with the theme file path', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ jobId: 'job-theme' });
    }) as unknown as typeof fetch;
    const jobId = await startAppJob(
      'http://127.0.0.1:4318',
      { kind: 'theme', relativeFile: 'src/theme.ts' },
      fetchFn,
      'tok',
    );
    expect(jobId).toBe('job-theme');
    expect(calls[0].url).toBe('http://127.0.0.1:4318/app/theme');
    expect(calls[0].init?.headers).toMatchObject({ 'x-swipe-token': 'tok' });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ relativeFile: 'src/theme.ts' });
  });

  it('starts a navigation job with the layout path, component name and allowed imports', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ jobId: 'job-nav' });
    }) as unknown as typeof fetch;
    const jobId = await startAppJob('http://127.0.0.1:4318', {
      kind: 'navigation',
      relativeFile: 'src/RootLayout.tsx',
      name: 'RootLayout',
      allowedImports: ['react-native', './screens/ShopScreen'],
    }, fetchFn);
    expect(jobId).toBe('job-nav');
    expect(calls[0].url).toBe('http://127.0.0.1:4318/app/navigation');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      relativeFile: 'src/RootLayout.tsx',
      name: 'RootLayout',
      allowedImports: ['react-native', './screens/ShopScreen'],
    });
  });

  it('surfaces server errors when starting a job fails', async () => {
    const fetchFn = (async () => jsonResponse({ error: 'source file not found: src/theme.ts' }, 404)) as unknown as typeof fetch;
    await expect(
      startAppJob('http://127.0.0.1:4318', { kind: 'theme', relativeFile: 'src/theme.ts' }, fetchFn),
    ).rejects.toThrow('Swipe: app job failed: source file not found: src/theme.ts');
  });

  it('streams versions and done events while polling with an increasing since', async () => {
    const polls: string[] = [];
    const snapshots = [
      { versions: [], dropped: 0, done: false, plan: null, question: null },
      { versions: [VERSION], dropped: 0, done: false, plan: null, question: null },
      { versions: [], dropped: 1, done: true, plan: null, question: null },
    ];
    let index = 0;
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      const href = String(url);
      if (init?.method === 'POST') return jsonResponse({ jobId: 'job-1' });
      polls.push(href);
      return jsonResponse(snapshots[Math.min(index++, snapshots.length - 1)]);
    }) as unknown as typeof fetch;
    const events = [];
    for await (const event of streamAppJob(
      { serverUrl: 'http://127.0.0.1:4318', payload: { kind: 'theme', relativeFile: 'src/theme.ts' } },
      { fetchFn },
    )) {
      events.push(event);
    }
    expect(events.map((event) => event.type)).toEqual(['version', 'done']);
    expect(events[0]).toMatchObject({ type: 'version', jobId: 'job-1', version: VERSION });
    expect(events[1]).toMatchObject({ type: 'done', jobId: 'job-1', readyCount: 1, dropped: 1 });
    expect(polls[0]).toContain('/jobs/job-1?since=0');
    expect(polls[polls.length - 1]).toContain('/jobs/job-1?since=1');
  });
});
