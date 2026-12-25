import { describe, expect, it } from 'bun:test';
import {
  analyzeRootComponent,
  findRootComponent,
  planRootComponentEdit,
} from './rootComponent';

const appTsx = `import { StatusBar } from 'expo-status-bar';
import { Text, View } from 'react-native';

export default function App() {
  return (
    <View>
      <Text>Hello</Text>
      <StatusBar style="auto" />
    </View>
  );
}
`;

const layoutTsx = `import React from 'react';
import { Stack } from 'expo-router';

export default function RootLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
`;

const arrowApp = `import { View } from 'react-native';

const App = () => {
  return <View />;
};

export default App;
`;

function analyze(source: string, file = 'App.tsx', isExpo = true) {
  return analyzeRootComponent({ source, file, isExpo });
}

function plan(source: string, file = 'App.tsx', isExpo = true) {
  return planRootComponentEdit({ source, file, isExpo });
}

describe('analyzeRootComponent', () => {
  it('reports a guarded provider as present', () => {
    const source = `import { Fragment } from 'react';
import { SwipeProvider } from 'expo-swipe/expo';
const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;
export default function App() {
  return <SwipeRoot><View /></SwipeRoot>;
}
`;
    expect(analyze(source)).toEqual({
      status: 'present',
      guarded: true,
      entry: 'expo-swipe/expo',
      file: 'App.tsx',
    });
  });

  it('reports an unguarded provider', () => {
    const source = `import { SwipeProvider } from 'expo-swipe/expo';
export default function App() {
  return <SwipeProvider><View /></SwipeProvider>;
}
`;
    const result = analyze(source);
    expect(result.status).toBe('unguarded');
  });

  it('reports a missing provider', () => {
    expect(analyze(appTsx).status).toBe('missing');
  });

  it('reports the wrong entry for a bare app', () => {
    const source = `import { Fragment } from 'react';
import { SwipeProvider } from 'expo-swipe/expo';
const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;
export default function App() {
  return <SwipeRoot><View /></SwipeRoot>;
}
`;
    const result = analyze(source, 'App.tsx', false);
    expect(result.status).toBe('wrong-entry');
  });

  it('says it cannot tell when the file cannot be parsed', () => {
    const result = analyze('export default function App( {');
    expect(result).toMatchObject({ status: 'unknown', reason: expect.stringMatching(/^could not parse \S+/) });
  });
});

describe('findRootComponent', () => {
  const files = (paths: string[]) => (path: string) => paths.includes(path);

  it('prefers the Expo Router root layout when app/ exists', () => {
    const exists = files([
      '/app/src/app/_layout.tsx',
      '/app/app/_layout.tsx',
      '/app/App.tsx',
    ]);
    expect(findRootComponent('/app', exists, true, true)).toBe('src/app/_layout.tsx');
  });

  it('finds app/_layout.tsx when there is no src directory', () => {
    const exists = files(['/app/app/_layout.tsx', '/app/App.tsx']);
    expect(findRootComponent('/app', exists, true, true)).toBe('app/_layout.tsx');
  });

  it('falls back to App.tsx', () => {
    const exists = files(['/app/App.tsx']);
    expect(findRootComponent('/app', exists, true, false)).toBe('App.tsx');
  });

  it('returns null when no root component is found', () => {
    expect(findRootComponent('/app', () => false, true, false)).toBeNull();
  });
});

