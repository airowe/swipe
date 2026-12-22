import { describe, expect, it } from 'bun:test';
import { defaultComponentFile } from './componentFile';

describe('defaultComponentFile', () => {
  const cases: Array<[string, { parentFile: string; hasSrcDir: boolean }, string]> = [
    ['parent under src/', { parentFile: 'src/components/Card.tsx', hasSrcDir: true }, 'src/components/PromoBanner.tsx'],
    ['parent under src/ even when the src check is false', { parentFile: 'src/screens/Home.tsx', hasSrcDir: false }, 'src/components/PromoBanner.tsx'],
    ['parent under app/ with a src/ folder', { parentFile: 'app/index.tsx', hasSrcDir: true }, 'src/components/PromoBanner.tsx'],
    ['parent under app/ without src/', { parentFile: 'app/(tabs)/index.tsx', hasSrcDir: false }, 'components/PromoBanner.tsx'],
    ['parent at the project root without src/', { parentFile: 'App.tsx', hasSrcDir: false }, 'components/PromoBanner.tsx'],
    ['parent in a folder named like src', { parentFile: 'srcs/Card.tsx', hasSrcDir: false }, 'components/PromoBanner.tsx'],
  ];

  for (const [label, input, expected] of cases) {
    it(`places the new component for ${label}`, () => {
      expect(defaultComponentFile('PromoBanner', input)).toBe(expected);
    });
  }

  it('never places the new component under app/', () => {
    for (const [, input] of cases) {
      expect(defaultComponentFile('PromoBanner', input).startsWith('app/')).toBe(false);
    }
  });
});
