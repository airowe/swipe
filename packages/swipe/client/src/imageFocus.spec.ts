import { describe, expect, it } from 'bun:test';
import { IMAGE_FOCUS_OPTIONS, withImageFocus } from './imageFocus';

describe('IMAGE_FOCUS_OPTIONS', () => {
  it('offers the four choices in order', () => {
    expect(IMAGE_FOCUS_OPTIONS).toEqual(['Colors', 'Layout', 'Typography', 'Everything']);
  });
});

describe('withImageFocus', () => {
  it.each([
    ['Colors', 'Take the colors from the reference image. make it warmer'],
    ['Layout', 'Take the layout from the reference image. make it warmer'],
    ['Typography', 'Take the typography from the reference image. make it warmer'],
    ['Everything', 'Take everything from the reference image. make it warmer'],
  ] as const)('sends the %s choice with the request', (focus, expected) => {
    expect(withImageFocus('make it warmer', focus)).toBe(expected);
  });

  it('leaves the request alone when no choice is needed', () => {
    expect(withImageFocus('make it warmer', null)).toBe('make it warmer');
  });

  it('trims the request before combining', () => {
    expect(withImageFocus('  make it warmer  ', 'Colors')).toBe(
      'Take the colors from the reference image. make it warmer',
    );
  });
});
