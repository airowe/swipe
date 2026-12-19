import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { findLayoutFile, findThemeFile, inspectAppFiles } from './appFiles';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function makeTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'swipe-appfiles-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

const THEME = `export type Theme = { colors: { background: string; text: string } };
export const theme: Theme = { colors: { background: '#FFFFFF', text: '#111827' } };
`;

const LAYOUT = `import { View } from 'react-native';
export function RootLayout() { return <View />; }
`;

const APP = `export default function App() { return null; }
`;

describe('findThemeFile', () => {
  it('finds a theme file that exports colors and skips runtime files without color literals', () => {
    const root = makeTree({
      'src/theme.ts': THEME,
      'src/themeRuntime.ts': `import { theme } from './theme';
export function useTheme() { return theme; }
`,
      'src/components/Card.tsx': `export const Card = () => null; // #FFFFFF
`,
      'node_modules/pkg/theme.ts': THEME,
    });
    const found = findThemeFile(root);
    return found.then((result) => {
      expect(result).toEqual({ relativeFile: 'src/theme.ts', source: THEME });
    });
  });

  it('prefers theme over colors and shallower paths', () => {
    const root = makeTree({
      'src/design/colors.ts': THEME,
      'src/theme.ts': THEME,
      'other/palette.ts': THEME,
    });
    return findThemeFile(root).then((result) => {
      expect(result?.relativeFile).toBe('src/theme.ts');
    });
  });

  it('falls back to a colors file when no theme file exists', () => {
    const root = makeTree({ 'constants/Colors.ts': THEME });
    return findThemeFile(root).then((result) => {
      expect(result?.relativeFile).toBe('constants/Colors.ts');
    });
  });

  it('returns null when no theme-like file has colors', () => {
    const root = makeTree({ 'src/theme.ts': 'export const theme = { colors: {} };\n' });
    return findThemeFile(root).then((result) => {
      expect(result).toBeNull();
    });
  });
});

describe('findLayoutFile', () => {
  it('prefers a _layout file, then RootLayout, then App', () => {
    const root = makeTree({
      'App.tsx': APP,
      'src/RootLayout.tsx': LAYOUT,
      'app/_layout.tsx': `export default function Layout() { return null; }\n`,
    });
    return findLayoutFile(root).then((result) => {
      expect(result?.relativeFile).toBe('app/_layout.tsx');
      expect(result?.name).toBe('Layout');
    });
  });

  it('finds RootLayout over App and reads its exported component name', () => {
    const root = makeTree({
      'App.tsx': APP,
      'src/RootLayout.tsx': LAYOUT,
    });
    return findLayoutFile(root).then((result) => {
      expect(result).toEqual({ relativeFile: 'src/RootLayout.tsx', source: LAYOUT, name: 'RootLayout' });
    });
  });

  it('falls back to a default-exported App', () => {
    const root = makeTree({ 'App.tsx': APP });
    return findLayoutFile(root).then((result) => {
      expect(result).toEqual({ relativeFile: 'App.tsx', source: APP, name: 'App' });
    });
  });

  it('ignores files that do not export a component', () => {
    const root = makeTree({
      'src/RootLayout.tsx': 'export const helper = 1;\n',
      'App.tsx': 'export default function App() { return null; }\n',
    });
    return findLayoutFile(root).then((result) => {
      expect(result?.relativeFile).toBe('App.tsx');
    });
  });

  it('returns null when there is no layout candidate', () => {
    const root = makeTree({ 'src/other.ts': 'export const x = 1;\n' });
    return findLayoutFile(root).then((result) => {
      expect(result).toBeNull();
    });
  });
});

describe('inspectAppFiles', () => {
  it('returns both the theme and layout files', () => {
    const root = makeTree({ 'src/theme.ts': THEME, 'src/RootLayout.tsx': LAYOUT });
    return inspectAppFiles(root).then((result) => {
      expect(result.theme?.relativeFile).toBe('src/theme.ts');
      expect(result.layout?.relativeFile).toBe('src/RootLayout.tsx');
      expect(result.layout?.name).toBe('RootLayout');
    });
  });

  it('returns nulls when neither exists', () => {
    const root = makeTree({ 'src/other.ts': 'export const x = 1;\n' });
    return inspectAppFiles(root).then((result) => {
      expect(result).toEqual({ theme: null, layout: null });
    });
  });
});
