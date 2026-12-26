import { describe, expect, it } from 'bun:test';
import { validateExtraFileCode } from './appJobs';
import { analyzeBabelConfig, checkBabelModules } from './babelConfig';
import { exportsComponent, parseProgram } from './extract';
import { validateGeneratedFiles, type GeneratedFile } from './generateValidation';
import { scaffoldAppFiles, slugifyAppName } from './newAppTemplate';
import { analyzeRootComponent } from './rootComponent';
import { screenAllowedImports } from './screenJob';

const SWIPE_VERSION = '0.6.2';
const APP_NAME = 'My Shop';
const APP_SLUG = 'my-shop';

const EXPECTED_FILES = [
  '.gitignore',
  'app.json',
  'app/_layout.tsx',
  'app/index.tsx',
  'babel.config.js',
  'package.json',
  'src/theme.ts',
  'tsconfig.json',
];

const SCRIPT_EXTENSION = /\.(tsx?|jsx?)$/;
const ROUTE_FILES = ['app/_layout.tsx', 'app/index.tsx'];

function scaffold(): GeneratedFile[] {
  return scaffoldAppFiles({ name: APP_NAME, slug: APP_SLUG, swipeVersion: SWIPE_VERSION });
}

function fileSource(files: GeneratedFile[], relativeFile: string): string {
  const found = files.find((file) => file.relativeFile === relativeFile);
  if (!found) throw new Error(`missing scaffold file ${relativeFile}`);
  return found.source;
}

