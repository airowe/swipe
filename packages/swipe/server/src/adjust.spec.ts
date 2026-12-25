import { describe, expect, it } from 'bun:test';
import {
  analyzeComponent,
  applyChanges,
  buildAdjustPrompt,
  describeChange,
  mergeDuplicateStyleKeys,
} from './adjust';
import { validateVersion } from './extract';
import { buildTokenContext, parseThemeModule } from './tokens';

const CARD = `import { StyleSheet, Text, View } from 'react-native';

type CardProps = {
  name: string;
};

export function Card({ name }: CardProps) {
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
    borderColor: '#E5E7EB',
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

const MAP_LIST = `import { StyleSheet, Text, View } from 'react-native';

export function TagRow({ tags }: { tags: string[] }) {
  return (
    <View style={styles.row}>
      {tags.map((tag) => (
        <Text key={tag} style={styles.tag}>{tag}</Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 6,
  },
  tag: {
    color: '#111827',
    backgroundColor: '#F3F4F6',
    borderRadius: 999,
    paddingHorizontal: 8,
  },
});
`;

const CONDITIONAL = `import { StyleSheet, Text, View } from 'react-native';

export function Note({ show }: { show: boolean }) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Note</Text>
      {show ? <Text style={styles.hint}>Shown</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 4,
  },
  label: {
    color: '#111827',
  },
  hint: {
    color: '#6B7280',
  },
});
`;

const TOKEN_STYLES = `import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from './tokens';

export function Pill({ label }: { label: string }) {
  return (
    <View style={styles.pill}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    padding: spacing.md,
    backgroundColor: colors.brand,
    borderRadius: 999,
    borderColor: 'white',
  },
  text: {
    color: colors.ink,
  },
});
`;

const BADGE = `import { StyleSheet, Text, View } from 'react-native';

export function Badge({ label }: { label: string }) {
  return (
    <View style={styles.badge}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#FDE68A',
  },
  text: {
    color: '#78350F',
  },
});
`;

const NO_ROOT_STYLE = `import { Text, View } from 'react-native';

export function Plain() {
  return (
    <View>
      <Text>One</Text>
    </View>
  );
}
`;

const INLINE_STYLE = `export function Inline() {
  return (
    <View style={{ padding: 8 }}>
      <View style={{ backgroundColor: '#FFFFFF' }} />
    </View>
  );
}
`;

const ONE_CHILD = `import { StyleSheet, Text, View } from 'react-native';

export function Single() {
  return (
    <View style={styles.box}>
      <Text style={styles.text}>Hi</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {},
  text: {
    color: '#000000',
  },
});
`;

const EMPTY_STYLE = `import { StyleSheet, View } from 'react-native';

export function Empty() {
  return <View style={styles.box} />;
}

