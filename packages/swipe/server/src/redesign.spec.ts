import { describe, expect, it } from 'bun:test';
import { startRedesignJob, type RedesignRequest } from './redesign';

const request: RedesignRequest = {
  componentId: 'src/components/Card.tsx#Card',
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: '',
  allowedImports: ['react-native'],
  complaint: 'plain and cramped, make me want to buy it',
};

const VALID = `import { View, Text } from 'react-native';
export function Card() { return <View><Text>hi</Text></View>; }`;

const LODASH_REPLY = `import { View } from 'react-native'; import { thing } from 'lodash'; export function Card() { return <View />; }`;

type Deferred = { resolve: (value: string) => void; reject: (error: Error) => void; promise: Promise<string> };

function deferred(): Deferred {
  let resolve!: (value: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { resolve, reject, promise };
}

describe('startRedesignJob', () => {
  it('streams each valid version as soon as it finishes, in completion order', async () => {
    const asks: Deferred[] = [];
    const prompts: Array<{ prompt: string; direction: string }> = [];
    const job = startRedesignJob({
      source: 'export function Card() {}',
      request,
      ask: (prompt, direction) => {
        if (direction === 'plan') return Promise.resolve('{"type":"plan","text":"Plan"}');
        prompts.push({ prompt, direction });
        const d = deferred();
        asks.push(d);
        return d.promise;
      },
    });

    expect(asks).toHaveLength(4);
    expect(new Set(prompts.map((p) => p.direction)).size).toBe(4);
    expect(prompts[0].prompt).toContain(request.complaint);

    asks[2].resolve(VALID);
    await Promise.resolve();
    await Promise.resolve();
    expect(job.snapshot().versions).toHaveLength(1);
    expect(job.snapshot().versions[0].direction).toBe(promptsDirection(prompts, 2));
    expect(job.snapshot().versions[0].index).toBe(0);
    expect(job.snapshot().done).toBe(false);

    asks[0].resolve(VALID);
    asks[1].resolve(VALID);
    asks[3].resolve(VALID);
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(4);
    expect(job.snapshot().done).toBe(true);
    expect(job.snapshot().dropped).toBe(0);
  });

  it('asks for a one-line plan alongside the four versions and streams it', async () => {
    const calls: Array<{ direction: string; prompt: string }> = [];
    const job = startRedesignJob({
      source: 'export function Card() {}',
      request,
      ask: (prompt, direction) => {
        calls.push({ prompt, direction });
        if (direction === 'plan') {
          return Promise.resolve('{"type":"plan","text":"Make the card warmer"}');
        }
        return Promise.resolve(VALID);
      },
    });
    await job.finished;
    expect(calls).toHaveLength(5);
    expect(calls.some((call) => call.direction === 'plan')).toBe(true);
    expect(job.snapshot().plan).toBe('Make the card warmer');
    expect(job.snapshot().question).toBeNull();
    expect(job.snapshot().versions).toHaveLength(4);
  });

  it('returns a clarifying question instead of versions when the request is unclear', async () => {
    const job = startRedesignJob({
      source: 'export function Card() {}',
      request: { ...request, complaint: 'make it better' },
      ask: (_prompt, direction) =>
        Promise.resolve(
          direction === 'plan'
            ? '{"type":"question","text":"What should feel better about it?"}'
            : VALID,
        ),
    });
    await job.finished;
    expect(job.snapshot().question).toBe('What should feel better about it?');
    expect(job.snapshot().plan).toBeNull();
    expect(job.snapshot().versions).toEqual([]);
    expect(job.snapshot().done).toBe(true);
  });

  it('forwards the attached image to the plan and version calls', async () => {
    const images: Array<{ direction: string; image: unknown }> = [];
    const image = { base64: 'aGVsbG8=', mimeType: 'image/jpeg' };
    const job = startRedesignJob({
      source: 'export function Card() {}',
      request: { ...request, image },
      ask: (_prompt, direction, attached) => {
        images.push({ direction, image: attached });
        return Promise.resolve(direction === 'plan' ? '{"type":"plan","text":"Plan"}' : VALID);
      },
    });
    await job.finished;
    expect(images).toHaveLength(5);
    for (const call of images) expect(call.image).toEqual(image);
  });

  it('drops versions that fail compile, import or hook checks and counts them', async () => {
    const replies = [
      'export function Card() { return <View>; }',
      `import { View } from 'react-native'; import { thing } from 'lodash'; export function Card() { return <View />; }`,
      `import { useState } from 'react'; import { View } from 'react-native'; export function Card() { useState(0); return <View />; }`,
      VALID,
    ];
    const directions = ['A', 'B', 'C', 'D'];
    const job = startRedesignJob({
      source: 'x',
      request,
      directions,
      ask: (_prompt, direction) =>
        Promise.resolve(direction === 'plan' ? '{"type":"plan","text":"Plan"}' : replies[directions.indexOf(direction)]),
    });
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(1);
    expect(job.snapshot().dropped).toBe(3);
    expect(job.snapshot().done).toBe(true);
  });

  it('keeps a version whose reply imports a name twice, with the imports merged', async () => {
    const duplicated = `import { View } from 'react-native';
import { Text, View } from 'react-native';
export function Card() { return <View><Text>hi</Text></View>; }`;
    const prompts: string[] = [];
    const drops: string[] = [];
    const job = startRedesignJob({
      source: 'export function Card() {}',
      request,
      directions: ['A'],
      ask: (_prompt, direction) => {
        if (direction === 'plan') return Promise.resolve('{"type":"plan","text":"Plan"}');
        prompts.push(direction);
        return Promise.resolve(duplicated);
      },
      onDrop: (reason) => drops.push(reason),
    });
    await job.finished;
    expect(drops).toEqual([]);
    expect(prompts).toEqual(['A']);
    expect(job.snapshot().dropped).toBe(0);
    const [version] = job.snapshot().versions;
    expect(version.source).toBe(
      "import { View, Text } from 'react-native';\nexport function Card() { return <View><Text>hi</Text></View>; }",
    );
    expect(version.code).toContain('exports.Card');
  });

  it('drops a version that changes the module contract before it is offered', async () => {
    const original = `import { View, Text } from 'react-native';
export default function Card() { return <View><Text>hi</Text></View>; }`;
    const namedOnly = `import { View, Text } from 'react-native';
export function Card() { return <View><Text>hi</Text></View>; }`;
    const keepsDefault = `import { View, Text } from 'react-native';
export default function Card() { return <View><Text>hi</Text></View>; }`;
    const replies = [namedOnly, keepsDefault, namedOnly, keepsDefault];
    const directions = ['A', 'B', 'C', 'D'];
    const job = startRedesignJob({
      source: original,
      request: { ...request, name: 'Card', allowedImports: ['react-native'] },
      directions,
      ask: (_prompt, direction) =>
        Promise.resolve(direction === 'plan' ? '{"type":"plan","text":"Plan"}' : replies[directions.indexOf(direction)]),
    });
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(2);
    expect(job.snapshot().dropped).toBe(2);
    for (const version of job.snapshot().versions) {
      expect(version.source).toContain('export default function Card');
    }
  });

  it('reports each dropped version with its reason and direction', async () => {
    const drops: Array<{ reason: string; direction: string }> = [];
    const directions = ['Warm', 'Bold'];
    const job = startRedesignJob({
      source: 'x',
      request,
      directions,
      ask: (_prompt, direction) => {
        if (direction === 'plan') return Promise.resolve('{"type":"plan","text":"Plan"}');
        if (direction === 'Bold') return Promise.reject(new Error('network down'));
        return Promise.resolve(LODASH_REPLY);
      },
      onDrop: (reason, direction) => drops.push({ reason, direction }),
    });
    await job.finished;
    expect(job.snapshot().dropped).toBe(2);
    expect(drops.sort((a, b) => a.direction.localeCompare(b.direction))).toEqual([
      { reason: 'ask failed: network down', direction: 'Bold' },
      { reason: 'import not allowed: lodash', direction: 'Warm' },
    ]);
  });

  it('re-asks a rejected direction once with the reason, but never the plan', async () => {
    const calls: Array<{ prompt: string; direction: string }> = [];
    const drops: string[] = [];
    const job = startRedesignJob({
      source: 'x',
      request,
      directions: ['Warm', 'Bold'],
      ask: (prompt, direction) => {
        calls.push({ prompt, direction });
        if (direction === 'plan') return Promise.resolve('{"type":"plan","text":"Plan"}');
        const attempt = calls.filter((call) => call.direction === direction).length;
        return Promise.resolve(direction === 'Warm' && attempt === 1 ? LODASH_REPLY : VALID);
      },
      onDrop: (reason) => drops.push(reason),
    });
    await job.finished;
    expect(calls.filter((call) => call.direction === 'plan')).toHaveLength(1);
    expect(calls.filter((call) => call.direction === 'Bold')).toHaveLength(1);
    const [first, retry] = calls.filter((call) => call.direction === 'Warm');
    expect(retry.prompt).toBe(
      `${first.prompt}\n\nYour previous reply was rejected: import not allowed: lodash\nReturn the complete corrected file again in the same format, following every rule above.`,
    );
    expect(drops).toEqual([]);
    expect(job.snapshot().dropped).toBe(0);
    expect(job.snapshot().versions.map((version) => version.index)).toEqual([0, 1]);
  });

  it('does not report kept versions as dropped', async () => {
    const drops: string[] = [];
    const job = startRedesignJob({
      source: 'x',
      request,
      ask: (_prompt, direction) =>
        Promise.resolve(direction === 'plan' ? '{"type":"plan","text":"Plan"}' : VALID),
      onDrop: (reason) => drops.push(reason),
    });
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(4);
    expect(drops).toEqual([]);
  });

  it('counts a rejected request as dropped', async () => {
    const job = startRedesignJob({
      source: 'x',
      request,
      ask: () => Promise.reject(new Error('network down')),
    });
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(0);
    expect(job.snapshot().dropped).toBe(4);
    expect(job.snapshot().done).toBe(true);
  });

  it('allows react and react-native imports by default', async () => {
    const job = startRedesignJob({
      source: 'x',
      request: { ...request, allowedImports: ['./Badge'] },
      ask: () => Promise.resolve(VALID),
    });
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(4);
  });

  it('resolves a waiter when a version arrives and times out when none do', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let askCount = 0;
    const job = startRedesignJob({
      source: 'x',
      request,
      ask: async (_prompt, direction) => {
        if (direction === 'plan') return '{"type":"plan","text":"Plan"}';
        askCount += 1;
        if (askCount === 1) {
          await gate;
          return VALID;
        }
        return new Promise<string>(() => {});
      },
    });

    const timedOut = await job.waitForVersions(0, 10);
    expect(timedOut.versions).toHaveLength(0);
    expect(timedOut.done).toBe(false);

    const waiting = job.waitForVersions(0, 1000);
    release();
    const arrived = await waiting;
    expect(arrived.versions).toHaveLength(1);
  });
});

function promptsDirection(
  prompts: Array<{ prompt: string; direction: string }>,
  index: number,
): string {
  return prompts[index].direction;
}
