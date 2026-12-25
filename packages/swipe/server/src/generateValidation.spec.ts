import { describe, expect, it } from 'bun:test';
import { hookSignature } from '../../shared/hookSignature';
import {
  candidateFilesProblem,
  MAX_GENERATED_FILES,
  validateGeneratedFiles,
  type GeneratedFile,
  type GeneratedValidation,
} from './generateValidation';

const COMPONENT_FILE = 'src/components/PromoBanner.tsx';
const COMPONENT = `import { Text, View } from 'react-native';

export function PromoBanner() {
  return (
    <View>
      <Text>Sale</Text>
    </View>
  );
}
`;

const PARENT_FILE = 'src/components/Card.tsx';
const PARENT = `import { useState } from 'react';
import { Text, View } from 'react-native';

export const CARD_HEIGHT = 120;

export default function Card() {
  const [open] = useState(false);
  return (
    <View>
      <Text>{open ? 'open' : 'closed'}</Text>
    </View>
  );
}
`;
const PARENT_SIGNATURE = hookSignature(PARENT);

const PARENT_WITH_CHILD = PARENT.replace(
  "import { Text, View } from 'react-native';",
  "import { Text, View } from 'react-native';\nimport { PromoBanner } from './PromoBanner';",
).replace('    </View>\n  );', '      <PromoBanner />\n    </View>\n  );');

function component(files: GeneratedFile[], overrides: Partial<Parameters<typeof validateGeneratedFiles>[0]> = {}) {
  return validateGeneratedFiles({
    files,
    mainFile: files[0]?.relativeFile ?? COMPONENT_FILE,
    allowedImports: [],
    installedPackages: [],
    ...overrides,
  });
}

function reasonOf(result: GeneratedValidation): string {
  if (result.ok) throw new Error('expected validation to fail');
  return result.reason;
}

