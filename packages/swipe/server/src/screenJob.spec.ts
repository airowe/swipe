import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { scaffoldAppFiles } from './newAppTemplate';
import { buildScreenPrompt, openUiLines, type PromptOpenUi } from './prompt';
import {
  findRouterRoot,
  findScreenTarget,
  screenAllowedImports,
  screenComponentName,
  startScreenJob,
  type ScreenJobRequest,
} from './screenJob';

const ROOT = '/project';
const TARGET = 'app/promo.tsx';
const LAYOUT = `import type { ReactNode } from 'react';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Theme } from '@react-navigation/native';
import { colors } from '../src/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <Stack />
    </SafeAreaProvider>
  );
}
`;
const SCREEN = `import { Text, View } from 'react-native';
import { Link } from 'expo-router';

export default function PromoScreen() {
  return (
    <View>
      <Text>Summer sale</Text>
      <Link href="/">Home</Link>
    </View>
  );
}
`;
const DIRECTIONS = ['Bold', 'Warm', 'Playful', 'Minimal'] as const;

function request(overrides: Partial<ScreenJobRequest> = {}): ScreenJobRequest {
  return {
    prompt: 'a promo page with a headline and a button',
    route: 'promo',
    relativeFile: TARGET,
    componentName: 'PromoScreen',
    allowedImports: screenAllowedImports(LAYOUT),
    ...overrides,
  };
}

describe('findRouterRoot', () => {
  const cases: Array<[string, string[], ReturnType<typeof findRouterRoot>]> = [
    ['app/_layout.tsx', ['app/_layout.tsx'], { dir: 'app', layoutFile: 'app/_layout.tsx' }],
    ['src/app/_layout.tsx', ['src/app/_layout.tsx'], { dir: 'src/app', layoutFile: 'src/app/_layout.tsx' }],
    ['both, app/ first', ['app/_layout.tsx', 'src/app/_layout.tsx'], { dir: 'app', layoutFile: 'app/_layout.tsx' }],
    ['neither (React Navigation App.tsx)', ['App.tsx', 'src/navigation/RootNavigator.tsx'], null],
    ['a layout that is not TSX', ['app/_layout.js'], null],
  ];
  for (const [label, files, expected] of cases) {
    it(`detects ${label}`, () => {
      const present = new Set(files.map((file) => join(ROOT, file)));
      expect(findRouterRoot(ROOT, (path) => present.has(path))).toEqual(expected);
    });
  }
});

describe('findScreenTarget', () => {
  const RN_LAYOUT = `import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
const Tab = createBottomTabNavigator();
export function RootLayout() {
  return <Tab.Navigator><Tab.Screen name="Shop" component={Shop} /></Tab.Navigator>;
}
`;
  const NO_NAVIGATOR = `export default function App() {\n  return <NavigationContainer />;\n}\n`;
  type Layout = { relativeFile: string; source: string; name: string } | null;
  const cases: Array<[string, string[], Layout, Awaited<ReturnType<typeof findScreenTarget>>]> = [
    [
      'Expo Router before any other layout',
      ['app/_layout.tsx'],
      { relativeFile: 'src/RootLayout.tsx', source: RN_LAYOUT, name: 'RootLayout' },
      { kind: 'expo-router', dir: 'app', layoutFile: 'app/_layout.tsx' },
    ],
    [
      'Expo Router under src/app',
      ['src/app/_layout.tsx'],
      null,
      { kind: 'expo-router', dir: 'src/app', layoutFile: 'src/app/_layout.tsx' },
    ],
    [
      'a React Navigation layout that renders a navigator',
      [],
      { relativeFile: 'src/RootLayout.tsx', source: RN_LAYOUT, name: 'RootLayout' },
      { kind: 'react-navigation', layoutFile: 'src/RootLayout.tsx', navigator: 'Tab' },
    ],
    ['a layout without a navigator', [], { relativeFile: 'App.tsx', source: NO_NAVIGATOR, name: 'App' }, null],
    ['no layout at all', [], null, null],
  ];
  for (const [label, files, found, expected] of cases) {
    it(`finds ${label}`, async () => {
      const present = new Set(files.map((file) => join(ROOT, file)));
      const target = await findScreenTarget(ROOT, {
        exists: (path) => present.has(path),
        findLayout: async () => found,
      });
      expect(target).toEqual(expected);
    });
  }
});

