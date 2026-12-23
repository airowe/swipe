import { describe, expect, it } from 'bun:test';
import type { ReferenceImage } from './referenceImage';
import {
  fetchPoolStatus,
  fetchSwipeToken,
  keepVersion,
  pollRedesign,
  referencePayload,
  startRedesign,
  streamRedesign,
  type RedesignStartInput,
  type VersionPayload,
} from './redesignClient';

const input: RedesignStartInput = {
  serverUrl: 'http://127.0.0.1:4318',
  componentId: 'src/components/Card.tsx#Card',
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: '',
  allowedImports: ['react-native'],
  complaint: 'make it pop',
};

function version(index: number): VersionPayload {
  return {
    index,
    code: `exports.Card = function Card() { return null; };`,
    source: `export function Card() { return null; }`,
    signature: '',
    name: 'Card',
    direction: `direction ${index}`,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('redesign client', () => {
  it('posts the redesign request and returns the job id', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ jobId: 'job-1' });
    }) as typeof fetch;
    const jobId = await startRedesign(input, fetchFn);
    expect(jobId).toBe('job-1');
    expect(calls[0].url).toBe('http://127.0.0.1:4318/redesign');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({
      componentId: input.componentId,
      relativeFile: input.relativeFile,
      complaint: input.complaint,
    });
  });

  it('sends baseSource when building on a current version', async () => {
    const bodies: unknown[] = [];
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ jobId: 'job-1' });
    }) as typeof fetch;
    await startRedesign({ ...input, baseSource: 'export function Card() { return null; }' }, fetchFn);
    expect(bodies[0]).toMatchObject({ baseSource: 'export function Card() { return null; }' });
    expect(bodies[0]).not.toHaveProperty('serverUrl');
  });

  it('sends history, referenced versions and an attached image', async () => {
    const bodies: unknown[] = [];
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ jobId: 'job-1' });
    }) as typeof fetch;
    await startRedesign(
      {
        ...input,
        complaint: 'like 2 but darker',
        history: [{ role: 'user', text: 'plain' }],
        versions: [{ direction: 'Warm and editorial', source: 'export function Card() { return null; }' }],
        image: { base64: 'aGVsbG8=', mimeType: 'image/jpeg' },
      },
      fetchFn,
    );
    expect(bodies[0]).toMatchObject({
      complaint: 'like 2 but darker',
      history: [{ role: 'user', text: 'plain' }],
      versions: [{ direction: 'Warm and editorial' }],
      image: { base64: 'aGVsbG8=', mimeType: 'image/jpeg' },
    });
  });

  it('yields the plan and question events when the server sends them', async () => {
    let poll = 0;
    const fetchFn = (async (url: string | URL | Request) => {
      const href = String(url);
      if (href.endsWith('/redesign')) return jsonResponse({ jobId: 'job-1' });
      poll += 1;
      if (poll === 1) return jsonResponse({ versions: [], dropped: 0, done: false, plan: 'Make it warmer', question: null });
      return jsonResponse({ versions: [], dropped: 0, done: true, plan: 'Make it warmer', question: 'Which part?' });
    }) as typeof fetch;

    const events = [];
    for await (const event of streamRedesign(input, { fetchFn })) events.push(event);
    expect(events).toMatchObject([
      { type: 'plan', plan: 'Make it warmer' },
      { type: 'question', question: 'Which part?' },
      { type: 'done', readyCount: 0 },
    ]);
  });

  it('polls a job from a given version index', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string | URL | Request) => {
      urls.push(String(url));
      return jsonResponse({ versions: [version(1)], dropped: 0, done: false });
    }) as typeof fetch;
    const snapshot = await pollRedesign(input.serverUrl, 'job-1', 1, fetchFn);
    expect(urls).toEqual(['http://127.0.0.1:4318/jobs/job-1?since=1']);
    expect(snapshot.versions).toHaveLength(1);
  });

  it('throws when the server answers with an error', async () => {
    const fetchFn = (async () => jsonResponse({ error: 'nope' }, 500)) as unknown as typeof fetch;
    await expect(pollRedesign(input.serverUrl, 'job-1', 0, fetchFn)).rejects.toThrow(/nope|500/);
  });

  it('streams each version as soon as a poll returns it, then done', async () => {
    const sinceRequests: string[] = [];
    let poll = 0;
    const fetchFn = (async (url: string | URL | Request) => {
      const href = String(url);
      if (href.endsWith('/redesign')) return jsonResponse({ jobId: 'job-1' });
      sinceRequests.push(href);
      poll += 1;
      if (poll === 1) return jsonResponse({ versions: [version(0)], dropped: 0, done: false });
      return jsonResponse({ versions: [version(1), version(2), version(3)], dropped: 1, done: true });
    }) as typeof fetch;

    const events = [];
    for await (const event of streamRedesign(input, { fetchFn })) events.push(event);

    expect(sinceRequests).toEqual([
      'http://127.0.0.1:4318/jobs/job-1?since=0',
      'http://127.0.0.1:4318/jobs/job-1?since=1',
    ]);
    expect(events.map((event) => event.type)).toEqual([
      'version',
      'version',
      'version',
      'version',
      'done',
    ]);
    expect(events[0]).toMatchObject({ type: 'version', jobId: 'job-1', readyCount: 1, dropped: 0 });
    expect(events[4]).toMatchObject({ type: 'done', jobId: 'job-1', readyCount: 4, dropped: 1 });
  });

  it('passes an added component through a version and leaves plain versions without one', async () => {
    const added: NonNullable<VersionPayload['added']> = {
      relativeFile: 'src/components/PromoBanner.tsx',
      name: 'PromoBanner',
      source: 'export function PromoBanner() { return null; }',
      code: 'exports.PromoBanner = function PromoBanner() { return null; };',
      importSource: './PromoBanner',
    };
    const withAdded: VersionPayload = { ...version(1), added };
    const fetchFn = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/redesign')) return jsonResponse({ jobId: 'job-1' });
      return jsonResponse({ versions: [version(0), withAdded], dropped: 0, done: true });
    }) as typeof fetch;

    const versions: VersionPayload[] = [];
    for await (const event of streamRedesign(input, { fetchFn })) {
      if (event.type === 'version') versions.push(event.version);
    }

    expect(versions).toEqual([version(0), withAdded]);
    expect(versions[0]).not.toHaveProperty('added');
    expect(versions[1].added).toEqual(added);
  });

  it('posts the chosen version to keep and returns the file and diff', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ file: 'src/components/Card.tsx', diff: 'diff --git a/x b/x\n+kept' });
    }) as typeof fetch;

    const kept = await keepVersion(input.serverUrl, 'job-1', 2, fetchFn);
    expect(kept).toEqual({ file: 'src/components/Card.tsx', diff: 'diff --git a/x b/x\n+kept' });
    expect(calls[0].url).toBe('http://127.0.0.1:4318/keep');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ jobId: 'job-1', versionIndex: 2 });
  });

  it('reads worker pool readiness from the health endpoint', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string | URL | Request) => {
      urls.push(String(url));
      return jsonResponse({ ok: true, ready: false, warm: 2, total: 8 });
    }) as typeof fetch;
    expect(await fetchPoolStatus(input.serverUrl, fetchFn)).toEqual({
      ready: false,
      warm: 2,
      total: 8,
      mobbin: false,
    });
    expect(urls).toEqual(['http://127.0.0.1:4318/health']);
  });

  it.each([
    [{ ok: true, ready: true, warm: 8, total: 8, mobbin: true }, true],
    [{ ok: true, ready: true, warm: 8, total: 8 }, false],
    [{ ok: true, ready: true, warm: 8, total: 8, mobbin: 'yes' }, false],
  ])('reports whether Mobbin is enabled from health (%o)', async (health, expected) => {
    const fetchFn = (async () => jsonResponse(health)) as unknown as typeof fetch;
    expect((await fetchPoolStatus(input.serverUrl, fetchFn)).mobbin).toBe(expected);
  });

  it('includes inspiration in the redesign request only when the attached image has it', () => {
    const plain: ReferenceImage = { base64: 'aGVsbG8=', mimeType: 'image/png', width: 10, height: 20 };
    const inspiration = { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' };
    expect(referencePayload({ ...plain, notes: 'FRAME "Card"', inspiration })).toEqual({
      image: { base64: 'aGVsbG8=', mimeType: 'image/png' },
      referenceNotes: 'FRAME "Card"',
      inspiration,
    });
    expect(referencePayload(plain)).toEqual({ image: { base64: 'aGVsbG8=', mimeType: 'image/png' } });
    expect(referencePayload(null)).toEqual({});
  });

  it('sends inspiration in the redesign body when given', async () => {
    const bodies: unknown[] = [];
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ jobId: 'job-1' });
    }) as typeof fetch;
    const inspiration = { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/screen-1' };
    await startRedesign({ ...input, inspiration }, fetchFn);
    expect(bodies[0]).toMatchObject({ inspiration });
  });

  it.each([
    ['includes', { openUi: { id: '119' } }, { id: '119' }],
    ['omits', {}, undefined],
  ])('%s openUi in the redesign body', async (_label, extra, expected) => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return jsonResponse({ jobId: 'job-1' });
    }) as typeof fetch;
    await startRedesign({ ...input, ...extra }, fetchFn);
    expect(bodies[0].openUi).toEqual(expected);
    expect('openUi' in bodies[0]).toBe(expected !== undefined);
  });

  it('sends the token header on every request when a token is given', async () => {
    const headers: Array<Record<string, string>> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      headers.push((init?.headers ?? {}) as Record<string, string>);
      const href = String(url);
      if (href.endsWith('/redesign')) return jsonResponse({ jobId: 'job-1' });
      if (href.endsWith('/keep')) return jsonResponse({ file: 'src/Card.tsx', diff: '' });
      if (href.endsWith('/health')) return jsonResponse({ ok: true, ready: true, warm: 8, total: 8 });
      return jsonResponse({ versions: [version(0)], dropped: 0, done: true });
    }) as typeof fetch;

    await startRedesign({ ...input, token: 'tok' }, fetchFn);
    await pollRedesign(input.serverUrl, 'job-1', 0, fetchFn, 'tok');
    await keepVersion(input.serverUrl, 'job-1', 0, fetchFn, 'tok');
    await fetchPoolStatus(input.serverUrl, fetchFn, 'tok');
    expect(headers).toHaveLength(4);
    for (const header of headers) expect(header['x-swipe-token']).toBe('tok');
  });

  it('omits the token header when no token is given', async () => {
    const headers: Array<Record<string, string>> = [];
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      headers.push((init?.headers ?? {}) as Record<string, string>);
      return jsonResponse({ jobId: 'job-1' });
    }) as typeof fetch;
    await startRedesign(input, fetchFn);
    expect(headers[0]).not.toHaveProperty('x-swipe-token');
  });

  it('reads the LAN token from the Metro dev server', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string | URL | Request) => {
      urls.push(String(url));
      return new Response('abc123\n', { status: 200 });
    }) as typeof fetch;
    expect(await fetchSwipeToken('http://192.168.1.20:8081', fetchFn)).toBe('abc123');
    expect(urls).toEqual(['http://192.168.1.20:8081/swipe-token']);
  });

  it('returns null when Metro has no token or cannot be reached', async () => {
    const missing = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    expect(await fetchSwipeToken('http://127.0.0.1:8081', missing)).toBeNull();
    const broken = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(await fetchSwipeToken('http://127.0.0.1:8081', broken)).toBeNull();
    expect(await fetchSwipeToken(null)).toBeNull();
  });

  it('throws when the health check fails', async () => {
    const fetchFn = (async () => jsonResponse({ error: 'down' }, 503)) as unknown as typeof fetch;
    await expect(fetchPoolStatus(input.serverUrl, fetchFn)).rejects.toThrow(/down|503/);
  });

  it('throws the server error when keep is refused', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: 'Card.tsx changed since the versions were made' }, 409)) as unknown as typeof fetch;
    await expect(keepVersion(input.serverUrl, 'job-1', 0, fetchFn)).rejects.toThrow(/changed/);
  });
});