describe('validateGeneratedFiles', () => {
  it('accepts a new component file that imports only react/react-native and exports the requested name', () => {
    const result = component([{ relativeFile: COMPONENT_FILE, source: COMPONENT }], {
      newComponentName: 'PromoBanner',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.compiled)).toEqual([COMPONENT_FILE]);
      expect(result.compiled[COMPONENT_FILE]).toContain('exports.PromoBanner');
    }
  });

  it.each([
    ['a traversal path', '../outside.tsx'],
    ['a nested traversal path', 'src/../../outside.tsx'],
    ['an absolute path', '/etc/passwd.ts'],
    ['a Windows absolute path', 'C:/project/a.tsx'],
    ['a node_modules path', 'node_modules/react-native/index.tsx'],
    ['a dot segment', 'src/./PromoBanner.tsx'],
    ['a markdown file', 'src/README.md'],
    ['a stylesheet', 'src/styles.css'],
    ['a path with spaces', 'src/Promo Banner.tsx'],
    ['an empty path', ''],
  ])('rejects %s', (_label, relativeFile) => {
    const reason = reasonOf(component([{ relativeFile, source: COMPONENT }], { mainFile: relativeFile }));
    expect(reason).toContain('path');
  });

  it('rejects package.json in screen and insert candidates', () => {
    const reason = reasonOf(
      component([
        { relativeFile: COMPONENT_FILE, source: COMPONENT },
        { relativeFile: 'package.json', source: '{"name":"x"}' },
      ]),
    );
    expect(reason).toMatch(/package\.json/);
  });

  it('rejects over-limit file counts and sizes', () => {
    const files = Array.from({ length: 3 }, (_, index) => ({
      relativeFile: `src/components/Part${index}.tsx`,
      source: `export function Part${index}() { return null; }\n`,
    }));
    expect(reasonOf(component(files, { maxFiles: 2 }))).toMatch(/too many files/);
    expect(reasonOf(component(files, { maxBytes: 40 }))).toMatch(/too large/);

    const file = { relativeFile: COMPONENT_FILE, source: `${COMPONENT}// é\n` };
    const bytes = Buffer.byteLength(file.source);
    expect(component([file], { maxFiles: 1, maxBytes: bytes }).ok).toBe(true);
    expect(reasonOf(component([file], { maxBytes: bytes - 1 }))).toMatch(/too large/);
  });

  it('applies the default caps of 12 files and 256 KB', () => {
    const thirteen = Array.from({ length: 13 }, (_, index) => ({
      relativeFile: `src/components/Part${index}.tsx`,
      source: `export function Part${index}() { return null; }\n`,
    }));
    expect(reasonOf(component(thirteen))).toMatch(/too many files/);
    const huge = `${COMPONENT}\n// ${'x'.repeat(256 * 1024)}\n`;
    expect(reasonOf(component([{ relativeFile: COMPONENT_FILE, source: huge }]))).toMatch(/too large/);
  });

  it('rejects duplicate files, no files and a main file that is not a candidate', () => {
    const file = { relativeFile: COMPONENT_FILE, source: COMPONENT };
    expect(reasonOf(component([file, file]))).toMatch(/duplicate/);
    expect(reasonOf(component([]))).toMatch(/no files/);
    expect(reasonOf(component([file], { mainFile: 'src/components/Other.tsx' }))).toMatch(/Other\.tsx/);
  });

  it.each([
    ['an import outside allowedImports and installed packages', "import { LinearGradient } from 'expo-linear-gradient';", /import not allowed: expo-linear-gradient/],
    ['a relative import outside the project', "import secrets from '../../../secrets';", /import not allowed: \.\.\/\.\.\/\.\.\/secrets/],
    ['a relative import to a missing file', "import { theme } from './theme';", /import not allowed: \.\/theme/],
    ['a re-export from a disallowed package', "export * from 'lodash';", /import not allowed: lodash/],
    ['a require() of a disallowed package', "const Haptics = require('expo-haptics');", /import not allowed: expo-haptics/],
    ['a dynamic import() of a disallowed package', "const load = () => import('expo-haptics');", /import not allowed: expo-haptics/],
    ['an optional require() of a disallowed package', "const Haptics = require?.('expo-haptics');", /import not allowed: expo-haptics/],
    ['import = require() of a disallowed package', "import Haptics = require('expo-haptics');", /import not allowed: expo-haptics/],
    ['a non-literal require()', "const name = 'fs';\nconst fs = require(name);", /non-literal require/],
  ])('rejects %s', (_label, importLine, expected) => {
    const reason = reasonOf(component([{ relativeFile: COMPONENT_FILE, source: `${importLine}\n${COMPONENT}` }]));
    expect(reason).toMatch(expected);
    expect(reason.startsWith(`${COMPONENT_FILE}: `)).toBe(true);
  });

  it.each([
    ['in allowedImports', { allowedImports: ['expo-linear-gradient'] }, "import { LinearGradient } from 'expo-linear-gradient';"],
    ['an installed package', { installedPackages: ['expo-linear-gradient'] }, "import { LinearGradient } from 'expo-linear-gradient';"],
    ['a subpath of an installed scoped package', { installedPackages: ['@expo/vector-icons'] }, "import Ionicons from '@expo/vector-icons/Ionicons';"],
    ['a relative import listed in allowedImports', { allowedImports: ['./tokens'] }, "import { tokens } from './tokens';"],
  ])('allows an import that is %s', (_label, overrides, importLine) => {
    const result = component([{ relativeFile: COMPONENT_FILE, source: `${importLine}\n${COMPONENT}` }], overrides);
    expect(result).toMatchObject({ ok: true });
  });

  it('allows relative imports to another candidate file or an existing project file', () => {
    const parts = `import { Text } from 'react-native';\nexport function BannerParts() { return <Text>parts</Text>; }\n`;
    const main = `import { BannerParts } from './BannerParts';\nimport { theme } from '../theme';\n${COMPONENT}`;
    const result = component(
      [
        { relativeFile: COMPONENT_FILE, source: main },
        { relativeFile: 'src/components/BannerParts.tsx', source: parts },
      ],
      { existingFiles: ['src/theme.ts'] },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(result.compiled).sort()).toEqual(['src/components/BannerParts.tsx', COMPONENT_FILE]);
  });

  it('ignores type-only imports when checking import sources', () => {
    const source = `import type { ReactNode } from 'some-types';\n${COMPONENT}`;
    expect(component([{ relativeFile: COMPONENT_FILE, source }]).ok).toBe(true);
  });

  it('rejects code that does not parse or compile, naming the file', () => {
    const reason = reasonOf(component([{ relativeFile: COMPONENT_FILE, source: 'export function PromoBanner( {' }]));
    expect(reason.startsWith(`${COMPONENT_FILE}: compile:`)).toBe(true);
  });

  it('checks JSON candidates parse', () => {
    const json = 'src/data/copy.json';
    expect(component([{ relativeFile: COMPONENT_FILE, source: COMPONENT }, { relativeFile: json, source: '{"title":"Sale"}' }]).ok).toBe(true);
    expect(reasonOf(component([{ relativeFile: COMPONENT_FILE, source: COMPONENT }, { relativeFile: json, source: '{nope' }]))).toMatch(
      /copy\.json: invalid JSON/,
    );
  });

  it.each([
    ['a different component name', COMPONENT.replace(/PromoBanner/g, 'OtherBanner')],
    ['a non-component export of the name', `export const PromoBanner = 5;\n`],
    ['an unnamed default export', `export default function () { return null; }\n`],
  ])('rejects a new component file with %s', (_label, source) => {
    const reason = reasonOf(component([{ relativeFile: COMPONENT_FILE, source }], { newComponentName: 'PromoBanner' }));
    expect(reason).toMatch(/PromoBanner/);
  });

  it.each([
    ['a named function export', COMPONENT],
    ['a named arrow export', `import { View } from 'react-native';\nexport const PromoBanner = () => <View />;\n`],
    ['a default function export with that name', `import { View } from 'react-native';\nexport default function PromoBanner() { return <View />; }\n`],
    ['a default export of a local component', `import { View } from 'react-native';\nfunction PromoBanner() { return <View />; }\nexport default PromoBanner;\n`],
  ])('accepts a new component exported as %s', (_label, source) => {
    expect(component([{ relativeFile: COMPONENT_FILE, source }], { newComponentName: 'PromoBanner' }).ok).toBe(true);
  });

  describe('with a parent', () => {
    const parent = { relativeFile: PARENT_FILE, originalSource: PARENT, name: 'Card', signature: PARENT_SIGNATURE };
    const withParent = (parentSource: string) =>
      validateGeneratedFiles({
        files: [{ relativeFile: PARENT_FILE, source: parentSource }],
        mainFile: PARENT_FILE,
        allowedImports: ['react', 'react-native'],
        installedPackages: [],
        existingFiles: [COMPONENT_FILE],
        parent,
      });

    it('preserves the parent module contract and hook signature when parent is given', () => {
      const ok = withParent(PARENT_WITH_CHILD);
      expect(ok.ok).toBe(true);
      if (ok.ok) expect(ok.compiled[PARENT_FILE]).toContain('PromoBanner');

      const named = PARENT_WITH_CHILD.replace('export default function Card()', 'export function Card()');
      expect(reasonOf(withParent(named))).toMatch(/default export/);

      const dropped = PARENT_WITH_CHILD.replace('export const CARD_HEIGHT', 'const CARD_HEIGHT');
      expect(reasonOf(withParent(dropped))).toMatch(/CARD_HEIGHT/);

      const extraHook = PARENT_WITH_CHILD.replace(
        '  const [open] = useState(false);',
        '  const [open] = useState(false);\n  const [other] = useState(1);',
      );
      expect(reasonOf(withParent(extraHook))).toMatch(/hook signature mismatch/);
    });

    it.each([
      ['an asset require', "const PHOTO = require('./photo.png');"],
      ['an optional require', "const extras = require?.('./extras');"],
      ['import = require', "import extras = require('./extras');"],
    ])('keeps %s the parent file already has', (_label, line) => {
      const result = validateGeneratedFiles({
        files: [{ relativeFile: PARENT_FILE, source: `${line}\n${PARENT_WITH_CHILD}` }],
        mainFile: PARENT_FILE,
        allowedImports: [],
        installedPackages: [],
        existingFiles: [COMPONENT_FILE],
        parent: { ...parent, originalSource: `${line}\n${PARENT}` },
      });
      expect(result).toMatchObject({ ok: true });
    });

    it('requires mainFile to be the parent file', () => {
      const result = validateGeneratedFiles({
        files: [
          { relativeFile: COMPONENT_FILE, source: COMPONENT },
          { relativeFile: PARENT_FILE, source: PARENT_WITH_CHILD },
        ],
        mainFile: COMPONENT_FILE,
        allowedImports: [],
        installedPackages: [],
        parent,
      });
      expect(reasonOf(result)).toMatch(/mainFile must be the parent file/);
    });
  });
});