const styles = StyleSheet.create({
  box: {},
});
`;

describe('analyzeComponent', () => {
  it('groups literal colors by role and value and keeps every target', () => {
    const model = analyzeComponent(CARD, 'Card');
    expect(model.colors).toEqual([
      {
        id: 'background:#FFFFFF',
        role: 'background',
        value: '#FFFFFF',
        display: '#FFFFFF',
        literal: true,
        targets: [{ styleName: 'card', property: 'backgroundColor' }],
      },
      {
        id: 'text:#111827',
        role: 'text',
        value: '#111827',
        display: '#111827',
        literal: true,
        targets: [
          { styleName: 'name', property: 'color' },
          { styleName: 'price', property: 'color' },
        ],
      },
      {
        id: 'text:#4B5563',
        role: 'text',
        value: '#4B5563',
        display: '#4B5563',
        literal: true,
        targets: [{ styleName: 'blurb', property: 'color' }],
      },
      {
        id: 'accent:#E5E7EB',
        role: 'accent',
        value: '#E5E7EB',
        display: '#E5E7EB',
        literal: true,
        targets: [{ styleName: 'card', property: 'borderColor' }],
      },
    ]);
  });

  it('reads root spacing, size and radius literals', () => {
    const model = analyzeComponent(CARD, 'Card');
    expect(model.spacingSupported).toBe(true);
    expect(model.padding).toEqual({ styleName: 'card', property: 'padding', value: 16, literal: true });
    expect(model.gap).toEqual({ styleName: 'card', property: 'gap', value: 10, literal: true });
    expect(model.radius).toEqual({ styleName: 'card', property: 'borderRadius', value: 12, literal: true });
    expect(model.width).toEqual({ styleName: 'card', property: 'width', value: null, literal: true });
    expect(model.height).toEqual({ styleName: 'card', property: 'height', value: null, literal: true });
  });

  it('falls back to paddingHorizontal when padding is absent', () => {
    const model = analyzeComponent(BADGE, 'Badge');
    expect(model.padding).toEqual({
      styleName: 'badge',
      property: 'paddingHorizontal',
      value: 8,
      literal: true,
    });
    expect(analyzeComponent(MAP_LIST, 'TagRow').padding).toEqual({
      styleName: 'row',
      property: 'padding',
      value: null,
      literal: true,
    });
  });

  it('marks literal named colors and non-literal token values as not editable', () => {
    const model = analyzeComponent(TOKEN_STYLES, 'Pill');
    const background = model.colors.find((color) => color.role === 'background');
    expect(background).toEqual({
      id: 'background:pill.backgroundColor',
      role: 'background',
      value: null,
      display: 'colors.brand',
      literal: false,
      targets: [{ styleName: 'pill', property: 'backgroundColor' }],
    });
    const accent = model.colors.find((color) => color.role === 'accent');
    expect(accent).toEqual({
      id: 'accent:pill.borderColor',
      role: 'accent',
      value: null,
      display: 'white',
      literal: true,
      targets: [{ styleName: 'pill', property: 'borderColor' }],
    });
    const text = model.colors.find((color) => color.role === 'text');
    expect(text?.literal).toBe(false);
    expect(text?.value).toBeNull();
    expect(model.padding).toEqual({ styleName: 'pill', property: 'padding', value: null, literal: false });
  });

  it('lists static JSX children with readable labels', () => {
    const model = analyzeComponent(CARD, 'Card');
    expect(model.reorder).toEqual({
      reorderable: true,
      children: [
        { index: 0, label: 'View · topRow' },
        { index: 1, label: 'Text · blurb "Hello there"' },
        { index: 2, label: 'View · bottomRow' },
      ],
    });
  });

  it('reports that map children cannot be reordered', () => {
    const model = analyzeComponent(MAP_LIST, 'TagRow');
    expect(model.reorder.reorderable).toBe(false);
    if (!model.reorder.reorderable) expect(model.reorder.reason).toMatch(/map/);
  });

  it('reports that conditional children cannot be reordered', () => {
    const model = analyzeComponent(CONDITIONAL, 'Note');
    expect(model.reorder.reorderable).toBe(false);
    if (!model.reorder.reorderable) expect(model.reorder.reason).toMatch(/expressions/);
  });

  it('reports when there are fewer than two static children', () => {
    const model = analyzeComponent(ONE_CHILD, 'Single');
    expect(model.reorder.reorderable).toBe(false);
    if (!model.reorder.reorderable) expect(model.reorder.reason).toMatch(/fewer than two/);
  });

  it('reports spacing as unsupported when the root has no stylesheet style', () => {
    const model = analyzeComponent(NO_ROOT_STYLE, 'Plain');
    expect(model.spacingSupported).toBe(false);
    expect(model.padding).toBeNull();
    expect(model.gap).toBeNull();
    expect(model.radius).toBeNull();
    expect(model.width).toBeNull();
    expect(model.height).toBeNull();
    expect(model.colors).toEqual([]);
    expect(model.reorder.reorderable).toBe(false);
  });

  it('reports spacing as unsupported for inline styles', () => {
    const model = analyzeComponent(INLINE_STYLE, 'Inline');
    expect(model.spacingSupported).toBe(false);
    expect(model.padding).toBeNull();
  });
});

describe('applyChanges', () => {
  it('replaces a literal color for every target of the color group', () => {
    const result = applyChanges(CARD, 'Card', [
      { kind: 'style', styleName: 'name', property: 'color', value: '#0F766E' },
      { kind: 'style', styleName: 'price', property: 'color', value: '#0F766E' },
    ]);
    expect(result.unsupported).toEqual([]);
    expect(result.applied).toHaveLength(2);
    expect(result.source).toContain('    color: \'#0F766E\',\n  },\n  blurb');
    expect(result.source).toContain('  price: {\n    color: \'#0F766E\',\n  },');
    expect(result.source).toContain("    color: '#4B5563',");
    const check = validateVersion({
      code: result.source,
      name: 'Card',
      allowedImports: ['react-native'],
      expectedSignature: '',
      filename: 'src/components/Card.tsx',
      originalSource: CARD,
    });
    expect(check.ok).toBe(true);
  });

  it('replaces numeric literals and adds missing properties to the style object', () => {
    const result = applyChanges(CARD, 'Card', [
      { kind: 'style', styleName: 'card', property: 'padding', value: 24 },
      { kind: 'style', styleName: 'card', property: 'width', value: 320 },
      { kind: 'style', styleName: 'card', property: 'borderRadius', value: 0 },
    ]);
    expect(result.unsupported).toEqual([]);
    expect(result.source).toContain('    padding: 24,');
    expect(result.source).toContain('    width: 320,\n    padding: 24,');
    expect(result.source).toContain('    borderRadius: 0,');
    expect(result.source).toContain("    borderColor: '#E5E7EB',");
    expect(applyChanges(result.source, 'Card', [
      { kind: 'style', styleName: 'card', property: 'padding', value: 24 },
    ]).source).toBe(result.source);
  });

  it('adds a property to an empty style object', () => {
    const result = applyChanges(EMPTY_STYLE, 'Empty', [
      { kind: 'style', styleName: 'box', property: 'width', value: 200 },
      { kind: 'style', styleName: 'box', property: 'height', value: 80 },
    ]);
    expect(result.unsupported).toEqual([]);
    expect(result.source).toContain('const styles = StyleSheet.create({\n  box: {\n    height: 80,\n    width: 200,\n  },\n});');
  });

  it('skips non-literal values and still applies the other changes', () => {
    const result = applyChanges(TOKEN_STYLES, 'Pill', [
      { kind: 'style', styleName: 'pill', property: 'padding', value: 20 },
      { kind: 'style', styleName: 'pill', property: 'borderColor', value: '#111827' },
      { kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' },
    ]);
    expect(result.applied).toEqual([{ kind: 'style', styleName: 'pill', property: 'borderColor', value: '#111827' }]);
    expect(result.unsupported).toHaveLength(2);
    expect(result.unsupported.map((entry) => entry.change)).toEqual([
      { kind: 'style', styleName: 'pill', property: 'padding', value: 20 },
      { kind: 'style', styleName: 'pill', property: 'backgroundColor', value: '#FF5A1F' },
    ]);
    expect(result.unsupported[0].reason).toMatch(/not a literal/);
    expect(result.source).toContain("borderColor: '#111827',");
    expect(result.source).toContain('padding: spacing.md,');
    expect(result.source).toContain('backgroundColor: colors.brand,');
  });

  it('rejects an unknown style and a value of the wrong type', () => {
    const result = applyChanges(CARD, 'Card', [
      { kind: 'style', styleName: 'nope', property: 'padding', value: 4 },
      { kind: 'style', styleName: 'card', property: 'padding', value: '#FFFFFF' },
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: 12 },
      { kind: 'style', styleName: 'card', property: 'padding', value: Number.NaN },
    ]);
    expect(result.applied).toEqual([]);
    expect(result.unsupported).toHaveLength(4);
    expect(result.source).toBe(CARD);
  });

  it('reorders static children and keeps indentation', () => {
    const result = applyChanges(CARD, 'Card', [{ kind: 'reorder', order: [2, 0, 1] }]);
    expect(result.unsupported).toEqual([]);
    const order = ['<View style={styles.bottomRow}>', '<View style={styles.topRow}>', '<Text style={styles.blurb}>'];
    const positions = order.map((needle) => result.source.indexOf(needle));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(result.source).toContain("      </View>\n      <View style={styles.topRow}>");
    expect(result.source).toContain("      </View>\n      <Text style={styles.blurb}>");
    expect(validateVersion({
      code: result.source,
      name: 'Card',
      allowedImports: ['react-native'],
      expectedSignature: '',
      filename: 'src/components/Card.tsx',
      originalSource: CARD,
    }).ok).toBe(true);
    expect(applyChanges(result.source, 'Card', [{ kind: 'reorder', order: [1, 2, 0] }]).source).toBe(CARD);
  });

  it('rejects reordering when children are dynamic or the order is not a permutation', () => {
    const dynamic = applyChanges(MAP_LIST, 'TagRow', [{ kind: 'reorder', order: [0] }]);
    expect(dynamic.applied).toEqual([]);
    expect(dynamic.unsupported[0].reason).toMatch(/map/);
    const invalid = applyChanges(CARD, 'Card', [{ kind: 'reorder', order: [0, 0, 1] }]);
    expect(invalid.applied).toEqual([]);
    expect(invalid.source).toBe(CARD);
  });

  it('combines a style change and a reorder in one pass', () => {
    const result = applyChanges(CARD, 'Card', [
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FDE68A' },
      { kind: 'reorder', order: [1, 2, 0] },
    ]);
    expect(result.unsupported).toEqual([]);
    expect(result.applied).toHaveLength(2);
    expect(result.source).toContain("backgroundColor: '#FDE68A',");
    expect(result.source.indexOf('<Text style={styles.blurb}>')).toBeLessThan(
      result.source.indexOf('<View style={styles.bottomRow}>'),
    );
  });
});

describe('buildAdjustPrompt', () => {
  it('states the exact style values, reorder order and hook rule', () => {
    const prompt = buildAdjustPrompt({
      name: 'Card',
      source: CARD,
      signature: 'useState:1',
      allowedImports: ['react-native'],
      changes: [
        { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FDE68A' },
        { kind: 'style', styleName: 'card', property: 'width', value: 320 },
        { kind: 'reorder', order: [2, 0, 1] },
      ],
    });
    expect(prompt).toContain('Component: Card');
    expect(prompt).toContain("styles.card.backgroundColor = '#FDE68A'");
    expect(prompt).toContain('styles.card.width = 320');
    expect(prompt).toContain('reorder');
    expect(prompt).toContain('2, 0, 1');
    expect(prompt).toContain('useState:1');
    expect(prompt).toContain('react-native');
    expect(prompt).toContain('export function Card');
    expect(prompt).toContain('Return only the complete TSX source');
  });
});

describe('border width and shadow', () => {
  const SOURCE = `import { StyleSheet, Text, View } from 'react-native';

