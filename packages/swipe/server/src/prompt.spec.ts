import { describe, expect, it } from 'bun:test';
import { buildPrompt, DIRECTIONS } from './prompt';

const baseInput = {
  name: 'ProductCard',
  source: `import { View } from 'react-native';\nexport function ProductCard() { return <View />; }`,
  complaint: 'plain and cramped, make me want to buy it',
  allowedImports: ['react', 'react-native', './Badge'],
  signature: 'useState("")|useMemo(1)',
};

describe('buildPrompt', () => {
  it('includes the complaint, original source, allowed imports, hook signature and export name', () => {
    const prompt = buildPrompt({ ...baseInput, direction: 'Bold and high-contrast' });
    expect(prompt).toContain(baseInput.complaint);
    expect(prompt).toContain(baseInput.source);
    expect(prompt).toContain('Bold and high-contrast');
    expect(prompt).toContain('./Badge');
    expect(prompt).toContain('useState("")|useMemo(1)');
    expect(prompt).toContain('export function ProductCard');
  });

  it('tells the model to add no hooks when the original has none', () => {
    const prompt = buildPrompt({ ...baseInput, signature: '', direction: 'Minimal' });
    expect(prompt).toMatch(/no hooks/i);
  });

  it('tells the model to keep the original props type so the file still typechecks', () => {
    const prompt = buildPrompt({ ...baseInput, direction: 'Minimal' });
    expect(prompt).toMatch(/props type/i);
    expect(prompt).toMatch(/typecheck/i);
  });

  it('builds on the current version instead of the original when baseSource is given', () => {
    const current = `import { View } from 'react-native';
export function ProductCard() { return <View><Text>current version</Text></View>; }`;
    const prompt = buildPrompt({ ...baseInput, direction: 'Warm', baseSource: current });
    expect(prompt).toContain(current);
    expect(prompt).not.toContain('export function ProductCard() { return <View />; }');
    expect(prompt).toMatch(/current version/i);
  });

  it('asks for code only and names the four directions', () => {
    expect(DIRECTIONS).toHaveLength(4);
    const prompt = buildPrompt({ ...baseInput, direction: DIRECTIONS[0] });
    expect(prompt).toMatch(/only/i);
    expect(new Set(DIRECTIONS).size).toBe(4);
  });
});