describe('validateGeneratedFiles defaultExportFiles', () => {
  const ROUTE = 'app/index.tsx';
  const SECOND_ROUTE = 'app/stats.tsx';

  function routes(source: string, defaultExportFiles: readonly string[] = [ROUTE]) {
    return validateGeneratedFiles({
      files: [{ relativeFile: ROUTE, source }],
      mainFile: ROUTE,
      allowedImports: [],
      installedPackages: [],
      defaultExportFiles,
    });
  }

  it.each([
    ['a default-exported function', "import { Text } from 'react-native';\nexport default function Home() { return <Text>Hi</Text>; }"],
    ['a default-exported arrow', "import { Text } from 'react-native';\nexport default () => <Text>Hi</Text>;"],
    [
      'a local arrow exported as default',
      "import { Text } from 'react-native';\nconst Home = () => <Text>Hi</Text>;\nexport default Home;",
    ],
    [
      'a default export specifier',
      "import { Text } from 'react-native';\nfunction Home() { return <Text>Hi</Text>; }\nexport { Home as default };",
    ],
  ])('accepts %s', (_label, source) => {
    expect(routes(source).ok).toBe(true);
  });

  it.each([
    ['only a named export', "import { Text } from 'react-native';\nexport function Home() { return <Text>Hi</Text>; }"],
    ['a default-exported object', 'export default { title: "Home" };'],
    ['a default-exported JSX element', "import { Text } from 'react-native';\nexport default <Text>Hi</Text>;"],
  ])('rejects %s, naming the file', (_label, source) => {
    expect(reasonOf(routes(source))).toBe(`${ROUTE}: must default-export a component`);
  });

  it('requires every listed file to be in the candidate', () => {
    const source = "import { Text } from 'react-native';\nexport default function Home() { return <Text>Hi</Text>; }";
    expect(reasonOf(routes(source, [ROUTE, SECOND_ROUTE]))).toBe(`${SECOND_ROUTE}: must default-export a component`);
  });

  it('does not check files that are not listed', () => {
    const source = "import { Text } from 'react-native';\nexport function Home() { return <Text>Hi</Text>; }";
    expect(routes(source, []).ok).toBe(true);
  });
});

