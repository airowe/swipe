import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test';
import { createSwipeServer } from './server';
import type { AskFn } from './redesign';

// Real git commands can take longer than Bun's 5 s default on a loaded machine.
setDefaultTimeout(60_000);

const ORIGINAL = `import { View, Text } from 'react-native';

export function Card() {
  return <View><Text>old</Text></View>;
}
`;

const REDESIGN = `import { View, Text } from 'react-native';
export function Card() { return <View><Text>kept</Text></View>; }`;

const OTHER = `export const other = 1;\n`;

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    encoding: 'utf8',
  });
}

function makeRepo(card = ORIGINAL): string {
  const root = mkdtempSync(join(tmpdir(), 'swipe-keep-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/components'), { recursive: true });
  writeFileSync(join(root, 'src/components/Card.tsx'), card);
  writeFileSync(join(root, 'src/components/Other.tsx'), OTHER);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'initial');
  return root;
}

async function start(root: string, ask: AskFn = () => Promise.resolve(REDESIGN)) {
  const server = createSwipeServer({ root, ask, pollTimeoutMs: 50 });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${address.port}`, root };
}

async function startJob(base: string) {
  const response = await fetch(`${base}/redesign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      componentId: 'src/components/Card.tsx#Card',
      relativeFile: 'src/components/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native'],
      complaint: 'make it pop',
    }),
  });
  const { jobId } = (await response.json()) as { jobId: string };
  const snapshot = await finishedJob<{
    versions: Array<{ index: number; source: string }>;
    done: boolean;
  }>(base, jobId);
  expect(snapshot.done).toBe(true);
  return { jobId, snapshot };
}

// Polls like the app does, so a slow machine only needs more polls.
async function finishedJob<T>(base: string, jobId: string, headers: Record<string, string> = {}): Promise<T> {
  for (;;) {
    const snapshot = (await (await fetch(`${base}/jobs/${jobId}?since=0`, { headers })).json()) as T & { done: boolean };
    if (snapshot.done) return snapshot;
  }
}

