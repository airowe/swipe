import { describe, expect, it } from 'bun:test';
import { sourceHash } from './sourceHash';
import { parsePlace, placeWriter } from './usagePlace';

const SOURCE = 'export const Page = () => <Card />;\n';

describe('usage places', () => {
  it.each(['app/index.tsx', 'app/(tabs)/[id].tsx', 'src/a:12:b.tsx'])('reads back a place in %s', (relativeFile) => {
    expect(parsePlace(placeWriter(relativeFile, SOURCE)(26))).toEqual({ relativeFile, start: 26, hash: sourceHash(SOURCE) });
  });

  it.each([
    ['nothing', undefined],
    ['an object', { relativeFile: 'App.tsx', start: 1 }],
    ['a file only', 'App.tsx'],
    ['no file', ':1:abc'],
    ['a negative position', 'App.tsx:-1:abc'],
    ['a position that is not a number', 'App.tsx:x:abc'],
    ['a very long file name', `${'a'.repeat(1100)}:1:abc`],
    ['a null character', 'App\0.tsx:1:abc'],
  ])('refuses %s', (_label, value) => {
    expect(parsePlace(value)).toBeNull();
  });

  it('tells versions of a file apart', () => {
    expect(sourceHash(SOURCE)).toBe(sourceHash(SOURCE));
    expect(sourceHash(SOURCE)).not.toBe(sourceHash(SOURCE.replace('Card', 'Cart')));
  });
});
