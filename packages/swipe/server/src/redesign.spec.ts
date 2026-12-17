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

  it('drops versions that fail compile, import or hook checks and counts them', async () => {
    const replies = [
      'export function Card() { return <View>; }',
      `import { View } from 'react-native'; import { thing } from 'lodash'; export function Card() { return <View />; }`,
      `import { useState } from 'react'; import { View } from 'react-native'; export function Card() { useState(0); return <View />; }`,
      VALID,
    ];
    let call = 0;
    const job = startRedesignJob({
      source: 'x',
      request,
      ask: () => Promise.resolve(replies[call++]),
    });
    await job.finished;
    expect(job.snapshot().versions).toHaveLength(1);
    expect(job.snapshot().dropped).toBe(3);
    expect(job.snapshot().done).toBe(true);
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
      ask: async () => {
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