describe('candidateFilesProblem', () => {
  const file = (relativeFile: string) => ({ relativeFile, source: 'export const a = 1;' });
  const MAIN = 'src/app/(tabs)/_layout.tsx';

  it.each(['src/Menu.tsx', 'src/app/(tabs)/[id].tsx', 'src/@ui/_menu.jsx', 'src/config.ts'])('allows %s', (path) => {
    expect(candidateFilesProblem([file(MAIN), file(path)], MAIN)).toBeNull();
  });

  it.each(['src/.git/a.ts', 'Node_Modules/a/index.js', 'src/tailwind.config.ts', '+middleware.ts', 'src/a\u0000.ts'])(
    'refuses %j',
    (path) => {
      expect(candidateFilesProblem([file(MAIN), file(path)], MAIN)).toBe(`extra file not allowed: ${path}`);
    },
  );

  it('does not judge the path of the file the job was asked to change', () => {
    expect(candidateFilesProblem([file('babel.config.js')], 'babel.config.js')).toBeNull();
  });

  it('limits the number of files', () => {
    const files = Array.from({ length: MAX_GENERATED_FILES + 1 }, (_, index) => file(`src/F${index}.tsx`));
    expect(candidateFilesProblem(files, 'src/F0.tsx')).toContain('too many files');
  });
});
