import { mkdir, readFile, stat, utimes } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writeFileAtomic } from './atomicWrite';
import { discardBody, readCappedBody } from './boundedBody';
import { withDeadline } from './deadline';

export type RemoteFileErrorCode = 'network' | 'timeout' | 'invalid';
export type RemoteFileErrorFactory = (code: RemoteFileErrorCode, message: string) => Error;
export type RemoteFileMessages = {
  unreachable: string;
  http: (status: number) => string;
  broken: string;
  timeout: string;
  tooLarge: string;
  wrongType?: string;
};
export type FetchCappedBytesInput = {
  fetchFn: typeof fetch;
  url: string;
  maxBytes: number;
  timeoutMs: number;
  parent?: AbortSignal;
  makeError: RemoteFileErrorFactory;
  messages: RemoteFileMessages;
  contentTypes?: readonly string[];
};

// Errors made here pass through unchanged; any other failure while reading the body means it broke.
const issued = new WeakSet<Error>();

function fail(input: FetchCappedBytesInput, code: RemoteFileErrorCode, message: string): Error {
  const error = input.makeError(code, message);
  issued.add(error);
  return error;
}

function normalizeMediaType(value: string): string {
  return (value.split(';')[0] ?? '').trim().toLowerCase();
}

// Compares the media type only, so parameters such as charset never decide the match.
function isAllowedMediaType(header: string | null, allowed: readonly string[]): boolean {
  const type = normalizeMediaType(header ?? '');
  return type !== '' && allowed.some((entry) => normalizeMediaType(entry) === type);
}

async function requestBytes(input: FetchCappedBytesInput, signal: AbortSignal): Promise<Buffer> {
  const { fetchFn, url, maxBytes, messages } = input;
  if (signal.aborted) throw fail(input, 'timeout', messages.timeout);
  let response: Response;
  try {
    response = await fetchFn(url, { signal: signal as unknown as RequestInit['signal'], redirect: 'error' });
  } catch {
    throw fail(input, 'network', messages.unreachable);
  }
  if (response.status !== 200) {
    await discardBody(response);
    throw fail(input, 'network', messages.http(response.status));
  }
  if (input.contentTypes && !isAllowedMediaType(response.headers.get('content-type'), input.contentTypes)) {
    await discardBody(response);
    throw fail(input, 'invalid', messages.wrongType ?? messages.tooLarge);
  }
  const declaredLength = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await discardBody(response);
    throw fail(input, 'invalid', messages.tooLarge);
  }
  try {
    return await readCappedBody(response, signal, maxBytes, {
      tooLarge: () => fail(input, 'invalid', messages.tooLarge),
      timedOut: () => fail(input, 'timeout', messages.timeout),
    });
  } catch (error) {
    if (error instanceof Error && issued.has(error)) throw error;
    throw fail(input, 'network', messages.broken);
  }
}

// Aborts when either signal does. AbortSignal.any is avoided: the package supports Node 20.
function linkedSignal(signal: AbortSignal, parent: AbortSignal | undefined): AbortSignal {
  if (!parent) return signal;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || parent.aborted) {
    abort();
  } else {
    signal.addEventListener('abort', abort, { once: true });
    parent.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
}

// One deadline covers both the request and the body read; a parent signal can end it sooner.
export function fetchCappedBytes(input: FetchCappedBytesInput): Promise<Buffer> {
  return withDeadline(input.timeoutMs, (signal) => requestBytes(input, linkedSignal(signal, input.parent)), () =>
    input.makeError('timeout', input.messages.timeout),
  );
}

export async function readCached(path: string): Promise<{ bytes: Buffer; mtimeMs: number } | null> {
  try {
    const [bytes, info] = await Promise.all([readFile(path), stat(path)]);
    return { bytes, mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

// The cache is an optimisation: a folder that cannot be written never fails a request.
export async function writeCached(path: string, bytes: Uint8Array, timeMs: number): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFileAtomic(path, bytes);
    await utimes(path, timeMs / 1000, timeMs / 1000);
  } catch {}
}
