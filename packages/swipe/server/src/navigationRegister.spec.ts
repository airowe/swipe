import { describe, expect, it } from 'bun:test';
import {
  navigationRouteName,
  navigationScreenFile,
  planNavigationRegistration,
  reactNavigationNavigator,
} from './navigationRegister';

const LAYOUT_FILE = 'src/RootLayout.tsx';
const SCREEN_NAME = 'WeeklyPlanScreen';
const ROUTE = 'weekly-plan';

// The shape of example/src/RootLayout.tsx: three factories, one rendered navigator.
const TAB_LAYOUT = `import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ShopScreen } from './screens/ShopScreen';
import { AboutScreen } from './screens/AboutScreen';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

export function RootLayout() {
  return (
    <NavigationContainer>
      <Tab.Navigator screenOptions={{ headerShown: true }}>
        <Tab.Screen name="Shop" component={ShopScreen} />
        <Tab.Screen name="About" component={AboutScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
`;

function layout(navigatorJsx: string, factories = 'const Tab = createBottomTabNavigator();'): string {
  return `import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createDrawerNavigator } from '@react-navigation/drawer';
import { createStackNavigator } from '@react-navigation/stack';
import { ShopScreen } from './screens/ShopScreen';

${factories}

export function RootLayout() {
  return (
    <NavigationContainer>
      ${navigatorJsx}
    </NavigationContainer>
  );
}
`;
}

function plan(layoutSource: string, overrides: Partial<Parameters<typeof planNavigationRegistration>[0]> = {}) {
  return planNavigationRegistration({
    layoutFile: LAYOUT_FILE,
    layoutSource,
    screenName: SCREEN_NAME,
    route: ROUTE,
    ...overrides,
  });
}

function planned(result: ReturnType<typeof planNavigationRegistration>): string {
  if (!result.ok) throw new Error(`expected a plan, got: ${result.reason}`);
  return result.source;
}

describe('navigationRouteName', () => {
  it.each([
    ['weekly', 'Weekly'],
    ['weekly-plan', 'WeeklyPlan'],
    ['login-screen', 'LoginScreen'],
    ['2024-recap', 'Route2024Recap'],
  ])('names route %j %j', (route, name) => {
    expect(navigationRouteName(route)).toBe(name);
  });
});

describe('navigationScreenFile', () => {
  it('puts the screen under src/screens', () => {
    expect(navigationScreenFile(SCREEN_NAME)).toBe('src/screens/WeeklyPlanScreen.tsx');
  });
});

describe('reactNavigationNavigator', () => {
  it.each([
    ['a tab layout', TAB_LAYOUT, 'Tab'],
    ['a self-closing navigator', layout('<Tab.Navigator />'), 'Tab'],
    ['two navigators (first wins)', layout('<Tab.Navigator><Tab.Screen name="A" component={ShopScreen} /></Tab.Navigator><Drawer.Navigator />'), 'Tab'],
    ['a container with no navigator', layout('<ShopScreen />'), null],
    ['an Expo Router layout', `import { Stack } from 'expo-router';\nexport default function L() { return <Stack />; }\n`, null],
    ['a file that does not parse', 'export function (', null],
  ])('finds the navigator in %s', (_label, source, expected) => {
    expect(reactNavigationNavigator(source)).toBe(expected);
  });
});

