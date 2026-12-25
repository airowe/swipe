import { describe, expect, it } from 'bun:test';
import {
  buildNavigationPrompt,
  buildThemePrompt,
  parseCandidateFiles,
  startAppJob,
  validateExtraFileCode,
  validateLayoutCode,
  validateThemeCode,
  type CandidateValidation,
} from './appJobs';

const THEME = `export type Theme = {
  colors: {
    background: string;
    surface: string;
    text: string;
  };
};

export const theme: Theme = {
  colors: {
    background: '#FAFAF9',
    surface: '#FFFFFF',
    text: '#111827',
  },
};
`;

const LAYOUT = `import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useTheme } from './themeRuntime';
import { ShopScreen } from './screens/ShopScreen';

const Tab = createBottomTabNavigator();

export function RootLayout() {
  const { colors } = useTheme();
  return (
    <NavigationContainer>
      <Tab.Navigator>
        <Tab.Screen name="Shop" component={ShopScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
`;

const INSTALLED = ['@react-navigation/native', '@react-navigation/bottom-tabs', '@react-navigation/drawer'];
const LAYOUT_IMPORTS = [
  '@react-navigation/native',
  '@react-navigation/bottom-tabs',
  '@react-navigation/drawer',
  './themeRuntime',
  './screens/ShopScreen',
];

describe('parseCandidateFiles', () => {
  it('reads multiple files marked with // file: lines', () => {
    const reply = [
      '```tsx',
      '// file: src/RootLayout.tsx',
      'export function RootLayout() { return null; }',
      '```',
      '',
      '```tsx',
      '// file: src/Menu.tsx',
      'export function Menu() { return null; }',
      '```',
    ].join('\n');
    expect(parseCandidateFiles(reply, 'src/RootLayout.tsx')).toEqual([
      { relativeFile: 'src/RootLayout.tsx', source: 'export function RootLayout() { return null; }' },
      { relativeFile: 'src/Menu.tsx', source: 'export function Menu() { return null; }' },
    ]);
  });

  it('uses the default file for an unmarked block next to a marked one', () => {
    const reply = ['```tsx', '// file: src/Menu.tsx', 'export const a = 1;', '```', '```tsx', 'export const b = 2;', '```'].join('\n');
    expect(parseCandidateFiles(reply, 'src/RootLayout.tsx')).toEqual([
      { relativeFile: 'src/Menu.tsx', source: 'export const a = 1;' },
      { relativeFile: 'src/RootLayout.tsx', source: 'export const b = 2;' },
    ]);
  });
});

