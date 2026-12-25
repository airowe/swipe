import * as React from 'react';

type Cell = {
  value?: unknown;
  deps?: readonly unknown[];
  setter?: unknown;
  cleanup?: (() => void) | void;
};
type PendingEffect = { cell: Cell; create: () => (() => void) | void };
type Update<S> = S | ((previous: S) => S);

const internals = (
  React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
  }
).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

function sameDeps(previous?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!previous || !next || previous.length !== next.length) return false;
  return previous.every((value, index) => Object.is(value, next[index]));
}

export type RenderedHook<T> = {
  readonly current: T;
  rerender: (next?: () => T) => void;
  unmount: () => void;
};

// Runs one component or hook body with React's hook contract (state, refs, memo,
// effects with cleanup) and no renderer: child elements are returned, not rendered.
export function renderHook<T>(body: () => T): RenderedHook<T> {
  const cells: Cell[] = [];
  let cursor = 0;
  let pending: PendingEffect[] = [];
  let render = body;
  let current: T;
  let mounted = true;
  let queued = false;

  const cell = (): Cell => {
    const index = cursor;
    cursor += 1;
    cells[index] ??= {};
    return cells[index];
  };
  const schedule = () => {
    if (!mounted || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (mounted) run();
    });
  };
  const memo = <V>(create: () => V, deps?: readonly unknown[]): V => {
    const slot = cell();
    if (!('value' in slot) || !sameDeps(slot.deps, deps)) {
      slot.value = create();
      slot.deps = deps;
    }
    return slot.value as V;
  };
  const effect = (create: PendingEffect['create'], deps?: readonly unknown[]) => {
    const slot = cell();
    if (sameDeps(slot.deps, deps)) return;
    slot.deps = deps;
    pending.push({ cell: slot, create });
  };
  const reducer = <S, A>(reduce: (state: S, action: A) => S, initial: S, init?: (value: S) => S) => {
    const slot = cell();
    if (!('value' in slot)) {
      slot.value = init ? init(initial) : initial;
      slot.setter = (action: A) => {
        const next = reduce(slot.value as S, action);
        if (Object.is(next, slot.value)) return;
        slot.value = next;
        schedule();
      };
    }
    return [slot.value, slot.setter];
  };

  const dispatcher = {
    useState: <S>(initial: S | (() => S)) =>
      reducer(
        (state: S, update: Update<S>) =>
          typeof update === 'function' ? (update as (previous: S) => S)(state) : update,
        initial as S,
        (value) => (typeof value === 'function' ? (value as () => S)() : value),
      ),
    useReducer: reducer,
    useRef: <V>(initial: V) => memo(() => ({ current: initial }), []),
    useMemo: memo,
    useCallback: <F>(callback: F, deps?: readonly unknown[]) => memo(() => callback, deps),
    useEffect: effect,
    useLayoutEffect: effect,
    useInsertionEffect: effect,
    useContext: (context: { _currentValue: unknown }) => context._currentValue,
    useSyncExternalStore: <S>(subscribe: (listener: () => void) => () => void, snapshot: () => S) => {
      effect(() => subscribe(schedule), [subscribe]);
      return snapshot();
    },
    useDebugValue: () => {},
  };

  function run(): void {
    const previous = internals.H;
    internals.H = dispatcher;
    cursor = 0;
    try {
      current = render();
    } finally {
      internals.H = previous;
    }
    const effects = pending;
    pending = [];
    for (const { cell: slot } of effects) slot.cleanup?.();
    for (const { cell: slot, create } of effects) slot.cleanup = create();
  }

  run();
  return {
    get current() {
      return current;
    },
    rerender(next) {
      if (next) render = next;
      run();
    },
    unmount() {
      mounted = false;
      for (const slot of cells) slot.cleanup?.();
    },
  };
}

type ElementLike = { props?: Record<string, unknown> & { children?: unknown } };

export function findElement(
  tree: unknown,
  matches: (props: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const found = findElement(child, matches);
      if (found) return found;
    }
    return null;
  }
  const props = (tree as ElementLike | null)?.props;
  if (typeof tree !== 'object' || !props) return null;
  if (matches(props)) return props;
  for (const value of Object.values(props)) {
    if (typeof value !== 'object' || value === null) continue;
    const found = findElement(value, matches);
    if (found) return found;
  }
  return null;
}
