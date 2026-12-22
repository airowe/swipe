import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fetchCappedBytes,
  readCached,
  writeCached,
  type FetchCappedBytesInput,
  type RemoteFileErrorFactory,
  type RemoteFileMessages,
} from './remoteFile';

const FILE_URL = 'https://example.test/file.bin';
const MAX_BYTES = 8;
const LONG_TIMEOUT_MS = 10_000;
const STALL_TIMEOUT_MS = 20;
const NOT_FOUND = 404;
const MTIME_MS = 1_700_000_000_000;

const MESSAGES: RemoteFileMessages = {
  unreachable: 'unreachable',
  http: (status) => `http ${status}`,
  broken: 'broken',
  timeout: 'timeout',
  tooLarge: 'too large',
};

const makeError: RemoteFileErrorFactory = (code, message) => new Error(`${code}:${message}`);

type Call = { url: string; init?: RequestInit };

function recordingFetch(respond: (init?: RequestInit) => Promise<Response> | Response) {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond(init);
  }) as typeof fetch;
  return { fetchFn, calls };
}

function input(fetchFn: typeof fetch, overrides: Partial<FetchCappedBytesInput> = {}): FetchCappedBytesInput {
  return { fetchFn, url: FILE_URL, maxBytes: MAX_BYTES, timeoutMs: LONG_TIMEOUT_MS, makeError, messages: MESSAGES, ...overrides };
}

async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return (error as Error).message;
  }
  throw new Error('expected a rejection');
}