describe('validateThemeCode', () => {
  const candidate = (colors: Record<string, string>, extra = '') => `export type Theme = {
  colors: {
    background: string;
    surface: string;
    text: string;
  };
};

export const theme: Theme = {
  colors: {
${Object.entries(colors)
  .map(([key, value]) => `    ${key}: '${value}',`)
  .join('\n')}
  },
};
${extra}`;

  it('accepts a theme with the same exports, keys and color strings', () => {
    const result = validateThemeCode({
      code: candidate({ background: '#0B1220', surface: '#111827', text: '#F9FAFB' }),
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.source).toContain("background: '#0B1220'");
      expect(result.compiled).toContain('exports.theme');
    }
  });

  it('rejects missing keys, extra keys, non-color values and changed exports', () => {
    const missing = validateThemeCode({
      code: candidate({ background: '#000000', surface: '#111111' } as never),
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toMatch(/missing key theme\.colors\.text/);

    const extra = validateThemeCode({
      code: candidate({ background: '#000000', surface: '#111111', text: '#222222', accent: '#333333' }),
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.reason).toMatch(/unexpected key theme\.colors\.accent/);

    const badColor = validateThemeCode({
      code: candidate({ background: '#000000', surface: '#111111', text: 'not a colour!' }),
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(badColor.ok).toBe(false);
    if (!badColor.ok) expect(badColor.reason).toMatch(/theme\.colors\.text/);

    const renamed = validateThemeCode({
      code: candidate({ background: '#000000', surface: '#111111', text: '#222222' }).replace(
        'export const theme',
        'export const palette',
      ),
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(renamed.ok).toBe(false);
    if (!renamed.ok) expect(renamed.reason).toMatch(/export/);

    const missingType = validateThemeCode({
      code: candidate({ background: '#000000', surface: '#111111', text: '#222222' }).replace(
        /export type Theme[\s\S]*?};\n\n/,
        '',
      ),
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(missingType.ok).toBe(false);
  });

  it('rejects package imports and broken syntax', () => {
    const imported = validateThemeCode({
      code: `import { x } from 'react-native';\n${candidate({ background: '#000000', surface: '#111111', text: '#222222' })}`,
      originalSource: THEME,
      filename: 'src/theme.ts',
    });
    expect(imported.ok).toBe(false);
    if (!imported.ok) expect(imported.reason).toMatch(/import not allowed/);

    const broken = validateThemeCode({ code: 'export const theme = {', originalSource: THEME, filename: 'src/theme.ts' });
    expect(broken.ok).toBe(false);
  });
});

describe('validateLayoutCode', () => {
  const options = {
    name: 'RootLayout',
    allowedImports: LAYOUT_IMPORTS,
    installed: INSTALLED,
    filename: 'src/RootLayout.tsx',
  };

  it('accepts a layout using allowed and installed modules, including hooks', () => {
    const code = `import { useState } from 'react';
import { Pressable } from 'react-native';
import { createDrawerNavigator } from '@react-navigation/drawer';
import { ShopScreen } from './screens/ShopScreen';

const Drawer = createDrawerNavigator();

export function RootLayout() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(!open)} />
      <Drawer.Navigator>
        <Drawer.Screen name="Shop" component={ShopScreen} />
      </Drawer.Navigator>
    </>
  );
}
`;
    const result = validateLayoutCode({ ...options, code });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.compiled).toContain('exports.RootLayout');
  });

  it('rejects imports that are not allowed or not installed and missing exports', () => {
    const notAllowed = validateLayoutCode({
      ...options,
      code: LAYOUT.replace("import { ShopScreen } from './screens/ShopScreen';", "import { ShopScreen } from './screens/ShopScreen';\nimport { AboutScreen } from './screens/AboutScreen';"),
    });
    expect(notAllowed.ok).toBe(false);
    if (!notAllowed.ok) expect(notAllowed.reason).toMatch(/import not allowed: \.\/screens\/AboutScreen/);

    const notInstalled = validateLayoutCode({
      ...options,
      allowedImports: [...LAYOUT_IMPORTS, '@react-navigation/material-top-tabs'],
      code: LAYOUT.replace(
        "import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';",
        "import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';\nimport { createMaterialTopTabNavigator } from '@react-navigation/material-top-tabs';",
      ),
    });
    expect(notInstalled.ok).toBe(false);
    if (!notInstalled.ok) expect(notInstalled.reason).toMatch(/import not installed: @react-navigation\/material-top-tabs/);

    const noExport = validateLayoutCode({
      ...options,
      code: LAYOUT.replace('export function RootLayout', 'function RootLayout'),
    });
    expect(noExport.ok).toBe(false);
    if (!noExport.ok) expect(noExport.reason).toMatch(/export/);
  });

  it('allows extra files to skip the component export requirement', () => {
    const helper = `import { Text } from 'react-native';\nexport const MenuItem = () => <Text>Menu</Text>;\n`;
    const result = validateLayoutCode({ ...options, code: helper, requireComponent: false });
    expect(result.ok).toBe(true);
  });
});

describe('modules a theme or layout loads without an import statement', () => {
  const LOADS = ["require('lodash')", "import('lodash')", 'require(`lodash`)', "(require as any)('lodash')"];
  const FONT = "require('../assets/Inter.ttf')";

  it.each([...LOADS, FONT])('rejects %s in a theme', (load) => {
    const code = `${THEME}const extra = ${load};\n`;
    const result = validateThemeCode({ code, originalSource: THEME, filename: 'src/theme.ts' });
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('import not allowed') });
  });

  it.each([...LOADS, FONT])('rejects %s in a layout', (load) => {
    const input = { name: 'RootLayout', allowedImports: LAYOUT_IMPORTS, installed: INSTALLED, filename: 'src/RootLayout.tsx' };
    const result = validateLayoutCode({ ...input, code: `${LAYOUT}const extra = ${load};\n`, originalSource: LAYOUT });
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('import not allowed') });
  });

  it('rejects import = require() in an extra file', () => {
    const result = validateExtraFileCode({
      code: "import extra = require('lodash');\nexport const a = extra;\n",
      filename: 'src/Menu.tsx',
      extraFiles: [],
      allowedPackages: ['react', 'react-native'],
      installed: [],
    });
    expect(result).toEqual({ ok: false, reason: 'import not allowed: lodash' });
  });

  it('keeps a font the original theme or layout already loads', () => {
    const theme = `${THEME}const font = ${FONT};\n`;
    expect(validateThemeCode({ code: theme, originalSource: theme, filename: 'src/theme.ts' })).toMatchObject({ ok: true });
    const layout = `${LAYOUT}const font = ${FONT};\n`;
    const input = { name: 'RootLayout', allowedImports: LAYOUT_IMPORTS, installed: INSTALLED, filename: 'src/RootLayout.tsx' };
    expect(validateLayoutCode({ ...input, code: layout, originalSource: layout })).toMatchObject({ ok: true });
  });
});

describe('prompts', () => {
  it('builds a theme prompt with the direction, shape rules and source', () => {
    const prompt = buildThemePrompt({ source: THEME, direction: 'Dark and high-contrast', filename: 'src/theme.ts' });
    expect(prompt).toContain('Dark and high-contrast');
    expect(prompt).toContain('src/theme.ts');
    expect(prompt).toContain('export const theme');
    expect(prompt).toContain('// file:');
    expect(prompt).toContain('color string literal');
  });

  it('builds a navigation prompt with the allowed imports, installed packages and direction', () => {
    const prompt = buildNavigationPrompt({
      name: 'RootLayout',
      source: LAYOUT,
      direction: 'Drawer menu',
      filename: 'src/RootLayout.tsx',
      allowedImports: LAYOUT_IMPORTS,
      installed: INSTALLED,
    });
    expect(prompt).toContain('Drawer menu');
    expect(prompt).toContain('export function RootLayout');
    expect(prompt).toContain('@react-navigation/drawer');
    expect(prompt).toContain('./screens/ShopScreen');
    expect(prompt).toContain('installed');
    expect(prompt).toContain('// file:');
  });
});

describe('startAppJob', () => {
  function validation(files: Array<{ relativeFile: string; source: string }>): CandidateValidation {
    return {
      ok: true,
      code: `exports.RootLayout = () => null;`,
      source: files[0].source,
      files: files.map((file) => ({ ...file, baseSource: null })),
    };
  }

  it('asks for every direction in parallel, streams versions as they finish and counts dropped replies', async () => {
    const prompts: string[] = [];
    const resolvers: Array<(reply: string) => void> = [];
    const job = startAppJob({
      name: 'RootLayout',
      directions: ['A', 'B', 'C', 'D'],
      ask: (prompt, direction) => {
        prompts.push(`${direction}: ${prompt}`);
        return new Promise<string>((resolve) => resolvers.push(resolve));
      },
      buildPrompt: (direction) => `prompt for ${direction}`,
      validate: (reply) => Promise.resolve(reply === 'bad' ? { ok: false, reason: 'nope' } : validation([{ relativeFile: 'src/RootLayout.tsx', source: reply }])),
    });
    expect(prompts).toEqual(['A: prompt for A', 'B: prompt for B', 'C: prompt for C', 'D: prompt for D']);
    resolvers[2]('reply C');
    const first = await job.waitForVersions(0, 100);
    expect(first.versions.map((version) => version.direction)).toEqual(['C']);
    expect(first.versions[0].index).toBe(0);
    expect(first.versions[0].files[0].source).toBe('reply C');
    resolvers[0]('bad');
    resolvers[1]('reply B');
    resolvers[3]('reply D');
    while (resolvers.length < 5) await Promise.resolve();
    expect(prompts[4]).toStartWith('A: prompt for A\n\nYour previous reply was rejected: nope\n');
    resolvers[4]('bad');
    await job.finished;
    const final = job.snapshot();
    expect(final.done).toBe(true);
    expect(final.dropped).toBe(1);
    expect(final.versions.map((version) => version.direction)).toEqual(['C', 'B', 'D']);
    expect(final.plan).toBeNull();
    expect(final.question).toBeNull();
  });

  it('re-asks a rejected direction once with the reason and reports only the final drop', async () => {
    const prompts: Array<{ direction: string; prompt: string }> = [];
    const drops: Array<[string, string]> = [];
    const job = startAppJob({
      name: 'theme',
      directions: ['Fixed', 'Broken'],
      ask: (prompt, direction) => {
        prompts.push({ direction, prompt });
        const attempt = prompts.filter((entry) => entry.direction === direction).length;
        return Promise.resolve(attempt === 1 || direction === 'Broken' ? `bad ${attempt}` : 'good');
      },
      buildPrompt: (direction) => `prompt for ${direction}`,
      validate: (reply) =>
        Promise.resolve(
          reply.startsWith('bad')
            ? { ok: false, reason: `${reply} keys differ` }
            : validation([{ relativeFile: 'src/theme.ts', source: reply }]),
        ),
      onDrop: (reason, direction) => drops.push([reason, direction]),
    });
    await job.finished;
    const note = 'Return the complete corrected file again in the same format, following every rule above.';
    expect(prompts.filter((entry) => entry.direction === 'Fixed').map((entry) => entry.prompt)).toEqual([
      'prompt for Fixed',
      `prompt for Fixed\n\nYour previous reply was rejected: bad 1 keys differ\n${note}`,
    ]);
    expect(prompts.filter((entry) => entry.direction === 'Broken')).toHaveLength(2);
    expect(drops).toEqual([['bad 2 keys differ', 'Broken']]);
    expect(job.snapshot()).toMatchObject({ dropped: 1, done: true });
    expect(job.snapshot().versions.map((version) => [version.index, version.direction])).toEqual([[0, 'Fixed']]);
  });
});

describe('validateLayoutCode module contract', () => {
  const defaultLayout = `import { NavigationContainer } from '@react-navigation/native';
import { ShopScreen } from './screens/ShopScreen';

export default function App() {
  return (
    <NavigationContainer>
      <ShopScreen />
    </NavigationContainer>
  );
}
`;

  const options = {
    name: 'App',
    allowedImports: ['@react-navigation/native', './screens/ShopScreen'],
    installed: ['@react-navigation/native'],
    filename: 'App.tsx',
    originalSource: defaultLayout,
  };

  it('rejects a layout that drops the original default export', () => {
    const named = `import { NavigationContainer } from '@react-navigation/native';
import { ShopScreen } from './screens/ShopScreen';

export function App() {
  return (
    <NavigationContainer>
      <ShopScreen />
    </NavigationContainer>
  );
}
`;
    const result = validateLayoutCode({ ...options, code: named });
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/default export/i) });
  });

  it('accepts a layout that keeps the default export', () => {
    const result = validateLayoutCode({ ...options, code: defaultLayout });
    expect(result.ok).toBe(true);
  });
});