export function Card({ name }: { name: string }) {
  return (
    <View style={styles.card}>
      <Text style={styles.name}>{name}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    borderWidth: 2,
    boxShadow: '0px 2px 4px rgba(0, 0, 0, 0.2)',
    backgroundColor: '#FFFFFF',
  },
  name: { color: '#111827' },
});
`;

  it('reads borderWidth and boxShadow and applies both changes', () => {
    const model = analyzeComponent(SOURCE, 'Card');
    expect(model.borderWidth).toEqual({
      styleName: 'card',
      property: 'borderWidth',
      value: 2,
      literal: true,
    });
    expect(model.shadow).toEqual({
      styleName: 'card',
      property: 'boxShadow',
      value: true,
      literal: true,
    });
    const result = applyChanges(SOURCE, 'Card', [
      { kind: 'style', styleName: 'card', property: 'borderWidth', value: 4 },
      { kind: 'style', styleName: 'card', property: 'boxShadow', value: 'none' },
    ]);
    expect(result.unsupported).toEqual([]);
    expect(result.source).toContain('borderWidth: 4');
    expect(result.source).toContain("boxShadow: 'none'");
  });

  it('defaults to no shadow and adds borderWidth and boxShadow when absent', () => {
    const model = analyzeComponent(CARD, 'Card');
    expect(model.borderWidth).toEqual({
      styleName: 'card',
      property: 'borderWidth',
      value: null,
      literal: true,
    });
    expect(model.shadow).toEqual({
      styleName: 'card',
      property: 'boxShadow',
      value: false,
      literal: true,
    });
    const result = applyChanges(CARD, 'Card', [
      { kind: 'style', styleName: 'card', property: 'borderWidth', value: 2 },
      { kind: 'style', styleName: 'card', property: 'boxShadow', value: '0px 4px 12px rgba(0, 0, 0, 0.25)' },
    ]);
    expect(result.unsupported).toEqual([]);
    expect(result.source).toContain('borderWidth: 2');
    expect(result.source).toContain("boxShadow: '0px 4px 12px rgba(0, 0, 0, 0.25)'");
  });
});

const styledCard = (card: string, before = '', after = ''): string => `import { StyleSheet, Text, View } from 'react-native';
${before}
export function Card() {
  return (
    <View style={styles.card}>
      <Text style={styles.label}>Hello</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: ${card},
  label: { color: '#111827' },
});
${after}`;

const setPadding = (source: string, value = 20) =>
  applyChanges(source, 'Card', [{ kind: 'style', styleName: 'card', property: 'padding', value }]);

describe('applyChanges on an existing or spread key', () => {
  it.each([
    ['a quoted key', `{\n    'padding': 16,\n  }`, `{\n    'padding': 20,\n  }`],
    ['a computed string key', `{\n    ['padding']: 16,\n  }`, `{\n    ['padding']: 20,\n  }`],
    [
      'a key after a spread',
      `{\n    ...base,\n    padding: 16,\n  }`,
      `{\n    ...base,\n    padding: 20,\n  }`,
    ],
    [
      'a key before a spread',
      `{\n    padding: 16,\n    ...shadow,\n  }`,
      `{\n    padding: 20,\n    ...shadow,\n  }`,
    ],
    [
      'a key before and after a spread',
      `{\n    padding: 8,\n    ...base,\n    padding: 16,\n  }`,
      `{\n    padding: 8,\n    ...base,\n    padding: 20,\n  }`,
    ],
    [
      'a shorthand next to its longhand',
      `{\n    padding: 16,\n    paddingHorizontal: 8,\n  }`,
      `{\n    padding: 20,\n    paddingHorizontal: 8,\n  }`,
    ],
  ])('updates %s in place', (_label, before, after) => {
    const result = setPadding(styledCard(before));
    expect(result.unsupported).toEqual([]);
    expect(result.source).toBe(styledCard(after));
  });

  it('updates a negative number', () => {
    const result = applyChanges(styledCard('{ margin: -4 }'), 'Card', [
      { kind: 'style', styleName: 'card', property: 'margin', value: -8 },
    ]);
    expect(result.source).toBe(styledCard('{ margin: -8 }'));
  });

  it('does not add a second key next to a getter of that name', () => {
    const source = styledCard(`{\n    get padding() { return 16; },\n  }`);
    const result = setPadding(source);
    expect(result.source).toBe(source);
    expect(result.unsupported[0].reason).toMatch(/not a literal/);
  });

  it('refuses a key that a later spread of a local object overrides', () => {
    const source = styledCard(`{\n    padding: 8,\n    ...base,\n  }`, 'const base = { padding: 16 };');
    const result = setPadding(source);
    expect(result.source).toBe(source);
    expect(result.unsupported[0].reason).toBe('padding is overridden by the spread after it');
  });

  it.each([
    ['last', `{\n    ...base,\n  }`, `{\n    ...base,\n    padding: 20,\n  }`],
    ['last without a trailing comma', `{\n    ...base\n  }`, `{\n    ...base,\n    padding: 20\n  }`],
    [
      'last with a trailing comment',
      `{\n    ...base // shared\n  }`,
      `{\n    ...base, // shared\n    padding: 20\n  }`,
    ],
    [
      'before other keys',
      `{\n    ...base, // shared\n    margin: 4,\n  }`,
      `{\n    ...base, // shared\n    padding: 20,\n    margin: 4,\n  }`,
    ],
    ['on one line', `{ ...base, margin: 4 }`, `{ ...base, padding: 20, margin: 4 }`],
    ['alone on one line', `{ ...base }`, `{ ...base, padding: 20 }`],
    ['a dynamic key', `{\n    [side]: 4,\n  }`, `{\n    [side]: 4,\n    padding: 20,\n  }`],
  ])('adds a missing key after a spread that is %s', (_label, before, after) => {
    const result = setPadding(styledCard(before));
    expect(result.unsupported).toEqual([]);
    expect(result.source).toBe(styledCard(after));
  });
});