function installedPackages(files: GeneratedFile[]): string[] {
  const pkg = JSON.parse(fileSource(files, 'package.json'));
  return [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
}

describe('slugifyAppName', () => {
  it.each([
    ['My Shop', 'my-shop'],
    ['  Habit   Tracker!! ', 'habit-tracker'],
    ['shop_2026', 'shop-2026'],
    ['already-a-slug', 'already-a-slug'],
    ['Café', 'caf'],
  ])('slugifies %p to %p', (name, slug) => {
    expect(slugifyAppName(name)).toBe(slug);
  });

  it.each(['123', '', '   ', '---', '9lives', 'é'])('rejects %p, which has no leading letter', (name) => {
    expect(slugifyAppName(name)).toBeNull();
  });
});

describe('scaffoldAppFiles', () => {
  it('produces exactly the fixed scaffold paths with non-empty content', () => {
    const files = scaffold();
    expect(files.map((file) => file.relativeFile).sort()).toEqual(EXPECTED_FILES);
    for (const file of files) expect(file.source.trim().length).toBeGreaterThan(0);
  });

  it('is deterministic and ends every file with exactly one newline', () => {
    const first = scaffold();
    expect(scaffold()).toEqual(first);
    for (const file of first) {
      expect(file.source.endsWith('\n')).toBe(true);
      expect(file.source.endsWith('\n\n')).toBe(false);
    }
  });

  it('parses, compiles and imports only scaffold files or declared packages', () => {
    const files = scaffold();
    const installed = installedPackages(files);
    const paths = files.map((file) => file.relativeFile);
    for (const file of files) {
      if (file.relativeFile.endsWith('.json')) {
        expect(() => JSON.parse(file.source)).not.toThrow();
        continue;
      }
      if (!SCRIPT_EXTENSION.test(file.relativeFile) || file.relativeFile === 'babel.config.js') continue;
      const result = validateExtraFileCode({
        code: file.source,
        filename: file.relativeFile,
        extraFiles: paths,
        allowedPackages: ['react', 'react-native', ...installed],
        installed,
      });
      expect({ file: file.relativeFile, result: result.ok ? 'ok' : result.reason }).toEqual({
        file: file.relativeFile,
        result: 'ok',
      });
    }
  });

  it('passes the shared generated-file validator', () => {
    const files = scaffold();
    const result = validateGeneratedFiles({
      files: files.filter(
        (file) => file.relativeFile.startsWith('app/') || file.relativeFile.startsWith('src/'),
      ),
      mainFile: 'app/index.tsx',
      allowedImports: ['expo-router', 'expo-status-bar', 'react', 'react-native', ...installedPackages(files)],
      installedPackages: installedPackages(files),
    });
    expect(result.ok).toBe(true);
  });

  it('default-exports a component from every route file', () => {
    const files = scaffold();
    for (const route of ROUTE_FILES) {
      const program = parseProgram(fileSource(files, route));
      expect(program.body.some((statement) => statement.type === 'ExportDefaultDeclaration')).toBe(true);
    }
    expect(exportsComponent(parseProgram(fileSource(files, 'app/index.tsx')), 'HomeScreen')).toBe(true);
    expect(exportsComponent(parseProgram(fileSource(files, 'app/_layout.tsx')), 'RootLayout')).toBe(true);
  });

  it('wires SwipeProvider behind __DEV__ in app/_layout.tsx', () => {
    const analysis = analyzeRootComponent({
      source: fileSource(scaffold(), 'app/_layout.tsx'),
      file: 'app/_layout.tsx',
      isExpo: true,
      hasExpoAi: false,
    });
    expect(analysis).toEqual({ status: 'present', guarded: true, entry: 'expo-swipe', file: 'app/_layout.tsx' });
  });

  it('keeps Swipe out of a production bundle', () => {
    const layout = fileSource(scaffold(), 'app/_layout.tsx');
    expect(layout).toContain("__DEV__ ? require('expo-swipe').SwipeProvider : Fragment;");
    expect(layout).not.toMatch(/import[^;]*'expo-swipe/);
  });

  it('adds the Swipe Babel plugin and only references modules the scaffold installs', () => {
    const source = fileSource(scaffold(), 'babel.config.js');
    expect(analyzeBabelConfig(source, 'babel.config.js')).toEqual({ status: 'present', hasPlugin: true });
    const resolveAll = (name: string) => `/app/node_modules/${name}`;
    expect(checkBabelModules(source, 'babel.config.js', resolveAll, '/app')).toEqual({ status: 'resolved' });
    const resolveNone = () => null;
    const unresolved = checkBabelModules(source, 'babel.config.js', resolveNone, '/app');
    expect(unresolved.status).toBe('unresolved');
  });

  it('declares an Expo Router entry and the Swipe dev dependency at the CLI version', () => {
    const pkg = JSON.parse(fileSource(scaffold(), 'package.json'));
    expect(pkg).toMatchObject({
      name: APP_SLUG,
      version: '0.1.0',
      private: true,
      main: 'expo-router/entry',
    });
    expect(Object.keys(pkg.scripts).sort()).toEqual(['android', 'ios', 'start', 'web']);
    expect(pkg.dependencies).toEqual({
      expo: '~58.1.4',
      'expo-constants': '~58.0.16',
      'expo-linking': '~58.0.17',
      'expo-router': '~58.1.1',
      'expo-status-bar': '~58.0.6',
      react: '19.3.0',
      'react-dom': '19.3.0',
      'react-native': '0.88.2',
      'react-native-safe-area-context': '~5.11.1',
      'react-native-screens': '~4.31.0',
      'react-native-web': '~0.21.4',
    });
    expect(pkg.devDependencies).toEqual({
      '@types/react': '~19.3.0',
      'expo-swipe': `^${SWIPE_VERSION}`,
      typescript: '~6.0.3',
    });
  });

  it('pins react-dom to exactly the react version, as expo-router peers require', () => {
    const { dependencies } = JSON.parse(fileSource(scaffold(), 'package.json'));
    expect(dependencies.react).toMatch(/^\d+\.\d+\.\d+$/);
    expect(dependencies['react-dom']).toBe(dependencies.react);
  });

  it('hides the Stack header for every route', () => {
    expect(fileSource(scaffold(), 'app/_layout.tsx')).toContain('<Stack screenOptions={{ headerShown: false }} />');
  });

  it('gives New screen react-native-safe-area-context through the layout imports', () => {
    expect(screenAllowedImports(fileSource(scaffold(), 'app/_layout.tsx'))).toEqual([
      'react',
      'react-native',
      'expo-router',
      'react-native-safe-area-context',
    ]);
  });

  it('configures app.json with the name, slug and scheme and no asset paths', () => {
    const { expo } = JSON.parse(fileSource(scaffold(), 'app.json'));
    expect(expo).toEqual({
      name: APP_NAME,
      slug: APP_SLUG,
      scheme: APP_SLUG,
      version: '1.0.0',
      orientation: 'portrait',
      userInterfaceStyle: 'automatic',
      plugins: ['expo-router'],
    });
    for (const assetKey of ['icon', 'splash', 'adaptiveIcon', 'favicon']) {
      expect(JSON.stringify(expo)).not.toContain(`"${assetKey}"`);
    }
  });

  it('formats JSON files with two spaces and a trailing newline', () => {
    const files = scaffold();
    for (const name of ['package.json', 'app.json', 'tsconfig.json']) {
      const source = fileSource(files, name);
      expect(source).toBe(`${JSON.stringify(JSON.parse(source), null, 2)}\n`);
    }
    expect(JSON.parse(fileSource(files, 'tsconfig.json'))).toEqual({
      extends: 'expo/tsconfig.base',
      compilerOptions: { strict: true },
    });
  });

  it('ignores dependencies, Expo state, the Swipe token and build output', () => {
    const lines = fileSource(scaffold(), '.gitignore').split('\n').filter(Boolean);
    expect(lines).toEqual(['node_modules/', '.expo/', '.swipe-token', 'dist/', 'web-build/']);
  });

  it('exposes a theme with the documented color, spacing and radius keys', () => {
    const source = fileSource(scaffold(), 'src/theme.ts');
    for (const key of ['background', 'surface', 'text', 'textMuted', 'accent', 'border', 'sm', 'md', 'lg', 'card']) {
      expect(source).toMatch(new RegExp(`\\b${key}:`));
    }
    const program = parseProgram(source);
    expect(program.body.some((statement) => statement.type === 'ExportDefaultDeclaration')).toBe(true);
  });

  it('uses the app name in package and app config without breaking JSON', () => {
    const files = scaffoldAppFiles({ name: 'Quote "Shop"', slug: 'quote-shop', swipeVersion: SWIPE_VERSION });
    expect(JSON.parse(fileSource(files, 'app.json')).expo.name).toBe('Quote "Shop"');
  });
});
