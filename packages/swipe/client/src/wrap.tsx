import { useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { getCurrentImpl, getCurrentSignature, registerComponent, subscribe } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';

type SwipeHostProps = {
  impl: SwipeImpl;
  props: Record<string, unknown>;
};

// Calls the implementation as a plain function so its hooks belong to this
// stable host. Swapping the implementation keeps state while the hook
// signature matches, and the key remounts it when the signature changes.
function SwipeHost({ impl, props }: SwipeHostProps): ReactNode {
  return impl(props) as ReactNode;
}

export function swipeWrap<P extends object>(
  component: ComponentType<P>,
  meta: SwipeMeta,
): ComponentType<P> {
  const original = component as unknown as SwipeImpl;
  registerComponent(meta, original);

  function SwipeWrapped(props: P): ReactNode {
    const current = useSyncExternalStore(
      subscribe,
      () => getCurrentImpl(meta.id) ?? original,
    );
    const signature = useSyncExternalStore(
      subscribe,
      () => getCurrentSignature(meta.id) ?? meta.signature,
    );
    return <SwipeHost key={signature} impl={current} props={props as Record<string, unknown>} />;
  }

  SwipeWrapped.displayName = `Swipe(${meta.name})`;
  Object.assign(SwipeWrapped, { __swipeMeta: meta });
  return SwipeWrapped as unknown as ComponentType<P>;
}