describe('applyChanges keeps comments and formatting', () => {
  it.each([
    [
      'the comment above the first key',
      `{\n    // brand surface\n    backgroundColor: 'white',\n  }`,
      `{\n    padding: 20,\n    // brand surface\n    backgroundColor: 'white',\n  }`,
    ],
    [
      'the comment beside the opening brace',
      `{ // main card\n    margin: 4,\n  }`,
      `{ // main card\n    padding: 20,\n    margin: 4,\n  }`,
    ],
    [
      'an inline comment before the first key',
      `{ /* outer */ margin: 4 }`,
      `{ padding: 20, /* outer */ margin: 4 }`,
    ],
    ['a comment in an empty object', `{\n    // filled in later\n  }`, `{\n    // filled in later\n    padding: 20,\n  }`],
    ['a block comment in an empty object', `{ /* later */ }`, `{ /* later */ padding: 20 }`],
  ])('keeps %s', (_label, before, after) => {
    expect(setPadding(styledCard(before)).source).toBe(styledCard(after));
  });

  it.each([`'red'`, `"red"`])('writes a string with quotes, backslashes and a line break over %s', (current) => {
    const value = `it's "C:\\new"\nline`;
    const result = applyChanges(styledCard(`{ backgroundColor: ${current} }`), 'Card', [
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value },
    ]);
    expect(analyzeComponent(result.source, 'Card').colors[0]?.display).toBe(value);
  });

  it('keeps the quote style of the string it replaces', () => {
    const result = applyChanges(styledCard('{ backgroundColor: "#FFFFFF" }'), 'Card', [
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#0F766E' },
    ]);
    expect(result.source).toBe(styledCard('{ backgroundColor: "#0F766E" }'));
  });

  it.each([
    ['an added key', `{\n    margin: 4,\n  }`],
    ['an added key after a spread', `{\n    ...base,\n  }`],
    ['an empty object', `{}`],
  ])('uses the line endings of a CRLF file for %s', (_label, card) => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    const lf = styledCard(card);
    expect(setPadding(crlf(lf)).source).toBe(crlf(setPadding(lf).source));
    expect(setPadding(lf).source).toContain('padding: 20');
  });

  it('keeps a byte order mark and a missing final newline', () => {
    const source = `\uFEFF${styledCard('{ padding: 16 }').trimEnd()}`;
    expect(setPadding(source).source).toBe(source.replace('padding: 16', 'padding: 20'));
  });
});

