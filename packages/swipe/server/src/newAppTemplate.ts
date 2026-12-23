import { createBabelConfig } from './babelConfig';
import type { GeneratedFile } from './generateValidation';

export type { GeneratedFile } from './generateValidation';

export type ScaffoldInput = { name: string; slug: string; swipeVersion: string };

const SLUG_PATTERN = /^[a-z][a-z0-9-]*$/;

// Versions from a fresh `create-expo-app --template default` (Expo SDK 58), restricted
// to what an Expo Router app with Swipe needs. react-dom must match react exactly:
// expo-router's Radix dependencies require it as a peer, and npm would otherwise
// install the latest react-dom, which peers a newer react. react-native-web is
// what the `web` script needs.
const DEPENDENCIES: Record<string, string> = {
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
};

const GITIGNORE_ENTRIES = ['node_modules/', '.expo/', '.swipe-token', 'dist/', 'web-build/'];

const LAYOUT_SOURCE = `import { Fragment } from 'react';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SwipeProvider } from 'expo-swipe';

const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SwipeRoot>
        <Stack screenOptions={{ headerShown: false }} />
      </SwipeRoot>
    </SafeAreaProvider>
  );
}
`;

const INDEX_SOURCE = `import { StyleSheet, Text, View } from 'react-native';
import theme from '../src/theme';

export default function HomeScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Open Swipe to start designing.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.lg,
    backgroundColor: theme.colors.background,
  },
  title: {
    fontSize: 18,
    color: theme.colors.text,
  },
});
`;

const THEME_SOURCE = `export const theme = {
  colors: {
    background: '#ffffff',
    surface: '#f4f4f5',
    text: '#18181b',
    textMuted: '#71717a',
    accent: '#2563eb',
    border: '#e4e4e7',
  },
  spacing: {
    sm: 8,
    md: 16,
    lg: 24,
  },
  radius: {
    card: 12,
  },
};

export default theme;
`;

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function slugifyAppName(name: string): string | null {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return SLUG_PATTERN.test(slug) ? slug : null;
}

function packageJson({ slug, swipeVersion }: ScaffoldInput): string {
  return json({
    name: slug,
    version: '0.1.0',
    private: true,
    main: 'expo-router/entry',
    scripts: {
      start: 'expo start',
      ios: 'expo start --ios',
      android: 'expo start --android',
      web: 'expo start --web',
    },
    dependencies: DEPENDENCIES,
    devDependencies: {
      '@types/react': '~19.3.0',
      'expo-swipe': `^${swipeVersion}`,
      typescript: '~6.0.3',
    },
  });
}

function appJson({ name, slug }: ScaffoldInput): string {
  return json({
    expo: {
      name,
      slug,
      scheme: slug,
      version: '1.0.0',
      orientation: 'portrait',
      userInterfaceStyle: 'automatic',
      plugins: ['expo-router'],
    },
  });
}

export function scaffoldAppFiles(input: ScaffoldInput): GeneratedFile[] {
  return [
    { relativeFile: 'package.json', source: packageJson(input) },
    { relativeFile: 'app.json', source: appJson(input) },
    { relativeFile: 'babel.config.js', source: createBabelConfig(true) },
    {
      relativeFile: 'tsconfig.json',
      source: json({ extends: 'expo/tsconfig.base', compilerOptions: { strict: true } }),
    },
    { relativeFile: '.gitignore', source: `${GITIGNORE_ENTRIES.join('\n')}\n` },
    { relativeFile: 'app/_layout.tsx', source: LAYOUT_SOURCE },
    { relativeFile: 'app/index.tsx', source: INDEX_SOURCE },
    { relativeFile: 'src/theme.ts', source: THEME_SOURCE },
  ];
}
