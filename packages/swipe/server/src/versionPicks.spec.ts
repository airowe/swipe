import { describe, expect, it } from 'bun:test';
import { pickedVersions } from './versionPicks';

const SHOWN = 4;

describe('pickedVersions', () => {
  it.each([
    ['2', [2]],
    [' 2. ', [2]],
    ['#2', [2]],
    ['version 2', [2]],
    ['Version two, but warmer', [2]],
    ['go back to v3', [3]],
    ['option #4 with a bigger photo', [4]],
    ['number 2 please', [2]],
    ['version 2 colors are nicer', [2]],
    ['use #2', [2]],
    ['use 2', [2]],
    ['2 but darker', [2]],
    ['like 2 but darker', [2]],
    ['I like 2 better', [2]],
    ['make 2 calmer', [2]],
    ['make 2 more playful', [2]],
    ['make 1 calmer and bolder', [1]],
    ['the second one', [2]],
    ['the second one, but make 3 columns', [2]],
    ['use the 3rd version', [3]],
    ['First one please', [1]],
    ['use 2 with 3 columns', [2]],
    ['version 2 and 3 columns', [2]],
  ] as Array<[string, number[]]>)('reads "%s" as a pick', (complaint, expected) => {
    expect(pickedVersions(complaint, SHOWN)).toEqual(expected);
  });

  it.each([
    ['mix 1 and 3', [1, 3]],
    ['mix 1 with 3', [1, 3]],
    ['versions 1, 2 and 4', [1, 2, 4]],
    ['the colors from 3 with the layout from version 1', [1, 3]],
    ['the first one with the photo of the fourth one', [1, 4]],
    ['version 2, then version 2 again', [2]],
  ] as Array<[string, number[]]>)('reads every version named in "%s"', (complaint, expected) => {
    expect(pickedVersions(complaint, SHOWN)).toEqual(expected);
  });

  it.each([
    'make 2 columns',
    'make 2 columns with 3 rows',
    'use 2 or 3 columns',
    'use 2, 3 columns',
    'make 2 taller rows',
    'make 2 more cards',
    'make 1 header',
    'use 2-column cards',
    'use 2px borders',
    'use a 2:1 photo',
    'show 3 items',
    '2 columns please',
    'add 2 buttons',
    'set the padding to 2',
    'change the columns from 1 to 2',
    'use a gap of 2',
    'limit the title to 1 line',
    'use a 1.5 line height',
    'fade it to 0.2',
    'blink every second',
    'hide the second button',
    'color it #222222',
    '',
  ])('reads no pick in "%s"', (complaint) => {
    expect(pickedVersions(complaint, SHOWN)).toEqual([]);
  });

  it('ignores a version that is not shown', () => {
    expect(pickedVersions('version 5', SHOWN)).toEqual([]);
    expect(pickedVersions('the third one', 2)).toEqual([]);
    expect(pickedVersions('version 0', SHOWN)).toEqual([]);
  });
});