describe('two style sheets with the same style name', () => {
  const DARK = `
const darkStyles = StyleSheet.create({
  card: { padding: 4, backgroundColor: '#000000' },
});
`;
  const source = styledCard(`{ padding: 16, backgroundColor: '#FFFFFF' }`, '', DARK);

  it('edits the sheet the root element uses', () => {
    const model = analyzeComponent(source, 'Card');
    expect(model.padding).toMatchObject({ styleName: 'styles.card', value: 16 });
    const result = applyChanges(source, 'Card', [
      { kind: 'style', styleName: model.padding!.styleName, property: 'padding', value: 20 },
    ]);
    expect(result.source).toBe(source.replace('padding: 16', 'padding: 20'));
  });

  it('lists the colours of both sheets with their own targets', () => {
    expect(analyzeComponent(source, 'Card').colors.map((color) => [color.value, color.targets])).toEqual([
      ['#FFFFFF', [{ styleName: 'styles.card', property: 'backgroundColor' }]],
      ['#000000', [{ styleName: 'darkStyles.card', property: 'backgroundColor' }]],
      ['#111827', [{ styleName: 'label', property: 'color' }]],
    ]);
  });

  it('leaves out a style of a sheet that has no name to edit it by', () => {
    const unnamed = styledCard(
      `{ backgroundColor: '#FFFFFF' }`,
      '',
      `register(StyleSheet.create({ card: { backgroundColor: '#000000' } }));\n`,
    );
    expect(analyzeComponent(unnamed, 'Card').colors.map((color) => color.value)).toEqual(['#FFFFFF', '#111827']);
  });

  it('refuses the bare name instead of picking a sheet', () => {
    const result = setPadding(source);
    expect(result.source).toBe(source);
    expect(result.unsupported).toHaveLength(1);
  });

  it('names the sheet in the model prompt', () => {
    expect(
      describeChange({ kind: 'style', styleName: 'darkStyles.card', property: 'padding', value: 20 }),
    ).toBe('darkStyles.card.padding = 20');
  });
});

