import { describe, expect, it } from 'bun:test';
import { hookSignature } from '../../shared/hookSignature';
import { parseProgram } from './extract';
import { homeFileFor, planHomeLink, routeLabel } from './homeLink';
import { defaultExportName } from './screenJob';

const HOME_FILE = 'app/index.tsx';
const ROUTE = 'weekly';
const LINK_IMPORT = "import { Link } from 'expo-router';";

function plan(homeSource: string, route = ROUTE) {
  return planHomeLink({ homeFile: HOME_FILE, homeSource, route });
}

function linked(homeSource: string, route = ROUTE): string {
  const result = plan(homeSource, route);
  if (!result.ok) throw new Error(`expected a link: ${result.reason}`);
  return result.source;
}

function skipReason(homeSource: string, route = ROUTE): string {
  const result = plan(homeSource, route);
  if (result.ok) throw new Error(`expected a skip, got:\n${result.source}`);
  return result.reason;
}

const VIEW_HOME = `import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

export default function HomeScreen() {
  const [count] = useState(0);
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Today {count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({ container: { flex: 1 }, title: { fontSize: 20 } });
`;

const STATS_HOME = `import { Link } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

export default function TodayScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Today</Text>
      <Link href="/stats" style={styles.link}>Stats →</Link>
    </View>
  );
}

const styles = StyleSheet.create({ container: { flex: 1 }, title: { fontSize: 20 }, link: { color: '#fff' } });
`;

describe('homeFileFor', () => {
  it.each([
    ['app', 'app/index.tsx'],
    ['src/app', 'src/app/index.tsx'],
  ] as const)('puts the home route of %s at %s', (dir, expected) => {
    expect(homeFileFor(dir)).toBe(expected);
  });
});

describe('routeLabel', () => {
  it.each([
    ['weekly', 'Weekly →'],
    ['weekly-report', 'Weekly report →'],
    ['2026-recap', '2026 recap →'],
  ])('labels /%s as %s', (route, expected) => {
    expect(routeLabel(route)).toBe(expected);
  });
});

