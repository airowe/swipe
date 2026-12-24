import { describe, expect, it } from 'bun:test';
import { analyzeComponent, applyChanges, buildAdjustPrompt } from './adjust';
import { validateVersion } from './extract';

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
    ]);
    expect(result.applied).toEqual([]);
    expect(result.unsupported).toHaveLength(3);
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