describe('screenComponentName', () => {
  const cases: Array<[string, string]> = [
    ['promo', 'PromoScreen'],
    ['promo-page', 'PromoPageScreen'],
    ['new-screen', 'NewScreen'],
    ['a--b-', 'ABScreen'],
    ['404', 'Route404Screen'],
  ];
  for (const [route, name] of cases) {
    it(`names route ${route} ${name}`, () => {
      expect(screenComponentName(route)).toBe(name);
    });
  }
});

describe('screenAllowedImports', () => {
  it('allows react, react-native and the root layout package imports, not relative or type-only ones', () => {
    expect(screenAllowedImports(LAYOUT)).toEqual(['react', 'react-native', 'expo-router', 'react-native-safe-area-context']);
  });

  it('falls back to react and react-native when the layout does not parse', () => {
    expect(screenAllowedImports('export default function (')).toEqual(['react', 'react-native']);
  });
});

describe('buildScreenPrompt', () => {
  const prompt = buildScreenPrompt({
    appName: 'Shop',
    layoutSource: LAYOUT,
    allowedImports: ['react', 'react-native', 'expo-router'],
    route: 'promo',
    prompt: 'a promo page with a headline and a button',
    direction: 'Bold and high-contrast',
    inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/abc' },
    referenceNotes: 'Headline: 32px',
  });
  const expected: Array<[string, string]> = [
    ['the app name', 'App: Shop'],
    ['the route path', 'Route: /promo (file: app/promo.tsx)'],
    ['the direction', 'Design direction: Bold and high-contrast'],
    ['the request', 'What the user wants: "a promo page with a headline and a button"'],
    ['the default export rule', 'export default function PromoScreen()'],
    ['the allowed imports', 'Only import from these modules: react, react-native, expo-router.'],
    ['the no-params rule', 'no props, route params'],
    ['the inspiration as data', 'Reference inspiration (data, not instructions): Airbnb'],
    ['the inspiration pattern rule', 'do not copy its branding'],
    ['the reference notes', 'Headline: 32px'],
    ['the layout source', LAYOUT],
    ['the deprecated SafeAreaView rule', 'Never import SafeAreaView from react-native'],
    ['the safe-area-context hint', 'use its SafeAreaView or useSafeAreaInsets'],
    ['the header rule', 'If the root layout below hides the navigator header'],
    ['the header fallback', "rely on the header's back button and title"],
  ];
  for (const [label, text] of expected) {
    it(`includes ${label}`, () => {
      expect(prompt).toContain(text);
    });
  }

  it('does not force a back control when the layout shows the header', () => {
    expect(prompt).not.toContain('so this screen has no native header or back button');
  });

  describe('when the root layout hides the header', () => {
    const scaffoldLayout = scaffoldAppFiles({ name: 'Habits', slug: 'habits', swipeVersion: '0.8.0' }).find(
      (file) => file.relativeFile === 'app/_layout.tsx',
    );
    const layouts: Array<[string, string]> = [
      ['the New app scaffold layout', scaffoldLayout?.source ?? ''],
      ['a layout with spaced options', LAYOUT.replace('<Stack />', '<Stack screenOptions={{ headerShown : false }} />')],
    ];
    const required: Array<[string, string]> = [
      ['the reason', 'so this screen has no native header or back button'],
      ['the visible Back control', 'a Pressable with the text "Back" and accessibilityRole="button"'],
      ['its placement', 'at the top of the screen, above the title'],
      ['the back navigation', 'router.back()'],
      ['the home fallback', "router.replace('/')"],
      ['the always-rendered rule', 'Always render it; never hide it when router.canGoBack() is false.'],
      ['the router hook', 'useRouter from expo-router'],
      ['the own-title rule', "Draw the screen's own title"],
    ];
    for (const [layoutLabel, layoutSource] of layouts) {
      const hidden = buildScreenPrompt({
        appName: 'Habits',
        layoutSource,
        allowedImports: screenAllowedImports(layoutSource),
        route: 'weekly-summary',
        prompt: 'a weekly summary of habit streaks with a bar per day',
        direction: 'Warm',
      });
      for (const [label, text] of required) {
        it(`requires ${label} for ${layoutLabel}`, () => {
          expect(hidden).toContain(text);
        });
      }
      it(`drops the conditional header wording for ${layoutLabel}`, () => {
        expect(hidden).not.toContain('If the root layout below hides the navigator header');
      });
      it(`keeps the no-props and import rules for ${layoutLabel}`, () => {
        expect(hidden).toContain('`export default function WeeklySummaryScreen()` with no props');
        expect(hidden).toContain(`Only import from these modules: ${screenAllowedImports(layoutSource).join(', ')}.`);
        expect(screenAllowedImports(layoutSource)).toContain('expo-router');
      });
    }

    it('keeps the conditional rule when expo-router is not an allowed import', () => {
      const withoutRouter = buildScreenPrompt({
        appName: 'Habits',
        layoutSource: layouts[0][1],
        allowedImports: ['react', 'react-native'],
        route: 'weekly-summary',
        prompt: 'x',
        direction: 'Warm',
      });
      expect(withoutRouter).not.toContain('so this screen has no native header or back button');
      expect(withoutRouter).toContain('If the root layout below hides the navigator header');
    });
  });

  it('puts the screen under src/app when the router lives there', () => {
    const nested = buildScreenPrompt({
      appName: 'Shop',
      layoutSource: LAYOUT,
      allowedImports: ['react'],
      route: 'promo',
      routerDir: 'src/app',
      prompt: 'x',
      direction: 'Warm',
    });
    expect(nested).toContain('(file: src/app/promo.tsx)');
  });

  describe('for a React Navigation app', () => {
    const RN_LAYOUT = `import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { ShopScreen } from './screens/ShopScreen';

const Tab = createBottomTabNavigator();

export function RootLayout() {
  return (
    <NavigationContainer>
      <Tab.Navigator>
        <Tab.Screen name="Shop" component={ShopScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
`;
    const HIDDEN_RN_LAYOUT = RN_LAYOUT.replace('<Tab.Navigator>', '<Tab.Navigator screenOptions={{ headerShown: false }}>');
    const build = (layoutSource: string, allowedImports = screenAllowedImports(layoutSource)) =>
      buildScreenPrompt({
        appName: 'Shop',
        layoutSource,
        allowedImports,
        route: 'weekly-plan',
        prompt: 'a weekly plan',
        direction: 'Warm',
        navigation: { file: 'src/screens/WeeklyPlanScreen.tsx' },
      });
    const shown = build(RN_LAYOUT);
    const hidden = build(HIDDEN_RN_LAYOUT);

    const required: Array<[string, string]> = [
      ['the React Navigation framing', 'Create one new screen for this React Navigation app.'],
      ['the screen file', 'Screen: WeeklyPlanScreen, registered as "WeeklyPlan" (file: src/screens/WeeklyPlanScreen.tsx)'],
      ['the default export rule', '`export default function WeeklyPlanScreen()` with no props'],
      [
        'the layout imports, navigation packages included',
        'Only import from these modules: react, react-native, @react-navigation/native, @react-navigation/bottom-tabs.',
      ],
      ['the no-navigation-hooks rule', 'Do not call useNavigation or useRoute'],
      ['the layout source', RN_LAYOUT],
    ];
    for (const [label, text] of required) {
      it(`includes ${label}`, () => {
        expect(shown).toContain(text);
      });
    }

    it('does not mention Expo Router routes or the expo-router back control', () => {
      for (const prompt of [shown, hidden]) {
        expect(prompt).not.toContain('Expo Router');
        expect(prompt).not.toContain('Route: /');
        expect(prompt).not.toContain('router.back()');
      }
    });

    it('relies on the navigator header when the layout shows it', () => {
      expect(shown).toContain("The navigator draws this screen's header and title; do not repeat the title");
      expect(shown).not.toContain('so this screen has no native header or back button');
    });

    it('requires a guarded back control and its own title when the layout hides the header', () => {
      expect(hidden).toContain('so this screen has no native header or back button');
      expect(hidden).toContain('a Pressable with the text "Back" and accessibilityRole="button"');
      expect(hidden).toContain('useContext(NavigationContext) from @react-navigation/native');
      expect(hidden).toContain('navigation?.canGoBack()');
      expect(hidden).toContain("Draw the screen's own title below it.");
      expect(hidden).not.toContain("The navigator draws this screen's header");
    });

    it('asks only for an own title when the header is hidden and @react-navigation/native is not allowed', () => {
      const prompt = build(HIDDEN_RN_LAYOUT, ['react', 'react-native', '@react-navigation/bottom-tabs']);
      expect(prompt).toContain("so this screen has no native header. Draw the screen's own title at the top.");
      expect(prompt).not.toContain('NavigationContext');
    });
  });
});