describe('planNavigationRegistration', () => {
  it('adds the screen after the last Tab.Screen and a default import after the last import', () => {
    const source = planned(plan(TAB_LAYOUT));
    expect(source).toContain(
      [
        '        <Tab.Screen name="About" component={AboutScreen} />',
        '        <Tab.Screen name="WeeklyPlan" component={WeeklyPlanScreen} />',
        '      </Tab.Navigator>',
      ].join('\n'),
    );
    expect(source).toContain(
      "import { AboutScreen } from './screens/AboutScreen';\nimport WeeklyPlanScreen from './screens/WeeklyPlanScreen';\n",
    );
    expect(source.replace(
      "\nimport WeeklyPlanScreen from './screens/WeeklyPlanScreen';",
      '',
    ).replace('\n        <Tab.Screen name="WeeklyPlan" component={WeeklyPlanScreen} />', '')).toBe(TAB_LAYOUT);
  });

  it.each([
    ['createNativeStackNavigator', 'Stack', "import { createNativeStackNavigator } from '@react-navigation/native-stack';"],
    ['createDrawerNavigator', 'Drawer', ''],
  ])('registers in a navigator made by %s', (factory, name, extraImport) => {
    const source = `${extraImport}\n${layout(
      `<${name}.Navigator>\n        <${name}.Screen name="Shop" component={ShopScreen} />\n      </${name}.Navigator>`,
      `const ${name} = ${factory}();`,
    )}`;
    expect(planned(plan(source))).toContain(
      `<${name}.Screen name="Shop" component={ShopScreen} />\n        <${name}.Screen name="WeeklyPlan" component={WeeklyPlanScreen} />`,
    );
  });

  it('adds after the last screen inside a Group', () => {
    const source = layout(
      [
        '<Tab.Navigator>',
        '        <Tab.Group>',
        '          <Tab.Screen name="Shop" component={ShopScreen} />',
        '        </Tab.Group>',
        '      </Tab.Navigator>',
      ].join('\n'),
    );
    expect(planned(plan(source))).toContain(
      '          <Tab.Screen name="Shop" component={ShopScreen} />\n          <Tab.Screen name="WeeklyPlan" component={WeeklyPlanScreen} />\n        </Tab.Group>',
    );
  });

  it('adds after a screen with children and options', () => {
    const source = layout(
      [
        '<Tab.Navigator>',
        '        <Tab.Screen name="Shop" options={{ title: "Store" }}>',
        '          {() => <ShopScreen />}',
        '        </Tab.Screen>',
        '      </Tab.Navigator>',
      ].join('\n'),
    );
    expect(planned(plan(source))).toContain(
      '        </Tab.Screen>\n        <Tab.Screen name="WeeklyPlan" component={WeeklyPlanScreen} />\n      </Tab.Navigator>',
    );
  });

  it('imports from the layout folder when the layout is at the project root', () => {
    expect(planned(plan(TAB_LAYOUT, { layoutFile: 'App.tsx' }))).toContain(
      "import WeeklyPlanScreen from './src/screens/WeeklyPlanScreen';",
    );
  });

  it('imports from a parent folder when the layout is deeper than src', () => {
    expect(planned(plan(TAB_LAYOUT, { layoutFile: 'src/navigation/RootNavigator.tsx' }))).toContain(
      "import WeeklyPlanScreen from '../screens/WeeklyPlanScreen';",
    );
  });

  const skips: Array<[string, string, string]> = [
    ['a layout that does not parse', 'export function (', 'src/RootLayout.tsx could not be parsed'],
    ['no navigator', layout('<ShopScreen />'), 'src/RootLayout.tsx renders no navigator'],
    [
      'two sibling navigators',
      layout(
        '<Tab.Navigator><Tab.Screen name="Shop" component={ShopScreen} /></Tab.Navigator>\n      <Drawer.Navigator><Drawer.Screen name="Shop" component={ShopScreen} /></Drawer.Navigator>',
        'const Tab = createBottomTabNavigator();\nconst Drawer = createDrawerNavigator();',
      ),
      'src/RootLayout.tsx renders 2 navigators; register WeeklyPlanScreen in the one you want',
    ],
    [
      'a navigator nested in another',
      layout(
        '<Drawer.Navigator><Drawer.Screen name="Home">{() => <Tab.Navigator><Tab.Screen name="Shop" component={ShopScreen} /></Tab.Navigator>}</Drawer.Screen></Drawer.Navigator>',
        'const Tab = createBottomTabNavigator();\nconst Drawer = createDrawerNavigator();',
      ),
      'src/RootLayout.tsx nests navigators; register WeeklyPlanScreen in the one you want',
    ],
    [
      'a navigator from an unsupported factory',
      layout(
        '<Stack.Navigator><Stack.Screen name="Shop" component={ShopScreen} /></Stack.Navigator>',
        'const Stack = createStackNavigator();',
      ),
      'Stack is not made by createNativeStackNavigator, createBottomTabNavigator or createDrawerNavigator in src/RootLayout.tsx',
    ],
    [
      'a navigator whose factory is imported from another file',
      layout('<Tab.Navigator><Tab.Screen name="Shop" component={ShopScreen} /></Tab.Navigator>', ''),
      'Tab is not made by createNativeStackNavigator, createBottomTabNavigator or createDrawerNavigator in src/RootLayout.tsx',
    ],
    ['a self-closing navigator', layout('<Tab.Navigator />'), 'Tab.Navigator has no <Tab.Screen> to add the new screen after'],
    ['an empty navigator', layout('<Tab.Navigator>\n      </Tab.Navigator>'), 'Tab.Navigator has no <Tab.Screen> to add the new screen after'],
    [
      'screens built in code',
      layout('<Tab.Navigator>{ROUTES.map((r) => <Tab.Screen key={r} name={r} component={ShopScreen} />)}</Tab.Navigator>'),
      'the <Tab.Screen> elements in src/RootLayout.tsx are built in code',
    ],
    [
      'the screen already imported',
      TAB_LAYOUT.replace("import { AboutScreen } from './screens/AboutScreen';", "import { WeeklyPlanScreen } from './screens/WeeklyPlanScreen';"),
      'src/RootLayout.tsx already has WeeklyPlanScreen',
    ],
    [
      'the screen already declared',
      `${TAB_LAYOUT}\nfunction WeeklyPlanScreen() { return null; }\n`,
      'src/RootLayout.tsx already has WeeklyPlanScreen',
    ],
    [
      'the route name already registered',
      TAB_LAYOUT.replace('name="About"', 'name="WeeklyPlan"'),
      'Tab.Navigator already has a screen named "WeeklyPlan"',
    ],
  ];
  it.each(skips)('skips %s with a reason', (_label, source, reason) => {
    expect(plan(source)).toEqual({ ok: false, reason });
  });

  it('keeps the layout parseable when the last screen shares a line with the navigator', () => {
    const source = planned(
      plan(layout('<Tab.Navigator><Tab.Screen name="Shop" component={ShopScreen} /></Tab.Navigator>')),
    );
    expect(source).toContain(
      '<Tab.Navigator><Tab.Screen name="Shop" component={ShopScreen} /> <Tab.Screen name="WeeklyPlan" component={WeeklyPlanScreen} /></Tab.Navigator>',
    );
  });

  it('adds the import at the top of a layout without imports', () => {
    const source = `const Tab = createBottomTabNavigator();
export function RootLayout() {
  return (
    <Tab.Navigator>
      <Tab.Screen name="Shop" component={ShopScreen} />
    </Tab.Navigator>
  );
}
`;
    expect(planned(plan(source)).startsWith("import WeeklyPlanScreen from './screens/WeeklyPlanScreen';\n")).toBe(true);
  });

  it('keeps a comment after the last import and CRLF line endings', () => {
    const source = `import ShopScreen from './screens/ShopScreen'; // shop
const Tab = createBottomTabNavigator();
export function RootLayout() {
  return (
    <Tab.Navigator>
      <Tab.Screen name="Shop" component={ShopScreen} />
    </Tab.Navigator>
  );
}
`.replace(/\n/g, '\r\n');
    const result = planned(plan(source));
    expect(result).toContain("'./screens/ShopScreen'; // shop\r\nimport WeeklyPlanScreen from './screens/WeeklyPlanScreen';\r\n");
    expect(result.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
