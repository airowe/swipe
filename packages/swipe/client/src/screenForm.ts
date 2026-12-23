import type { SwipeMeta } from './types';

// Matches the layout check behind screenKeepNote: an Expo Router root layout is
// a _layout file; anything else is a React Navigation root.
const EXPO_ROUTER_LAYOUT = /(^|\/)_layout\.[jt]sx?$/;

export function isExpoRouterLayout(layoutMeta: SwipeMeta | null): boolean {
  return layoutMeta === null || EXPO_ROUTER_LAYOUT.test(layoutMeta.relativeFile);
}

// The keep note stays behind the Options toggle unless Keep will do something
// other than write an Expo Router route; an explicit toggle always wins.
export function screenNoteOpen(layoutMeta: SwipeMeta | null, toggled: boolean | null): boolean {
  return toggled ?? !isExpoRouterLayout(layoutMeta);
}
