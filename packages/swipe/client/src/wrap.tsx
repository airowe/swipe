import { useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { getCurrentView, recordProps, registerComponent, subscribe, type SwipeView } from './registry';
import type { SwipeImpl, SwipeMeta } from './types';

type SwipeHostProps = {
  componentId: string;
  impl: SwipeImpl;
  props: Record<string, unknown>;
};

// Calls the implementation as a plain function so its hooks belong to this
// stable host. Swapping the implementation keeps state while the hook
// signature matches, and the key remounts it when the signature changes.
function SwipeHost({ componentId, impl, props }: SwipeHostProps): ReactNode {
  recordProps(componentId, props);
  return impl(props) as ReactNode;
}

export function swipeWrap<P extends object>(
  component: ComponentType<P>,
  meta: SwipeMeta,
): ComponentType<P> {
  const original = component as unknown as SwipeImpl;
  registerComponent(meta, original);

  // One subscription and one snapshot function per component, not per render:
  // a new snapshot function would queue an effect on every render of the app.
  const originalView: SwipeView = { impl: original, signature: meta.signature };
  const currentView = () => getCurrentView(meta.id) ?? originalView;

  function SwipeWrapped(props: P): ReactNode {
    const { impl, signature } = useSyncExternalStore(subscribe, currentView);
    return (
      <SwipeHost
        key={signature}
        componentId={meta.id}
        impl={impl}
        props={props as Record<string, unknown>}
      />
    );
  }

  SwipeWrapped.displayName = `Swipe(${meta.name})`;
  Object.assign(SwipeWrapped, { __swipeMeta: meta });
  return SwipeWrapped as unknown as ComponentType<P>;
}
