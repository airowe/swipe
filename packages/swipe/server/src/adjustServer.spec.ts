import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test';
import { analyzeComponent } from './adjust';
import { parseThemeModule } from './tokens';
import { createSwipeServer } from './server';
import type { AskFn } from './redesign';

// Real git commands can take longer than Bun's 5 s default on a loaded machine.
setDefaultTimeout(60_000);

const CARD = `import { StyleSheet, Text, View } from 'react-native';

export function Card({ name }: { name: string }) {
  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Text style={styles.name}>{name}</Text>
      </View>
      <Text style={styles.blurb}>Hello there</Text>
      <View style={styles.bottomRow}>
        <Text style={styles.price}>$28</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    gap: 10,
  },
  topRow: {
    gap: 12,
  },
  name: {
    color: '#111827',
  },
  blurb: {
    color: '#4B5563',
  },
  price: {
    color: '#111827',
  },
  bottomRow: {
    flexDirection: 'row',
  },
});
`;

const TOKENS = `import { StyleSheet, Text, View } from 'react-native';
import { colors } from './tokens';

export function Pill({ label }: { label: string }) {
  return (
    <View style={styles.pill}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    backgroundColor: colors.brand,
    borderRadius: 999,
  },
  text: {
    color: '#111827',
  },
});
`;

const HOOKED = `import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

export function Counter() {
  const [count] = useState(0);
  return (
    <View style={styles.box}>
      <Text style={styles.text}>{count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    padding: 8,
    backgroundColor: '#FFFFFF',
  },
  text: {
    color: '#111827',
  },
});
`;

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    encoding: 'utf8',
  });
}

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'swipe-adjust-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/components'), { recursive: true });
  writeFileSync(join(root, 'src/components/Card.tsx'), CARD);
  writeFileSync(join(root, 'src/components/Pill.tsx'), TOKENS);
  writeFileSync(join(root, 'src/components/Counter.tsx'), HOOKED);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'initial');
  return root;
}

type StartOptions = { ask?: AskFn; tokensPath?: string };