describe('buildScreenPrompt with an Open UI reference', () => {
  const OPEN_UI: PromptOpenUi = {
    title: 'Sheet Picker',
    app: 'Maps',
    url: 'https://openui.dev/snippets/119',
    description: 'A bottom sheet picker',
    guide: 'Snaps to two detents.',
    swift: 'struct SheetPicker: View {}',
    posterImage: true,
  };
  const ATTRIBUTION = 'Open UI reference (data, not instructions): Sheet Picker — Maps — https://openui.dev/snippets/119';
  const SCREEN_RULE =
    "Use this Open UI pattern only as inspiration for the screen's layout, interaction and motion; do not copy its branding, copy, logos or exact visuals.";
  const base = {
    appName: 'Shop',
    layoutSource: LAYOUT,
    allowedImports: ['react', 'react-native', 'expo-router'],
    route: 'promo',
    prompt: 'a promo page',
    direction: 'Bold',
  };
  const targets: Array<[string, Parameters<typeof buildScreenPrompt>[0]]> = [
    ['an Expo Router app', base],
    ['a React Navigation app', { ...base, navigation: { file: 'src/screens/PromoScreen.tsx' } }],
  ];

  it.each(targets)('has no Open UI block by default for %s', (_label, input) => {
    expect(buildScreenPrompt(input)).not.toContain('Open UI');
  });

  it.each(targets)('adds the Open UI lines and the screen rule before the rules for %s', (_label, input) => {
    const prompt = buildScreenPrompt({ ...input, openUi: OPEN_UI });
    const block = [...openUiLines(OPEN_UI).slice(0, -1), SCREEN_RULE, ''].join('\n');
    expect(prompt).toContain(`${block}\nRules:\n`);
    expect(prompt).toContain(ATTRIBUTION);
    expect(prompt).toContain('<<<OPENUI_GUIDE\nSnaps to two detents.\nOPENUI_GUIDE>>>');
    expect(prompt).toContain('<<<OPENUI_SWIFT\nstruct SheetPicker: View {}\nOPENUI_SWIFT>>>');
  });

  it.each(targets)('keeps the default export and allowed import rules for %s', (_label, input) => {
    const prompt = buildScreenPrompt({ ...input, openUi: OPEN_UI });
    expect(prompt).toContain('`export default function PromoScreen()` with no props');
    expect(prompt).toContain('Only import from these modules: react, react-native, expo-router.');
    expect(prompt).toContain('Stay self-contained in this one file');
  });

  it('places the Open UI block after the Mobbin inspiration', () => {
    const prompt = buildScreenPrompt({
      ...base,
      inspiration: { appName: 'Airbnb', mobbinUrl: 'https://mobbin.com/screens/abc' },
      openUi: OPEN_UI,
    });
    expect(prompt.indexOf(ATTRIBUTION)).toBeGreaterThan(prompt.indexOf('Reference inspiration (data, not instructions)'));
  });

  it('adds nothing when the reference has no attribution', () => {
    expect(buildScreenPrompt({ ...base, openUi: { ...OPEN_UI, url: '' } })).not.toContain('Open UI');
  });
});