function trackedStream(chunks: Uint8Array[], options: { fail?: boolean; stall?: boolean } = {}) {
  const state = { cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (options.fail) controller.error(new Error('socket hang up'));
      else if (!options.stall) controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-remotefile-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('fetchCappedBytes', () => {
  it('returns the bytes of a 200 response under the cap and refuses redirects', async () => {
    const body = new Uint8Array([1, 2, 3]);
    const fake = recordingFetch(() => new Response(body));
    const bytes = await fetchCappedBytes(input(fake.fetchFn));
    expect([...bytes]).toEqual([...body]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.url).toBe(FILE_URL);
    expect(fake.calls[0]!.init?.redirect).toBe('error');
  });

  it('accepts a body of exactly the cap', async () => {
    const body = new Uint8Array(MAX_BYTES);
    const fake = recordingFetch(() => new Response(body));
    const bytes = await fetchCappedBytes(input(fake.fetchFn));
    expect(bytes.byteLength).toBe(MAX_BYTES);
  });

  it('discards the body of a non-200 response and reports the status', async () => {
    const { stream, state } = trackedStream([new Uint8Array([1])], { stall: true });
    const fake = recordingFetch(() => new Response(stream, { status: NOT_FOUND }));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn)));
    expect(message).toBe(`network:${MESSAGES.http(NOT_FOUND)}`);
    expect(state.cancelled).toBe(true);
  });

  it('reports a rejected fetch as unreachable', async () => {
    const fake = recordingFetch(() => Promise.reject(new TypeError('fetch failed')));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn)));
    expect(message).toBe(`network:${MESSAGES.unreachable}`);
  });

  it('refuses a declared length over the cap without reading the body', async () => {
    const touched = { read: false, cancelled: false };
    const response = {
      status: 200,
      headers: new Headers({ 'content-length': String(MAX_BYTES + 1) }),
      body: {
        cancel: async () => {
          touched.cancelled = true;
        },
        getReader: () => {
          touched.read = true;
          throw new Error('body was read');
        },
      },
      arrayBuffer: async () => {
        touched.read = true;
        return new ArrayBuffer(0);
      },
    } as unknown as Response;
    const fake = recordingFetch(() => response);
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn)));
    expect(message).toBe(`invalid:${MESSAGES.tooLarge}`);
    expect(touched).toEqual({ read: false, cancelled: true });
  });

  it('cancels a streamed body once it passes the cap', async () => {
    const half = new Uint8Array(MAX_BYTES / 2 + 1);
    const { stream, state } = trackedStream([half, half], { stall: true });
    const fake = recordingFetch(() => new Response(stream));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn)));
    expect(message).toBe(`invalid:${MESSAGES.tooLarge}`);
    expect(state.cancelled).toBe(true);
  });

  it('reports a body that fails mid-read as broken', async () => {
    const { stream } = trackedStream([new Uint8Array([1])], { fail: true });
    const fake = recordingFetch(() => new Response(stream));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn)));
    expect(message).toBe(`network:${MESSAGES.broken}`);
  });

  it('times out a stalled fetch and aborts its request', async () => {
    const fake = recordingFetch(() => new Promise<Response>(() => {}));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn, { timeoutMs: STALL_TIMEOUT_MS })));
    expect(message).toBe(`timeout:${MESSAGES.timeout}`);
    expect(fake.calls[0]!.init?.signal?.aborted).toBe(true);
  });

  it('times out before fetching when the parent signal is already aborted', async () => {
    const parent = new AbortController();
    parent.abort();
    const fake = recordingFetch(() => new Response(new Uint8Array([1])));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn, { parent: parent.signal })));
    expect(message).toBe(`timeout:${MESSAGES.timeout}`);
    expect(fake.calls).toHaveLength(0);
  });

  it('aborts the request and times out when the parent aborts mid-download', async () => {
    const parent = new AbortController();
    const state = { cancelled: false };
    // The parent aborts only once the body read is pending, so the download is genuinely under way.
    const stream = new ReadableStream<Uint8Array>(
      {
        pull() {
          setTimeout(() => parent.abort(), 0);
          return new Promise<void>(() => {});
        },
        cancel() {
          state.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const fake = recordingFetch(() => new Response(stream));
    const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn, { parent: parent.signal })));
    expect(message).toBe(`timeout:${MESSAGES.timeout}`);
    expect(fake.calls[0]!.init?.signal?.aborted).toBe(true);
    expect(state.cancelled).toBe(true);
  });

  describe('with a required content type', () => {
    const REQUIRED_TYPE = 'text/plain';
    const WRONG_TYPE_MESSAGES: RemoteFileMessages = { ...MESSAGES, wrongType: 'wrong type' };
    const BODY = new Uint8Array([1, 2, 3]);

    it('returns the bytes of a response with the required type', async () => {
      const fake = recordingFetch(() => new Response(BODY, { headers: { 'content-type': REQUIRED_TYPE } }));
      const bytes = await fetchCappedBytes(input(fake.fetchFn, { contentType: REQUIRED_TYPE }));
      expect([...bytes]).toEqual([...BODY]);
    });

    it('accepts the type in any case with parameters', async () => {
      const fake = recordingFetch(() => new Response(BODY, { headers: { 'content-type': 'TEXT/PLAIN; charset=utf-8' } }));
      const bytes = await fetchCappedBytes(input(fake.fetchFn, { contentType: REQUIRED_TYPE }));
      expect([...bytes]).toEqual([...BODY]);
    });

    it('discards the body of a response with another type and reports the wrong-type message', async () => {
      const { stream, state } = trackedStream([BODY], { stall: true });
      const fake = recordingFetch(() => new Response(stream, { headers: { 'content-type': 'text/html' } }));
      const message = await rejectionMessage(
        fetchCappedBytes(input(fake.fetchFn, { contentType: REQUIRED_TYPE, messages: WRONG_TYPE_MESSAGES })),
      );
      expect(message).toBe(`invalid:${WRONG_TYPE_MESSAGES.wrongType}`);
      expect(state.cancelled).toBe(true);
    });

    it('rejects a response with no content-type header', async () => {
      const response = new Response(BODY);
      response.headers.delete('content-type');
      const fake = recordingFetch(() => response);
      const message = await rejectionMessage(
        fetchCappedBytes(input(fake.fetchFn, { contentType: REQUIRED_TYPE, messages: WRONG_TYPE_MESSAGES })),
      );
      expect(message).toBe(`invalid:${WRONG_TYPE_MESSAGES.wrongType}`);
    });

    it('falls back to the too-large message when no wrong-type message is given', async () => {
      const fake = recordingFetch(() => new Response(BODY, { headers: { 'content-type': 'text/html' } }));
      const message = await rejectionMessage(fetchCappedBytes(input(fake.fetchFn, { contentType: REQUIRED_TYPE })));
      expect(message).toBe(`invalid:${MESSAGES.tooLarge}`);
    });

    it('does not check the type when none is required', async () => {
      const fake = recordingFetch(() => new Response(BODY, { headers: { 'content-type': 'text/html' } }));
      const bytes = await fetchCappedBytes(input(fake.fetchFn));
      expect([...bytes]).toEqual([...BODY]);
    });
  });
});

describe('readCached', () => {
  it('returns the bytes and modification time of an existing file', async () => {
    const path = join(tempDir(), 'cached.bin');
    const body = new Uint8Array([4, 5, 6]);
    await writeCached(path, body, MTIME_MS);
    const cached = await readCached(path);
    expect(cached).not.toBeNull();
    expect([...cached!.bytes]).toEqual([...body]);
    expect(cached!.mtimeMs).toBe(MTIME_MS);
  });

  it('returns null for a missing file', async () => {
    expect(await readCached(join(tempDir(), 'missing.bin'))).toBeNull();
  });
});

describe('writeCached', () => {
  it('creates parent folders, writes the bytes and sets the modification time', async () => {
    const path = join(tempDir(), 'a', 'b', 'cached.bin');
    await writeCached(path, new Uint8Array([7, 8]), MTIME_MS);
    expect(statSync(path).mtimeMs).toBe(MTIME_MS);
    expect([...(await readCached(path))!.bytes]).toEqual([7, 8]);
  });

  it('never throws when the path cannot be written', async () => {
    const blocker = join(tempDir(), 'blocker');
    writeFileSync(blocker, 'not a folder');
    const path = join(blocker, 'cache', 'cached.bin');
    await expect(writeCached(path, new Uint8Array([1]), MTIME_MS)).resolves.toBeUndefined();
    expect(await readCached(path)).toBeNull();
  });
});
