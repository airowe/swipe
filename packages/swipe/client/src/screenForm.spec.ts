import { describe, expect, it } from 'bun:test';
import { isExpoRouterLayout, screenNoteOpen } from './screenForm';
import type { SwipeMeta } from './types';

const layoutAt = (relativeFile: string): SwipeMeta => ({
  id: 'layout',
  file: `/project/${relativeFile}`,
  relativeFile,
  name: 'RootLayout',
  signature: '',
  imports: [],
});

const ROUTER_LAYOUTS = ['app/_layout.tsx', 'src/app/_layout.tsx', 'app/_layout.js', '_layout.jsx'];
const NAVIGATION_LAYOUTS = ['App.tsx', 'src/RootLayout.tsx', 'app/layout.tsx', 'src/navigation/_layouts.tsx'];

describe('isExpoRouterLayout', () => {
  it.each(ROUTER_LAYOUTS)('treats %s as an Expo Router layout', (file) => {
    expect(isExpoRouterLayout(layoutAt(file))).toBe(true);
  });

  it.each(NAVIGATION_LAYOUTS)('treats %s as a React Navigation layout', (file) => {
    expect(isExpoRouterLayout(layoutAt(file))).toBe(false);
  });

  it('assumes Expo Router before the layout is known', () => {
    expect(isExpoRouterLayout(null)).toBe(true);
  });
});

describe('screenNoteOpen', () => {
  it.each(ROUTER_LAYOUTS)('hides the note by default for %s', (file) => {
    expect(screenNoteOpen(layoutAt(file), null)).toBe(false);
  });

  it.each(NAVIGATION_LAYOUTS)('shows the note by default for %s', (file) => {
    expect(screenNoteOpen(layoutAt(file), null)).toBe(true);
  });

  it('hides the note by default before the layout is known', () => {
    expect(screenNoteOpen(null, null)).toBe(false);
  });

  it.each([
    ['app/_layout.tsx', true],
    ['app/_layout.tsx', false],
    ['App.tsx', true],
    ['App.tsx', false],
  ] as const)('with the layout at %s, follows the Options toggle when it is %p', (file, toggled) => {
    expect(screenNoteOpen(layoutAt(file), toggled)).toBe(toggled);
  });
});
