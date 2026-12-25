import type { OverlayFrame } from './designOverlay';
import type { FiberLike } from './fiberWalk';
import type { InstanceFrame } from './scrollIntoView';

// React keeps the props object of an element on the fiber it renders, so a side
// table finds the element's place without a prop the component could see.
const places = new WeakMap<object, string>();

// The Babel plugin puts this around the JSX of components.
export function swipeUsage<T>(element: T, place: string): T {
  const props = (element as { props?: unknown } | null | undefined)?.props;
  if (typeof props === 'object' && props !== null) places.set(props, place);
  return element;
}

export function usagePlaceOf(fiber: FiberLike | null | undefined): string | null {
  const props = fiber?.memoizedProps;
  return typeof props === 'object' && props !== null ? (places.get(props) ?? null) : null;
}

// What a delete takes off the screen: the tapped instance and the others drawn
// by the same JSX, such as the rows of a list.
export function deletedFrames(tapped: OverlayFrame, usage: string | undefined, others: readonly InstanceFrame[]): OverlayFrame[] {
  const same = usage === undefined ? [] : others.filter((other) => other.usage === usage);
  return [tapped, ...same.map(({ x, y, width, height }) => ({ left: x, top: y, width, height }))];
}