async function postKeep(base: string, body: unknown) {
  return fetch(`${base}/keep`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('keep', () => {
  it('writes only the chosen component file as raw TSX and returns the git diff', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const { jobId, snapshot } = await startJob(base);
    expect(snapshot.versions[0].source).toBe(REDESIGN);

    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());

    const response = await postKeep(base, { jobId, versionIndex: 0 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; diff: string };
    expect(body.file).toBe('src/components/Card.tsx');
    expect(body.diff).toContain('-  return <View><Text>old</Text></View>;');
    expect(body.diff).toContain('+export function Card() { return <View><Text>kept</Text></View>; }');
    expect(body.diff).not.toContain('Other.tsx');

    expect(readFileSync(join(root, 'src/components/Card.tsx'), 'utf8')).toBe(`${REDESIGN}\n`);
    expect(readFileSync(join(root, 'src/components/Other.tsx'), 'utf8')).toBe(OTHER);
    expect(git(root, 'diff', '--name-only').trim()).toBe('src/components/Card.tsx');

    const printed = log.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(printed).toContain(body.diff);
  });

  it.each([
    ['no final newline', ORIGINAL.trimEnd(), REDESIGN],
    ['Windows line endings', ORIGINAL.replace(/\n/g, '\r\n'), `${REDESIGN}\n`.replace(/\n/g, '\r\n')],
    ['a byte order mark', `\uFEFF${ORIGINAL}`, `\uFEFF${REDESIGN}\n`],
  ])('writes a version of a file with %s in the same format', async (_label, original, expected) => {
    const root = makeRepo(original);
    const { base } = await start(root);
    const { jobId } = await startJob(base);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    expect((await postKeep(base, { jobId, versionIndex: 0 })).status).toBe(200);
    expect(readFileSync(join(root, 'src/components/Card.tsx'), 'utf8')).toBe(expected);
  });

  it('deletes a usage from a file without a final newline and adds none', async () => {
    const root = makeRepo();
    const page = (imports: string, jsx: string) =>
      `import { View } from 'react-native';\n${imports}\nexport const Page = () => (\n  <View>\n${jsx}  </View>\n);`;
    writeFileSync(join(root, 'src/Page.tsx'), page(`import { Card } from './components/Card';\n`, '    <Card />\n'));
    const { base } = await start(root);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const response = await fetch(`${base}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ relativeFile: 'src/components/Card.tsx', name: 'Card' }),
    });
    expect(response.status).toBe(200);
    expect(readFileSync(join(root, 'src/Page.tsx'), 'utf8')).toBe(page('', ''));
  });

  it('refuses to write when the file changed since the versions were made', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const { jobId } = await startJob(base);
    const edited = `${ORIGINAL}// edited by hand\n`;
    writeFileSync(join(root, 'src/components/Card.tsx'), edited);

    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());

    const response = await postKeep(base, { jobId, versionIndex: 0 });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/changed/i);
    expect(readFileSync(join(root, 'src/components/Card.tsx'), 'utf8')).toBe(edited);
    expect(log).not.toHaveBeenCalled();
  });

  it('drops a version that turns export default into a named export before Keep can write it', async () => {
    const root = makeRepo();
    const app = `import { View, Text } from 'react-native';

export default function App() {
  return <View><Text>app</Text></View>;
}
`;
    writeFileSync(join(root, 'App.tsx'), app);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'app');
    const named = `import { View, Text } from 'react-native';
export function App() { return <View><Text>kept</Text></View>; }`;
    const { base } = await start(root, () => Promise.resolve(named));
    const response = await fetch(`${base}/redesign`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        componentId: 'App.tsx#App',
        relativeFile: 'App.tsx',
        name: 'App',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'make it pop',
      }),
    });
    const { jobId } = (await response.json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: unknown[];
      dropped: number;
      done: boolean;
    }>(base, jobId);
    expect(snapshot.done).toBe(true);
    expect(snapshot.versions).toHaveLength(0);
    expect(snapshot.dropped).toBe(4);
    expect(readFileSync(join(root, 'App.tsx'), 'utf8')).toBe(app);
  });

  it('keeps a default-exported component atomically and leaves no temp file behind', async () => {
    const root = makeRepo();
    const fixed = `import { View, Text } from 'react-native';
export default function App() { return <View><Text>app</Text></View>; }
`;
    writeFileSync(join(root, 'App.tsx'), fixed);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'app');
    const kept = `import { View, Text } from 'react-native';
export default function App() { return <View><Text>kept</Text></View>; }`;
    const { base } = await start(root, () => Promise.resolve(kept));
    const response = await fetch(`${base}/redesign`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        componentId: 'App.tsx#App',
        relativeFile: 'App.tsx',
        name: 'App',
        signature: '',
        allowedImports: ['react-native'],
        complaint: 'make it pop',
      }),
    });
    const { jobId } = (await response.json()) as { jobId: string };
    const snapshot = await finishedJob<{
      versions: Array<{ source: string }>;
      done: boolean;
    }>(base, jobId);
    expect(snapshot.versions).toHaveLength(4);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const keep = await postKeep(base, { jobId, versionIndex: 0 });
    expect(keep.status).toBe(200);
    expect(readFileSync(join(root, 'App.tsx'), 'utf8')).toBe(`${kept}\n`);
    expect(readdirSync(root).filter((name) => name.includes('.swipe-tmp-'))).toEqual([]);
  });

  it('rejects an unknown job, an out-of-range version and a malformed body', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const { jobId } = await startJob(base);

    expect((await postKeep(base, { jobId: 'nope', versionIndex: 0 })).status).toBe(404);
    expect((await postKeep(base, { jobId, versionIndex: 9 })).status).toBe(400);
    expect((await postKeep(base, { jobId, versionIndex: -1 })).status).toBe(400);
    expect((await postKeep(base, { jobId, versionIndex: 'zero' })).status).toBe(400);
    expect(readFileSync(join(root, 'src/components/Card.tsx'), 'utf8')).toBe(ORIGINAL);
  });
});