describe('the root element of a component', () => {
  it('is not a style of another object with the same name', () => {
    const source = styledCard('{ padding: 16 }').replace('style={styles.card}', 'style={theme.card}');
    expect(analyzeComponent(source, 'Card').spacingSupported).toBe(false);
  });

  it('is found through a sheet made by a function', () => {
    const source = styledCard('{ padding: 16 }')
      .replace('const styles = StyleSheet.create(', 'const makeStyles = () => StyleSheet.create(')
      .concat('const styles = makeStyles();\n');
    expect(analyzeComponent(source, 'Card').padding).toMatchObject({ styleName: 'card', value: 16 });
  });

  it('is not what a function inside the component returns', () => {
    const source = `import { StyleSheet, View } from 'react-native';
export function Card({ ready }: { ready: boolean }) {
  const row = () => {
    return <View style={styles.row} />;
  };
  if (ready) {
    return <View style={styles.card}>{row()}</View>;
  }
  return null;
}
const styles = StyleSheet.create({ row: { padding: 4 }, card: { padding: 16 } });
`;
    expect(analyzeComponent(source, 'Card').padding).toMatchObject({ styleName: 'card', value: 16 });
  });

  it('is the final return, not an early return', () => {
    const source = `import { StyleSheet, Text, View } from 'react-native';
export function Card({ ready }: { ready: boolean }) {
  if (!ready) {
    return (
      <View style={styles.loading}>
        <Text>Loading</Text>
        <Text>Please wait</Text>
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <Text>Title</Text>
      <Text>Body</Text>
    </View>
  );
}
const styles = StyleSheet.create({ loading: { padding: 4 }, card: { padding: 16 } });
`;
    const model = analyzeComponent(source, 'Card');
    expect(model.padding).toMatchObject({ styleName: 'card', value: 16 });
    const reordered = applyChanges(source, 'Card', [{ kind: 'reorder', order: [1, 0] }]).source;
    expect(reordered.indexOf('Loading')).toBeLessThan(reordered.indexOf('Please wait'));
    expect(reordered.indexOf('Body')).toBeLessThan(reordered.indexOf('Title'));
  });
});

