import { describe, expect, it } from 'bun:test';
import { createKeptScreenStore, keptScreenFrom, keptScreenStore, type KeptScreen } from './keptScreen';
import type { KeepResult } from './redesignClient';
import type { SwipeMeta } from './types';

const ROUTE = 'weekly';
const FILE = 'app/weekly.tsx';
const HOME = 'app/index.tsx';
const DIFF = 'diff --git a/app/weekly.tsx b/app/weekly.tsx\n+export default function WeeklyScreen() {}\n';

const LAYOUT_META: SwipeMeta = {
  id: 'app/_layout.tsx:RootLayout',
  file: '/project/app/_layout.tsx',
  relativeFile: 'app/_layout.tsx',
  name: 'RootLayout',
  signature: '',
  imports: [{ source: 'expo-router', module: { router: { push: () => {} } } }],
};

function keptFixture(route: string = ROUTE): KeptScreen {
  return { route, layoutMeta: LAYOUT_META, result: { file: `app/${route}.tsx`, diff: DIFF } };
}

describe('keptScreenFrom', () => {
  it('carries the route, the layout meta and the linked keep result', () => {
    const result: KeepResult = {
      file: FILE,
      files: [FILE, HOME],
      diff: DIFF,
      link: { file: HOME, ok: true },
    };

    expect(keptScreenFrom({ route: ROUTE, layoutMeta: LAYOUT_META, result })).toEqual({
      route: ROUTE,
      layoutMeta: LAYOUT_META,
      result: { file: FILE, files: [FILE, HOME], diff: DIFF, link: { file: HOME, ok: true } },
    });
  });

  it('keeps the not-linked reason and a failed pull request', () => {
    const result: KeepResult = {
      file: FILE,
      diff: DIFF,
      link: { file: HOME, ok: false, reason: 'app/index.tsx already links to /weekly' },
      pullRequest: { ok: false, error: 'working tree has uncommitted changes' },
    };

    expect(keptScreenFrom({ route: ROUTE, layoutMeta: null, result })).toEqual({
      route: ROUTE,
      layoutMeta: null,
      result: {
        file: FILE,
        diff: DIFF,
        link: { file: HOME, ok: false, reason: 'app/index.tsx already links to /weekly' },
        pullRequest: { ok: false, error: 'working tree has uncommitted changes' },
      },
    });
  });

  it('leaves out optional fields the server did not send', () => {
    const { result } = keptScreenFrom({ route: ROUTE, layoutMeta: null, result: { file: FILE, diff: '' } });

    expect(Object.keys(result).sort()).toEqual(['diff', 'file']);
  });
});

describe('createKeptScreenStore', () => {
  it('starts empty', () => {
    expect(createKeptScreenStore().get()).toBeNull();
  });

  it('returns the recorded screen and replaces it on the next record', () => {
    const store = createKeptScreenStore();
    const first = keptFixture('weekly');
    const second = keptFixture('promo');

    store.record(first);
    expect(store.get()).toBe(first);
    store.record(second);
    expect(store.get()).toBe(second);
  });

  it('forgets the screen on clear', () => {
    const store = createKeptScreenStore();
    store.record(keptFixture());

    store.clear();

    expect(store.get()).toBeNull();
  });

  it('notifies subscribers on record and clear, and stops after unsubscribe', () => {
    const store = createKeptScreenStore();
    const seen: Array<string | null> = [];
    const unsubscribe = store.subscribe(() => seen.push(store.get()?.route ?? null));

    store.record(keptFixture('weekly'));
    store.clear();
    unsubscribe();
    store.record(keptFixture('promo'));

    expect(seen).toEqual(['weekly', null]);
  });

  it('does not notify when clearing an empty store', () => {
    const store = createKeptScreenStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    store.clear();

    expect(calls).toBe(0);
  });

  // The panel that started Keep can be unmounted by Expo Router's remount
  // before the response lands; the panel that mounts next must still see it.
  it('outlives the subscriber that recorded it', () => {
    const store = createKeptScreenStore();
    const unsubscribeOld = store.subscribe(() => {});
    unsubscribeOld();
    const kept = keptFixture();

    store.record(kept);
    let restored: KeptScreen | null = null;
    store.subscribe(() => {
      restored = store.get();
    });

    expect(store.get()).toBe(kept);
    expect(restored).toBeNull();
  });
});

describe('keptScreenStore', () => {
  it('is one shared store', () => {
    const kept = keptFixture();
    keptScreenStore.record(kept);
    try {
      expect(keptScreenStore.get()).toBe(kept);
    } finally {
      keptScreenStore.clear();
    }
    expect(keptScreenStore.get()).toBeNull();
  });
});