describe('planRootComponentEdit', () => {
  it('wraps App.tsx behind __DEV__ and adds the import and guard', () => {
    const result = plan(appTsx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("import { Fragment } from 'react';");
    expect(result.content).toContain("import { SwipeProvider } from 'expo-swipe/expo';");
    expect(result.content).toContain('const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;');
    expect(result.content).toContain('<SwipeRoot>');
    expect(result.content).toContain('</SwipeRoot>');
    expect(result.content).toContain('<StatusBar style="auto" />');
    expect(analyze(result.content).status).toBe('present');
  });

  it('uses React.Fragment when React is already imported', () => {
    const result = plan(layoutTsx, 'src/app/_layout.tsx');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain('const SwipeRoot = __DEV__ ? SwipeProvider : React.Fragment;');
    expect(result.content).not.toContain("import { Fragment } from 'react';");
    expect(result.content).toContain('<SwipeRoot><Stack screenOptions={{ headerShown: false }} /></SwipeRoot>');
    expect(analyze(result.content, 'src/app/_layout.tsx').status).toBe('present');
  });

  it('adds Fragment to an existing named react import', () => {
    const source = `import { useState } from 'react';\nimport { Text } from 'react-native';\n\nexport default function App() {\n  const [x] = useState(1);\n  return <Text>{x}</Text>;\n}\n`;
    const result = plan(source);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("import { useState, Fragment } from 'react';");
  });

  it('handles a default-exported arrow component', () => {
    const result = plan(arrowApp);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain('<SwipeRoot><View /></SwipeRoot>');
    expect(analyze(result.content).status).toBe('present');
  });

  it('uses the bare entry for a bare React Native app', () => {
    const result = plan(arrowApp, 'App.tsx', false);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("import { SwipeProvider } from 'expo-swipe';");
    expect(result.content).not.toContain('expo-swipe/expo');
  });

  it('is idempotent', () => {
    const first = plan(appTsx);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = plan(first.content);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.content).toBe(first.content);
  });

  it('leaves a component with several returns to the developer', () => {
    const source = `export default function App() {\n  if (false) return <View />;\n  return <Text />;\n}\n`;
    const result = plan(source);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.manual).toContain('__DEV__');
  });

  it('leaves an unguarded existing provider to the developer', () => {
    const source = `import { SwipeProvider } from 'expo-swipe/expo';\nexport default function App() {\n  return <SwipeProvider><View /></SwipeProvider>;\n}\n`;
    const result = plan(source);
    expect(result.ok).toBe(false);
  });

  it('leaves a class component or non-JSX root to the developer', () => {
    const source = `export default function App() {\n  return null;\n}\n`;
    const result = plan(source);
    expect(result.ok).toBe(false);
  });
});

describe('root component entry when expo-ai is not installed', () => {
  it('flags expo-swipe/expo in an Expo app without expo-ai', () => {
    const source = `import { Fragment } from 'react';
import { SwipeProvider } from 'expo-swipe/expo';
const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;
export default function App() {
  return <SwipeRoot><View /></SwipeRoot>;
}
`;
    const result = analyzeRootComponent({ source, file: 'App.tsx', isExpo: true, hasExpoAi: false });
    expect(result.status).toBe('wrong-entry');
    if (result.status !== 'wrong-entry') return;
    expect(result.expected).toBe('expo-swipe');
  });

  it('plans the main entry for an Expo app without expo-ai', () => {
    const result = planRootComponentEdit({ source: appTsx, file: 'App.tsx', isExpo: true, hasExpoAi: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.content).toContain("import { SwipeProvider } from 'expo-swipe';");
    expect(result.content).not.toContain('expo-swipe/expo');
  });
});

describe('planRootComponentEdit import handling', () => {
  const APP = `export default function App() {\n  return <View />;\n}\n`;
  const content = (source: string) => {
    const result = plan(source);
    if (!result.ok) throw new Error(result.manual);
    return result.content;
  };

  it.each([
    ['import type { ReactNode }', `import type { ReactNode } from 'react';\n`],
    ['import type React', `import type React from 'react';\n`],
    ['import type * as React', `import type * as React from 'react';\n`],
    ['an inline type Fragment', `import { type Fragment as F } from 'react';\n`],
  ])('takes Fragment from a runtime import next to %s', (_label, typeImport) => {
    const result = content(typeImport + APP);
    expect(result).toContain(typeImport.trim());
    expect(result).toContain("import { Fragment } from 'react';");
    expect(result).toContain('__DEV__ ? SwipeProvider : Fragment;');
  });

  it('uses the runtime React import when a type import follows it', () => {
    const source = `import React from 'react';\nimport type { ReactNode } from 'react';\n${APP}`;
    expect(content(source)).toContain('__DEV__ ? SwipeProvider : React.Fragment;');
  });

  it('imports SwipeProvider next to a type import of it', () => {
    const source = `import type { SwipeProvider as P } from 'expo-swipe/expo';\n${APP}`;
    expect(content(source)).toContain("\nimport { SwipeProvider } from 'expo-swipe/expo';\n");
  });

  it('keeps directives, trailing comments and CRLF', () => {
    const result = content(`'use client';\r\nimport { View } from 'react-native'; // ui\r\n${APP.replace(/\n/g, '\r\n')}`);
    expect(result.startsWith(`'use client';\r\nimport { View } from 'react-native'; // ui\r\nimport { Fragment }`)).toBe(true);
    expect(result.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('puts the lines after a directive in a file without imports', () => {
    expect(content(`'use client';\n${APP}`).startsWith(`'use client';\nimport { Fragment } from 'react';\n`)).toBe(true);
  });
});