describe('mergeDuplicateStyleKeys', () => {
  const change = { kind: 'style', styleName: 'card', property: 'padding', value: 20 } as const;
  const original = styledCard(`{\n    padding: size * 2,\n    margin: 4,\n  }`);

  it.each([
    [
      'the requested value first',
      `{\n    padding: 20,\n    padding: size * 2,\n    margin: 4,\n  }`,
      `{\n    padding: 20,\n    margin: 4,\n  }`,
    ],
    [
      'the requested value last',
      `{\n    padding: size * 2,\n    margin: 4,\n    padding: 20,\n  }`,
      `{\n    margin: 4,\n    padding: 20,\n  }`,
    ],
    [
      'one line',
      `{ padding: 20, padding: size * 2, margin: 4 }`,
      `{ padding: 20, margin: 4 }`,
    ],
    [
      'a comment beside the dropped key',
      `{\n    padding: 20, // outer\n    padding: size * 2,\n  }`,
      `{\n    // outer\n    padding: 20,\n  }`,
    ],
  ])('keeps one key with %s', (_label, before, after) => {
    expect(mergeDuplicateStyleKeys(styledCard(before), original, [change])).toBe(styledCard(after));
  });

  it('keeps the effective value of a duplicated key nobody asked to change', () => {
    expect(
      mergeDuplicateStyleKeys(styledCard(`{\n    margin: 4,\n    padding: 20,\n    margin: 8,\n  }`), original, [change]),
    ).toBe(styledCard(`{\n    padding: 20,\n    margin: 8,\n  }`));
  });

  it('leaves a getter next to a key of the same name', () => {
    const source = styledCard(`{ get padding() { return 16; }, padding: 20 }`);
    expect(mergeDuplicateStyleKeys(source, original, [change])).toBe(source);
  });

  it('leaves a duplicate the original file already had, and code that does not parse', () => {
    const doubled = styledCard(`{ padding: 8, ...base, padding: 16 }`);
    expect(mergeDuplicateStyleKeys(doubled, doubled, [])).toBe(doubled);
    expect(mergeDuplicateStyleKeys('const = {', original, [change])).toBe('const = {');
  });
});