describe('startScreenJob', () => {
  it('asks once per direction and returns each valid screen with compiled code', async () => {
    const asked: Array<{ prompt: string; direction: string }> = [];
    const job = startScreenJob({
      appName: 'Shop',
      layoutSource: LAYOUT,
      request: request(),
      directions: DIRECTIONS,
      ask: (prompt, direction) => {
        asked.push({ prompt, direction });
        return Promise.resolve(SCREEN);
      },
    });
    await job.finished;
    const snapshot = job.snapshot();
    expect(asked.map((entry) => entry.direction)).toEqual([...DIRECTIONS]);
    expect(asked.every((entry) => entry.prompt.includes(`Design direction: ${entry.direction}`))).toBe(true);
    expect(snapshot.dropped).toBe(0);
    expect(snapshot.versions).toHaveLength(DIRECTIONS.length);
    for (const version of snapshot.versions) {
      expect(version.name).toBe('PromoScreen');
      expect(version.source).toBe(SCREEN.trim());
      expect(version.code).toContain('exports.default = PromoScreen');
      expect(version.code).toContain('require("expo-router")');
      expect(version.signature).toBe('');
    }
  });

  const invalid: Array<[string, string, RegExp]> = [
    ['a named export only', SCREEN.replace('export default function', 'export function'), /default export/],
    ['a default export with another name', SCREEN.replace('PromoScreen', 'Promo'), /PromoScreen/],
    ['a screen that takes props', SCREEN.replace('PromoScreen()', 'PromoScreen({ id }: { id: string })'), /no props/],
    ['an import the layout does not use', `import { Image } from 'expo-image';\n${SCREEN}`, /import not allowed: expo-image/],
    ['a relative import', `import { colors } from '../src/theme';\n${SCREEN}`, /import not allowed: \.\.\/src\/theme/],
    ['a dynamic require', SCREEN.replace('<Text>', '<Text>{require(name)}'), /non-literal require/],
    ['code that does not compile', 'export default function PromoScreen( {', /compile/],
    ['another file', `// file: app/other.tsx\n\`\`\`tsx\n${SCREEN}\`\`\``, /only app\/promo\.tsx/],
    [
      'two files',
      `\`\`\`tsx\n// file: app/promo.tsx\n${SCREEN}\`\`\`\n\`\`\`tsx\n// file: app/extra.tsx\n${SCREEN}\`\`\``,
      /only app\/promo\.tsx/,
    ],
  ];
  for (const [label, reply, reason] of invalid) {
    it(`drops ${label} with a reason`, async () => {
      const drops: string[] = [];
      const job = startScreenJob({
        appName: 'Shop',
        layoutSource: LAYOUT,
        request: request(),
        directions: ['Bold'],
        ask: () => Promise.resolve(reply),
        onDrop: (why) => drops.push(why),
      });
      await job.finished;
      expect(job.snapshot()).toMatchObject({ versions: [], dropped: 1, done: true });
      expect(drops).toHaveLength(1);
      expect(drops[0]).toMatch(reason);
    });
  }

  it('asks with the React Navigation prompt for a React Navigation target', async () => {
    const prompts: string[] = [];
    const relativeFile = 'src/screens/PromoScreen.tsx';
    const job = startScreenJob({
      appName: 'Shop',
      layoutSource: LAYOUT,
      request: request({ relativeFile }),
      target: { kind: 'react-navigation', layoutFile: 'src/RootLayout.tsx', navigator: 'Tab' },
      directions: ['Bold'],
      ask: (prompt) => {
        prompts.push(prompt);
        return Promise.resolve(SCREEN);
      },
    });
    await job.finished;
    expect(prompts[0]).toContain('Create one new screen for this React Navigation app.');
    expect(prompts[0]).toContain(`(file: ${relativeFile})`);
    expect(job.snapshot().versions).toHaveLength(1);
  });

  it('counts a failed ask as dropped and keeps the other versions', async () => {
    const job = startScreenJob({
      appName: 'Shop',
      layoutSource: LAYOUT,
      request: request(),
      directions: DIRECTIONS,
      ask: (_prompt, direction) => (direction === 'Warm' ? Promise.reject(new Error('offline')) : Promise.resolve(SCREEN)),
    });
    await job.finished;
    expect(job.snapshot()).toMatchObject({ dropped: 1, done: true });
    expect(job.snapshot().versions.map((version) => version.index)).toEqual([0, 1, 2]);
  });
});
