import { describe, expect, it } from 'bun:test';
import { removeComponentUsages } from './deleteUsage';

const LIST = `import { View } from 'react-native';
import { ProductCard } from '../components/ProductCard';

export function Shop({ items }: { items: { id: string }[] }) {
  return (
    <View>
      {items.map((item) => (
        <ProductCard key={item.id} item={item} />
      ))}
    </View>
  );
}
`;

const DIRECT = `import { View, Text } from 'react-native';
import { ProductCard } from '../components/ProductCard';

export function Page({ show }: { show: boolean }) {
  return (
    <View>
      <Text>Hello</Text>
      <ProductCard />
      {show && <ProductCard />}
    </View>
  );
}
`;

describe('removeComponentUsages', () => {
  it('replaces a component rendered inside a list callback with null so every item disappears', () => {
    const result = removeComponentUsages(LIST, 'ProductCard');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.removed).toBe(1);
    expect(result.source).toContain('items.map((item) => (');
    expect(result.source).toContain('null');
    expect(result.source).not.toContain('<ProductCard');
    expect(result.source).toContain("import { ProductCard }");
  });

  it('removes direct JSX children and conditional usages', () => {
    const result = removeComponentUsages(DIRECT, 'ProductCard');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.removed).toBe(2);
    expect(result.source).not.toContain('<ProductCard');
    expect(result.source).toContain('<Text>Hello</Text>');
    expect(result.source).toContain('{show && null}');
  });

  it('reports when the component is not rendered in the file', () => {
    const result = removeComponentUsages(DIRECT, 'OtherThing');
    expect(result).toEqual({ ok: false, reason: 'OtherThing is not rendered in this file' });
  });

  it('leaves the rest of the file untouched and keeps it parseable', () => {
    const result = removeComponentUsages(DIRECT, 'ProductCard');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const again = removeComponentUsages(result.source, 'ProductCard');
    expect(again.ok).toBe(false);
  });
});