describe('token values', () => {
  const THEME = `export const theme = { colors: { accent: '#FF5A1F', ink: '#111827' } };\n`;
  const contextOf = (theme: string) =>
    buildTokenContext(parseThemeModule(theme, '/app/src/theme.ts'), 'src/components/Card.tsx', '/app')!;
  const file = (themeImport: string, declaration = '') =>
    `import { StyleSheet, View } from 'react-native';
${themeImport}
${declaration}
export function Card() { return <View style={styles.card} />; }
const styles = StyleSheet.create({ card: { backgroundColor: '#000000' } });
`;
  const setAccent = (source: string, theme = THEME) =>
    applyChanges(
      source,
      'Card',
      [{ kind: 'style', styleName: 'card', property: 'backgroundColor', value: 'theme.colors.accent' }],
      contextOf(theme),
    );

  it.each([
    ['a renamed import', "import { theme as t } from '../theme';", THEME, 't.colors.accent'],
    [
      'a renamed default import',
      "import tokens from '../theme';",
      `${THEME}export default theme;\n`,
      'tokens.colors.accent',
    ],
    [
      'a named import of a theme that is also the default export',
      "import { theme } from '../theme';",
      `${THEME}export default theme;\n`,
      'theme.colors.accent',
    ],
  ])('uses %s', (_label, themeImport, theme, expression) => {
    const source = file(themeImport);
    expect(setAccent(source, theme).source).toBe(source.replace("'#000000'", expression));
  });

  it.each([
    ['a declaration', '', 'const theme = 1;'],
    ['another import', "import { theme } from './other';", ''],
    ['a type import', "import type { theme } from '../theme';", ''],
  ])('refuses a token whose name is taken by %s', (_label, themeImport, declaration) => {
    const source = file(themeImport, declaration);
    const result = setAccent(source);
    expect(result.source).toBe(source);
    expect(result.unsupported[0].reason).toBe('theme already has another meaning in this file');
  });
});