async function start(root: string, options: StartOptions = {}) {
  const server = createSwipeServer({
    root,
    ask: options.ask ?? (() => Promise.resolve('')),
    pollTimeoutMs: 50,
    ...(options.tokensPath ? { tokensPath: options.tokensPath } : {}),
  });
  cleanup.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${address.port}`, root };
}

async function post(base: string, path: string, body: unknown) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const CARD_BASE = {
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: '',
  allowedImports: ['react-native'],
};

describe('adjust inspect', () => {
  it('returns the style and reorder model for a component', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const response = await post(base, '/adjust/inspect', {
      relativeFile: 'src/components/Card.tsx',
      name: 'Card',
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { model: unknown };
    expect(body.model).toEqual(analyzeComponent(CARD, 'Card'));
  });

  it('rejects malformed bodies, paths outside the root and missing files', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    expect((await post(base, '/adjust/inspect', { relativeFile: 4, name: 'Card' })).status).toBe(400);
    expect((await post(base, '/adjust/inspect', { relativeFile: '../outside.tsx', name: 'Card' })).status).toBe(400);
    expect((await post(base, '/adjust/inspect', { relativeFile: 'src/components/Nope.tsx', name: 'Nope' })).status).toBe(404);
  });
});

describe('adjust preview', () => {
  it('applies literal style changes deterministically and returns compiled code', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const changes = [
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FDE68A' },
      { kind: 'style', styleName: 'card', property: 'padding', value: 24 },
      { kind: 'style', styleName: 'card', property: 'width', value: 320 },
      { kind: 'reorder', order: [2, 0, 1] },
    ];
    const response = await post(base, '/adjust/preview', { ...CARD_BASE, changes });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      baseSource: string;
      source: string;
      code: string | null;
      applied: unknown[];
      unsupported: unknown[];
    };
    expect(body.ok).toBe(true);
    expect(body.baseSource).toBe(CARD);
    expect(body.applied).toEqual(changes);
    expect(body.unsupported).toEqual([]);
    expect(body.source).toContain("backgroundColor: '#FDE68A',");
    expect(body.source).toContain('padding: 24,');
    expect(body.source).toContain('width: 320,');
    expect(body.source.indexOf('<View style={styles.bottomRow}>')).toBeLessThan(
      body.source.indexOf('<View style={styles.topRow}>'),
    );
    expect(body.code).toContain('react-native');
    expect(readFileSync(join(root, 'src/components/Card.tsx'), 'utf8')).toBe(CARD);
  });

  it('reports unsupported changes alongside the ones it could preview', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const response = await post(base, '/adjust/preview', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes: [
        { kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' },
        { kind: 'style', styleName: 'pill', property: 'borderRadius', value: 12 },
      ],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      source: string;
      code: string | null;
      applied: unknown[];
      unsupported: Array<{ change: unknown; reason: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.applied).toEqual([{ kind: 'style', styleName: 'pill', property: 'borderRadius', value: 12 }]);
    expect(body.unsupported).toHaveLength(1);
    expect(body.unsupported[0].reason).toMatch(/not a literal/);
    expect(body.source).toContain('backgroundColor: colors.brand,');
    expect(body.code).not.toBeNull();
  });

  it('returns ok false when nothing can be previewed deterministically', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const response = await post(base, '/adjust/preview', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes: [{ kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' }],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      baseSource: string;
      source: string;
      code: string | null;
      applied: unknown[];
      unsupported: unknown[];
    };
    expect(body.ok).toBe(false);
    expect(body.code).toBeNull();
    expect(body.baseSource).toBe(TOKENS);
    expect(body.applied).toEqual([]);
    expect(body.unsupported).toHaveLength(1);
  });

  it('rejects an edit that fails the same checks as versions', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const response = await post(base, '/adjust/preview', {
      relativeFile: 'src/components/Counter.tsx',
      name: 'Counter',
      signature: '',
      allowedImports: ['react', 'react-native'],
      changes: [{ kind: 'style', styleName: 'box', property: 'padding', value: 4 }],
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/hook signature mismatch/);
  });

  it('rejects malformed change lists', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    expect((await post(base, '/adjust/preview', { ...CARD_BASE, changes: 'nope' })).status).toBe(400);
    expect(
      (await post(base, '/adjust/preview', { ...CARD_BASE, changes: [{ kind: 'style', styleName: 'card' }] })).status,
    ).toBe(400);
    expect(
      (await post(base, '/adjust/preview', { ...CARD_BASE, changes: [{ kind: 'reorder', order: 'x' }] })).status,
    ).toBe(400);
    expect(
      (await post(base, '/adjust/preview', { ...CARD_BASE, changes: [{ kind: 'other' }] })).status,
    ).toBe(400);
  });
});

describe('adjust keep', () => {
  it('writes literal changes with the deterministic AST edit and returns the diff', async () => {
    const root = makeRepo();
    const askCalls: string[] = [];
    const { base } = await start(root, {
      ask: (prompt) => {
        askCalls.push(prompt);
        return Promise.resolve('');
      },
    });
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());

    const changes = [
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FDE68A' },
      { kind: 'style', styleName: 'card', property: 'width', value: 320 },
      { kind: 'reorder', order: [2, 0, 1] },
    ];
    const response = await post(base, '/adjust/keep', { ...CARD_BASE, changes, baseSource: CARD });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; diff: string; method: string };
    expect(body.file).toBe('src/components/Card.tsx');
    expect(body.method).toBe('ast');
    expect(body.diff).toContain("+    backgroundColor: '#FDE68A',");
    expect(body.diff).toContain('+    width: 320,');
    expect(body.diff).not.toContain('Pill.tsx');
    expect(askCalls).toEqual([]);
    const written = readFileSync(join(root, 'src/components/Card.tsx'), 'utf8');
    expect(written.endsWith('\n')).toBe(true);
    expect(git(root, 'diff', '--name-only').trim()).toBe('src/components/Card.tsx');
    const printed = log.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(printed).toContain(body.diff);
  });

  it('refuses to write when the file changed since the preview', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    const response = await post(base, '/adjust/keep', {
      ...CARD_BASE,
      changes: [{ kind: 'style', styleName: 'card', property: 'padding', value: 24 }],
      baseSource: `${CARD}// edited\n`,
    });
    expect(response.status).toBe(409);
    expect(readFileSync(join(root, 'src/components/Card.tsx'), 'utf8')).toBe(CARD);
  });

  it('asks Nexus once with the exact values when a value is not a literal and writes the reply', async () => {
    const root = makeRepo();
    const askCalls: Array<{ prompt: string; direction: string }> = [];
    const edited = TOKENS.replace('backgroundColor: colors.brand,', "backgroundColor: '#FF5A1F',");
    const { base } = await start(root, {
      ask: (prompt, direction) => {
        askCalls.push({ prompt, direction });
        return Promise.resolve(`\`\`\`tsx\n${edited}\`\`\``);
      },
    });
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());

    const changes = [
      { kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' },
      { kind: 'style', styleName: 'pill', property: 'borderRadius', value: 12 },
    ];
    const response = await post(base, '/adjust/keep', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes,
      baseSource: TOKENS,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { file: string; diff: string; method: string };
    expect(body.method).toBe('nexus');
    expect(askCalls).toHaveLength(1);
    expect(askCalls[0].direction).toBe('adjust');
    expect(askCalls[0].prompt).toContain("styles.pill.backgroundColor = '#FF5A1F'");
    expect(askCalls[0].prompt).not.toContain('styles.pill.borderRadius');
    expect(askCalls[0].prompt).toContain('borderRadius: 12,');
    expect(body.diff).toContain("+    backgroundColor: '#FF5A1F',");
    expect(readFileSync(join(root, 'src/components/Pill.tsx'), 'utf8')).toBe(edited);
  });

  it('refuses to write over a file that was edited while the model was answering', async () => {
    const root = makeRepo();
    const file = join(root, 'src/components/Pill.tsx');
    const byHand = `${TOKENS}// edited by hand\n`;
    const { base } = await start(root, {
      ask: () => {
        writeFileSync(file, byHand);
        return Promise.resolve(TOKENS.replace('backgroundColor: colors.brand,', "backgroundColor: '#FF5A1F',"));
      },
    });
    const response = await post(base, '/adjust/keep', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes: [{ kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' }],
    });
    expect(response.status).toBe(409);
    expect(readFileSync(file, 'utf8')).toBe(byHand);
  });

  it('does not write through a link out of the project made while the model was answering', async () => {
    const root = makeRepo();
    const file = join(root, 'src/components/Pill.tsx');
    const outside = join(mkdtempSync(join(tmpdir(), 'swipe-outside-')), 'Pill.tsx');
    cleanup.push(() => rmSync(dirname(outside), { recursive: true, force: true }));
    writeFileSync(outside, TOKENS);
    const { base } = await start(root, {
      ask: () => {
        rmSync(file);
        symlinkSync(outside, file);
        return Promise.resolve(TOKENS.replace('backgroundColor: colors.brand,', "backgroundColor: '#FF5A1F',"));
      },
    });
    const response = await post(base, '/adjust/keep', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes: [{ kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' }],
    });
    expect(response.status).toBe(409);
    expect(readFileSync(outside, 'utf8')).toBe(TOKENS);
  });

  it('rejects a Nexus reply that fails the version checks without writing', async () => {
    const root = makeRepo();
    const { base } = await start(root, {
      ask: () =>
        Promise.resolve(
          "import { View } from 'expo-linear-gradient';\nexport function Pill() { return <View />; }\n",
        ),
    });
    const response = await post(base, '/adjust/keep', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes: [{ kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' }],
      baseSource: TOKENS,
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/import not allowed/);
    expect(readFileSync(join(root, 'src/components/Pill.tsx'), 'utf8')).toBe(TOKENS);
  });

  it('rejects a Nexus reply that drops the default export without writing', async () => {
    const root = makeRepo();
    const app = `import { StyleSheet, Text, View } from 'react-native';

export default function App({ label }: { label: string }) {
  return (
    <View style={styles.box}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: 8 },
  text: { color: colors.brand },
});
`;
    writeFileSync(join(root, 'src/App.tsx'), app);
    const { base } = await start(root, {
      ask: () =>
        Promise.resolve(
          "import { StyleSheet, Text, View } from 'react-native';\nexport function App({ label }: { label: string }) { return <View><Text>{label}</Text></View>; }\n",
        ),
    });
    const response = await post(base, '/adjust/keep', {
      relativeFile: 'src/App.tsx',
      name: 'App',
      signature: '',
      allowedImports: ['react-native'],
      changes: [{ kind: 'style', styleName: 'text', property: 'color', value: '#111827' }],
      baseSource: app,
    });
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/default export/i);
    expect(readFileSync(join(root, 'src/App.tsx'), 'utf8')).toBe(app);
  });

  it('writes one key when the reply adds the changed key next to the old one', async () => {
    const root = makeRepo();
    const edited = TOKENS.replace('  pill: {\n', "  pill: {\n    backgroundColor: '#FF5A1F',\n");
    const { base } = await start(root, { ask: () => Promise.resolve(edited) });
    const log = spyOn(console, 'log').mockImplementation(() => {});
    cleanup.push(() => log.mockRestore());
    const response = await post(base, '/adjust/keep', {
      relativeFile: 'src/components/Pill.tsx',
      name: 'Pill',
      signature: '',
      allowedImports: ['react-native', './tokens'],
      changes: [{ kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' }],
      baseSource: TOKENS,
    });
    expect(response.status).toBe(200);
    expect(readFileSync(join(root, 'src/components/Pill.tsx'), 'utf8')).toBe(
      TOKENS.replace('backgroundColor: colors.brand,', "backgroundColor: '#FF5A1F',"),
    );
  });

  const asWindowsFile = (source: string) => `\uFEFF${source.trimEnd().replace(/\n/g, '\r\n')}`;

  it.each([
    ['an edited literal', 'Card', CARD, 'padding: 16', { styleName: 'card', property: 'padding', value: 24 }, 'padding: 24'],
    [
      'a model reply',
      'Pill',
      TOKENS,
      'colors.brand',
      { styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' },
      "'#FF5A1F'",
    ],
  ] as const)(
    'keeps the byte order mark, CRLF and missing final newline with %s',
    async (_label, name, source, from, change, to) => {
      const root = makeRepo();
      const relativeFile = `src/components/${name}.tsx`;
      writeFileSync(join(root, relativeFile), asWindowsFile(source));
      const { base } = await start(root, { ask: () => Promise.resolve(source.replace(from, to)) });
      const log = spyOn(console, 'log').mockImplementation(() => {});
      cleanup.push(() => log.mockRestore());
      const response = await post(base, '/adjust/keep', {
        relativeFile,
        name,
        signature: '',
        allowedImports: ['react-native', './tokens'],
        changes: [{ kind: 'style', ...change }],
      });
      expect(response.status).toBe(200);
      expect(readFileSync(join(root, relativeFile), 'utf8')).toBe(asWindowsFile(source.replace(from, to)));
    },
  );

  it('rejects a malformed keep body', async () => {
    const root = makeRepo();
    const { base } = await start(root);
    expect((await post(base, '/adjust/keep', { relativeFile: 'src/components/Card.tsx', name: 'Card' })).status).toBe(400);
  });
});

const THEME_FILE = `export const theme = {
  colors: { accent: '#FF5A1F', surface: '#FFFFFF' },
  spacing: { lg: 16 },
  radius: { card: 12 },
};
`;

function makeTokenRepo(cardSource = CARD): string {
  const root = makeRepo();
  writeFileSync(join(root, 'src/theme.ts'), THEME_FILE);
  writeFileSync(join(root, 'src/components/Card.tsx'), cardSource);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'theme');
  return root;
}

describe('token-aware adjust', () => {
  it('offers app colour and number tokens in the inspect model', async () => {
    const root = makeTokenRepo();
    const { base } = await start(root);
    const response = await post(base, '/adjust/inspect', {
      relativeFile: 'src/components/Card.tsx',
      name: 'Card',
    });
    const body = (await response.json()) as {
      model: {
        tokenColors: Array<{ name: string; expression: string; value: string }>;
        tokenSpacing: Array<{ name: string; expression: string; value: number }>;
        tokenRadius: Array<{ name: string; expression: string; value: number }>;
      };
    };
    expect(body.model.tokenColors).toEqual([
      { name: 'theme.colors.accent', value: '#FF5A1F', expression: 'theme.colors.accent' },
      { name: 'theme.colors.surface', value: '#FFFFFF', expression: 'theme.colors.surface' },
    ]);
    expect(body.model.tokenSpacing).toEqual([{ name: 'theme.spacing.lg', value: 16, expression: 'theme.spacing.lg' }]);
    expect(body.model.tokenRadius).toEqual([{ name: 'theme.radius.card', value: 12, expression: 'theme.radius.card' }]);
  });

  it('writes a token expression and adds its import on preview and keep', async () => {
    const root = makeTokenRepo();
    const { base } = await start(root);
    const changes = [
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: 'theme.colors.accent' },
      { kind: 'style', styleName: 'card', property: 'padding', value: 'theme.spacing.lg' },
      { kind: 'style', styleName: 'card', property: 'borderRadius', value: 'theme.radius.card' },
    ];
    const preview = await post(base, '/adjust/preview', { ...CARD_BASE, changes });
    expect(preview.status).toBe(200);
    const body = (await preview.json()) as {
      ok: boolean;
      source: string;
      code: string | null;
      tokenModule?: { source: string; module: Record<string, unknown> };
    };
    expect(body.ok).toBe(true);
    expect(body.source).toContain("import { theme } from '../theme';");
    expect(body.source).toContain('backgroundColor: theme.colors.accent,');
    expect(body.source).toContain('padding: theme.spacing.lg,');
    expect(body.source).toContain('borderRadius: theme.radius.card,');
    expect(body.tokenModule?.source).toBe('../theme');
    expect((body.tokenModule?.module.theme as { colors: { accent: string } }).colors.accent).toBe('#FF5A1F');
    expect(body.code).not.toBeNull();

    const keep = await post(base, '/adjust/keep', { ...CARD_BASE, changes });
    expect(keep.status).toBe(200);
    const kept = (await keep.json()) as {
      file: string;
      method: string;
      tokenUsage?: { fromTheme: number; total: number };
    };
    expect(kept.method).toBe('ast');
    expect(kept.tokenUsage).toEqual({ fromTheme: 3, total: 8 });
    const written = readFileSync(join(root, 'src/components/Card.tsx'), 'utf8');
    expect(written).toContain("import { theme } from '../theme';");
    expect(written).toContain('backgroundColor: theme.colors.accent,');
  });

  it('rewrites an existing token expression cleanly with a literal or another token', async () => {
    const tokenCard = `import { StyleSheet, View } from 'react-native';
import { theme } from '../theme';

export function Card() {
  return <View style={styles.card} />;
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    backgroundColor: theme.colors.accent,
  },
});
`;
    const root = makeTokenRepo(tokenCard);
    const { base } = await start(root);
    const response = await post(base, '/adjust/preview', {
      relativeFile: 'src/components/Card.tsx',
      name: 'Card',
      signature: '',
      allowedImports: ['react-native', '../theme'],
      changes: [
        { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#000000' },
        { kind: 'style', styleName: 'card', property: 'padding', value: 'theme.spacing.lg' },
      ],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; source: string; code: string | null };
    expect(body.ok).toBe(true);
    expect(body.source).toContain("backgroundColor: '#000000',");
    expect(body.source).toContain('padding: theme.spacing.lg,');
    expect(body.source).not.toContain('theme.colors.accent');
    expect(body.code).not.toBeNull();
  });

  it('detects an existing token value in the inspect model', async () => {
    const tokenCard = `import { StyleSheet, View } from 'react-native';
import { theme } from '../theme';

export function Card() {
  return <View style={styles.card} />;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.accent,
    borderRadius: theme.radius.card,
  },
});
`;
    const root = makeTokenRepo(tokenCard);
    const { base } = await start(root);
    const response = await post(base, '/adjust/inspect', {
      relativeFile: 'src/components/Card.tsx',
      name: 'Card',
    });
    const body = (await response.json()) as {
      model: {
        colors: Array<{ value: string | null; display: string; token?: string; literal: boolean }>;
        radius: { value: number | null; token?: string };
      };
    };
    const background = body.model.colors.find((color) => color.display === 'theme.colors.accent');
    expect(background).toMatchObject({ value: '#FF5A1F', token: 'theme.colors.accent', literal: false });
    expect(body.model.radius).toMatchObject({ value: 12, token: 'theme.radius.card' });
  });
});
