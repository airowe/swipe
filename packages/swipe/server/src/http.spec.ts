import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { dispatchRoutes, gitDiff, postRoutes, type RouteHandler, type ServerContext } from './http';

const ctx = {} as ServerContext;
const res = {} as ServerResponse;

function request(method: string): IncomingMessage {
  return { method } as IncomingMessage;
}

function urlFor(pathname: string): URL {
  return new URL(pathname, 'http://127.0.0.1');
}

function recordingHandler(name: string, answers: boolean, calls: string[]): RouteHandler {
  return async () => {
    calls.push(name);
    return answers;
  };
}

describe('dispatchRoutes', () => {
  it('stops at the first handler that answers', async () => {
    const calls: string[] = [];
    const handlers = [
      recordingHandler('first', false, calls),
      recordingHandler('second', true, calls),
      recordingHandler('third', true, calls),
    ];

    const handled = await dispatchRoutes(handlers, ctx, request('POST'), res, urlFor('/any'));

    expect(handled).toBe(true);
    expect(calls).toEqual(['first', 'second']);
  });

  it('tries every handler in order and reports false when none answers', async () => {
    const calls: string[] = [];
    const handlers = ['a', 'b', 'c'].map((name) => recordingHandler(name, false, calls));

    const handled = await dispatchRoutes(handlers, ctx, request('GET'), res, urlFor('/missing'));

    expect(handled).toBe(false);
    expect(calls).toEqual(['a', 'b', 'c']);
  });

  it('passes the same context, request, response and url to each handler', async () => {
    const req = request('POST');
    const url = urlFor('/keep');
    const seen: unknown[][] = [];
    const handler: RouteHandler = async (...args) => {
      seen.push(args);
      return false;
    };

    await dispatchRoutes([handler, handler], ctx, req, res, url);

    expect(seen).toEqual([
      [ctx, req, res, url],
      [ctx, req, res, url],
    ]);
  });
});

describe('postRoutes', () => {
  const routedPath = '/redesign';

  function tableWith(calls: string[]): RouteHandler {
    return postRoutes({
      [routedPath]: async () => {
        calls.push(routedPath);
      },
    });
  }

  it('runs the handler for a POST to its exact path', async () => {
    const calls: string[] = [];

    const handled = await tableWith(calls)(ctx, request('POST'), res, urlFor(routedPath));

    expect(handled).toBe(true);
    expect(calls).toEqual([routedPath]);
  });

  it.each([
    ['GET', routedPath],
    ['PUT', routedPath],
    ['POST', `${routedPath}/extra`],
    ['POST', '/redesig'],
    ['POST', '/constructor'],
    ['POST', '/__proto__'],
  ])('passes on %s %s', async (method, pathname) => {
    const calls: string[] = [];

    const handled = await tableWith(calls)(ctx, request(method), res, urlFor(pathname));

    expect(handled).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('gitDiff with Expo Router file names', () => {
  // As a glob, app/[id].tsx also matches app/i.tsx and app/d.tsx.
  const ROUTE = 'app/[id].tsx';
  const LOOKALIKE = 'app/i.tsx';
  let root: string;

  function git(...args: string[]): string {
    return execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      encoding: 'utf8',
    });
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'swipe-git-diff-'));
    mkdirSync(join(root, 'app'));
    writeFileSync(join(root, LOOKALIKE), 'lookalike\n');
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'initial');
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('shows a new route next to a tracked file its name matches as a glob', async () => {
    writeFileSync(join(root, ROUTE), 'new route\n');
    const diff = await gitDiff(root, ROUTE);
    expect(diff).toContain('+new route');
    expect(git('status', '--porcelain')).toBe(`?? ${ROUTE}\n`);
  });

  it('leaves the other file out of the diff and out of the index reset', async () => {
    writeFileSync(join(root, ROUTE), 'new route\n');
    writeFileSync(join(root, LOOKALIKE), 'developer edit\n');
    git('add', LOOKALIKE);
    writeFileSync(join(root, LOOKALIKE), 'developer edit 2\n');
    const diff = await gitDiff(root, ROUTE);
    expect(diff).toContain('+new route');
    expect(diff).not.toContain('developer edit');
    expect(git('diff', '--cached', '--name-only')).toBe(`${LOOKALIKE}\n`);
  });
});