describe('planHomeLink', () => {
  it('appends a Link and its import to a <View> root', () => {
    expect(linked(VIEW_HOME)).toBe(
      VIEW_HOME.replace(
        "import { StyleSheet, Text, View } from 'react-native';",
        `import { StyleSheet, Text, View } from 'react-native';\n${LINK_IMPORT}`,
      ).replace(
        '      <Text style={styles.title}>Today {count}</Text>\n',
        '      <Text style={styles.title}>Today {count}</Text>\n      <Link href="/weekly">Weekly →</Link>\n',
      ),
    );
  });

  it('clones an existing text Link as its next sibling, keeping its other props', () => {
    const result = linked(STATS_HOME);
    expect(result).toBe(
      STATS_HOME.replace(
        '      <Link href="/stats" style={styles.link}>Stats →</Link>\n',
        '      <Link href="/stats" style={styles.link}>Stats →</Link>\n      <Link href="/weekly" style={styles.link}>Weekly →</Link>\n',
      ),
    );
    expect(result.split(LINK_IMPORT)).toHaveLength(2);
  });

  it('clones the last of several links and keeps a multi-line link layout', () => {
    const source = `import { Link } from 'expo-router';
import { View } from 'react-native';

export default function Home() {
  return (
    <View>
      <Link href="/stats" style={{ color: 'red' }}>Stats →</Link>
      <Link
        href={'/habits'}
        style={{ color: 'blue' }}
      >
        Habits →
      </Link>
    </View>
  );
}
`;
    expect(linked(source, 'weekly-report')).toContain(`        Habits →
      </Link>
      <Link
        href="/weekly-report"
        style={{ color: 'blue' }}
      >
        Weekly report →
      </Link>
    </View>`);
  });

  const withLinks = (jsx: string) => `import { Link } from 'expo-router';
import { View } from 'react-native';

export default function Home({ signedIn, items }) {
  return (
    <View>
${jsx}
    </View>
  );
}
`;

  it.each([
    ['a condition', `      {signedIn && <Link href="/stats" style={styles.link}>Stats</Link>}`],
    ['a list', `      {items.map((item) => (\n        <Link key={item} href="/stats">Stats</Link>\n      ))}`],
  ])('appends a plain link when the only link is inside %s', (_label, jsx) => {
    expect(linked(withLinks(jsx))).toBe(withLinks(`${jsx}\n      <Link href="/weekly">Weekly →</Link>`));
  });

  it.each([
    ['testID="stats-link"'],
    ['accessibilityLabel="Open stats"'],
    ['aria-label="Open stats"'],
    ['onPress={trackStats}'],
    ['id="stats"'],
    ['{...statsLink}'],
  ])('does not copy a link that has %s', (attribute) => {
    const link = `      <Link href="/stats" ${attribute}>Stats</Link>`;
    expect(linked(withLinks(link))).toBe(withLinks(`${link}\n      <Link href="/weekly">Weekly →</Link>`));
  });

  it('reuses an existing expo-router Link import when it appends', () => {
    const source = `import { Link, Stack } from 'expo-router';
import { Text, View } from 'react-native';

export default function Home() {
  return (
    <View>
      <Stack.Screen options={{ title: 'Home' }} />
      <Text>Hi</Text>
    </View>
  );
}
`;
    const result = linked(source);
    expect(result.match(/import \{[^}]*\bLink\b/g)).toHaveLength(1);
    expect(result).toContain('      <Text>Hi</Text>\n      <Link href="/weekly">Weekly →</Link>\n    </View>');
  });

  it.each([
    ['a <View> root', VIEW_HOME],
    ['an existing Link', STATS_HOME],
  ])('keeps the parse, default export and hook signature with %s', (_label, source) => {
    const result = linked(source);
    expect(defaultExportName(parseProgram(result))).toBe(defaultExportName(parseProgram(source)));
    expect(hookSignature(result)).toBe(hookSignature(source));
  });

  it('links into src/app homes by the file it is given', () => {
    const result = planHomeLink({ homeFile: 'src/app/index.tsx', homeSource: VIEW_HOME, route: ROUTE });
    expect(result.ok).toBe(true);
  });

  const wrap = (body: string, imports = "import { Text, View } from 'react-native';") =>
    `${imports}\n\nexport default function Home() {\n${body}\n}\n`;

  it.each([
    [
      'already linked',
      wrap('  return <View><Link href="/weekly">Weekly</Link></View>;', LINK_IMPORT),
      'app/index.tsx already links to /weekly',
    ],
    [
      'already linked by an expression href',
      wrap("  return <View><Link href={'/weekly'}>Weekly</Link></View>;", LINK_IMPORT),
      'app/index.tsx already links to /weekly',
    ],
    ['a <Text> root', wrap('  return <Text>Home</Text>;'), 'the home screen returns <Text>; add a link where you want it'],
    [
      'a <Stack> root',
      wrap('  return <Stack />;', "import { Stack } from 'expo-router';"),
      'the home screen returns <Stack>; add a link where you want it',
    ],
    [
      'a <Redirect/> root',
      wrap('  return <Redirect href="/today" />;', "import { Redirect } from 'expo-router';"),
      'home screen redirects; add a link where you want it',
    ],
    [
      'a self-closing root',
      wrap('  return <FlatList data={[]} renderItem={() => null} />;', "import { FlatList } from 'react-native';"),
      'Home returns <FlatList>, which cannot hold children; insert needs a container root such as <View>',
    ],
    [
      'a self-closing <View /> root',
      wrap('  return <View style={{ flex: 1 }} />;'),
      'Home returns a self-closing <View />; there is no child list to add to',
    ],
    [
      'a conditional return',
      wrap('  const ready = true;\n  return ready ? <View /> : <Text>Wait</Text>;'),
      'Home returns conditional JSX; insert needs a single root element',
    ],
    [
      'two returns',
      wrap('  const ready = true;\n  if (!ready) return null;\n  return <View />;'),
      'Home must have exactly one return statement (found 2)',
    ],
    [
      'Link from another module',
      wrap('  return <View><Link to="/x">X</Link></View>;', "import { Link } from './Link';\nimport { View } from 'react-native';"),
      'Link is already imported from ./Link',
    ],
    ['no default export', `export function Home() {\n  return null;\n}\n`, 'app/index.tsx has no default export component'],
  ])('skips with %s', (_label, source, reason) => {
    expect(skipReason(source)).toBe(reason);
  });

  it('skips a local Link declaration with a View root', () => {
    const source = `import { View } from 'react-native';\nfunction Link() { return null; }\nexport default function Home() {\n  return <View>{null}</View>;\n}\n`;
    expect(skipReason(source)).toBe('Link is already declared in app/index.tsx');
  });

  it('skips a home file that does not parse', () => {
    expect(skipReason('export default function Home( {')).toMatch(/^could not parse app\/index\.tsx: /);
  });

  it('skips when the new route is the home route itself', () => {
    expect(skipReason(VIEW_HOME, 'index')).toBe('the new route is the home screen');
  });

  it('negative control: a skipped home produces no source', () => {
    const result = plan(wrap('  return <Text>Home</Text>;'));
    expect(result.ok).toBe(false);
    expect('source' in result).toBe(false);
  });
});
