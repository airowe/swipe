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

describe('planNavigationRegistration with a typed navigator', () => {
  const typed = (list: string, type = 'RootStackParamList') =>
    `${layout(
      '<Stack.Navigator>\n        <Stack.Screen name="Shop" component={ShopScreen} />\n      </Stack.Navigator>',
      `${list}\n\nconst Stack = createNativeStackNavigator<${type}>();`,
    )}`;
  const NAME = 'RootStackParamList';

  it.each([
    [
      'a type alias',
      `type ${NAME} = {\n  Shop: undefined;\n  Item: { id: string };\n};`,
      `type ${NAME} = {\n  Shop: undefined;\n  Item: { id: string };\n  WeeklyPlan: undefined;\n};`,
    ],
    [
      'an exported interface',
      `export interface ${NAME} {\n  Shop: undefined;\n}`,
      `export interface ${NAME} {\n  Shop: undefined;\n  WeeklyPlan: undefined;\n}`,
    ],
    [
      'members separated by commas',
      `type ${NAME} = {\n    Shop: undefined,\n};`,
      `type ${NAME} = {\n    Shop: undefined,\n    WeeklyPlan: undefined,\n};`,
    ],
    [
      'members without separators',
      `type ${NAME} = {\n  Shop: undefined\n}`,
      `type ${NAME} = {\n  Shop: undefined\n  WeeklyPlan: undefined\n}`,
    ],
    [
      'a comment after the last member',
      `type ${NAME} = {\n  Shop: undefined; // home\n};`,
      `type ${NAME} = {\n  Shop: undefined; // home\n  WeeklyPlan: undefined;\n};`,
    ],
    ['one line', `type ${NAME} = { Shop: undefined };`, `type ${NAME} = { Shop: undefined; WeeklyPlan: undefined };`],
    ['one line with a separator', `type ${NAME} = { Shop: undefined; };`, `type ${NAME} = { Shop: undefined; WeeklyPlan: undefined; };`],
    ['an empty list', `type ${NAME} = {};`, `type ${NAME} = { WeeklyPlan: undefined };`],
    ['an empty list over two lines', `type ${NAME} = {\n};`, `type ${NAME} = {\n  WeeklyPlan: undefined;\n};`],
    [
      'an alias of another alias',
      `type Routes = {\n  Shop: undefined;\n};\ntype ${NAME} = Routes;`,
      `type Routes = {\n  Shop: undefined;\n  WeeklyPlan: undefined;\n};\ntype ${NAME} = Routes;`,
    ],
    [
      'an intersection',
      `type ${NAME} = AuthRoutes & {\n  Shop: undefined;\n};`,
      `type ${NAME} = AuthRoutes & {\n  Shop: undefined;\n  WeeklyPlan: undefined;\n};`,
    ],
  ])('adds the route to %s', (_label, before, after) => {
    const result = plan(typed(before));
    expect(planned(result)).toBe(planned(plan(typed(after))));
    expect(planned(result)).toContain(after);
    expect(result).not.toHaveProperty('note');
  });

  it('adds the route to a list written in the type argument', () => {
    expect(planned(plan(typed('', '{ Shop: undefined }')))).toContain(
      'createNativeStackNavigator<{ Shop: undefined; WeeklyPlan: undefined }>()',
    );
  });

  it.each([
    ['ParamListBase', `import type { ParamListBase } from '@react-navigation/native';`, 'ParamListBase'],
    ['a record', '', 'Record<string, undefined>'],
    ['an index signature', `type ${NAME} = { [name: string]: undefined };`, NAME],
    ['a list that has the route', `type ${NAME} = { WeeklyPlan: undefined };`, NAME],
  ])('leaves %s alone', (_label, list, type) => {
    const source = typed(list, type);
    const result = plan(source);
    const routes = (text: string) => text.match(/WeeklyPlan: undefined/g);
    expect(result).toEqual({ ok: true, source: planned(result) });
    expect(routes(planned(result))).toEqual(routes(source));
  });

  it.each([
    ['import type', `import type { ${NAME} } from './navigation/types';`, NAME],
    ['a renamed import', `import { Routes as ${NAME} } from './navigation/types';`, 'Routes'],
  ])('names the file to update for %s', (_label, list, name) => {
    expect(plan(typed(list))).toMatchObject({ ok: true, paramList: { name, source: './navigation/types' } });
  });

  it.each([
    ['a type it cannot read', `type ${NAME} = StaticParamList<typeof tree>;`, NAME],
    ['a type that is not in the file', '', NAME],
    ['a default import', `import ${NAME} from './types';`, NAME],
    ['a record of named routes', `type ${NAME} = Record<'Shop' | 'About', undefined>;`, NAME],
    ['types that name each other', `type ${NAME} = Routes;\ntype Routes = ${NAME};`, 'Routes'],
  ])('asks for the route to be added by hand to %s', (_label, list, name) => {
    expect(plan(typed(list))).toMatchObject({ ok: true, note: `add "WeeklyPlan: undefined" to ${name}` });
  });
});