describe('validateThemeCode with an object exported by name', () => {
  const PALETTE = `{ colors: { background: '#FFFFFF', text: '#101010' } }`;
  const forms: Array<[string, string, (object: string) => string]> = [
    ['export default <name>', 'default', (object) => `const palette = ${object};\nexport default palette;\n`],
    ['export default <object>', 'default', (object) => `export default ${object} as const;\n`],
    ['export { name }', 'palette', (object) => `const palette = ${object};\nexport { palette };\n`],
    ['export { name as other }', 'theme', (object) => `const palette = ${object};\nexport { palette as theme };\n`],
  ];
  const validate = (code: string, originalSource: string) =>
    validateThemeCode({ code, originalSource, filename: 'src/theme.ts' });

  it.each(forms)('checks the keys behind %s', (_form, name, write) => {
    const original = write(PALETTE);
    expect(validate(write(PALETTE.replace('#FFFFFF', '#000000')), original).ok).toBe(true);
    expect(validate(write(`{ colors: { background: '#000000' } }`), original)).toEqual({
      ok: false,
      reason: `theme: missing key ${name}.colors.text`,
    });
  });

  it('leaves an object that is not exported alone', () => {
    const write = (object: string) => `const base = ${object};\nexport const theme = { text: '#101010' };\n`;
    expect(validate(write(`{ ink: '#000000' }`), write(PALETTE)).ok).toBe(true);
  });
});
