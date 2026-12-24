import { describe, expect, it } from 'bun:test';
import { RESIZE_DIRS, resizeFromDrag, resizeHandlePoint } from './resizeHandles';

const FRAME = { left: 16, top: 333, width: 370, height: 147 };

describe('resizeHandlePoint', () => {
  it('places handles on the four corners and four edges', () => {
    expect(RESIZE_DIRS).toEqual(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
    expect(resizeHandlePoint('nw', FRAME)).toEqual({ x: 16, y: 333 });
    expect(resizeHandlePoint('n', FRAME)).toEqual({ x: 201, y: 333 });
    expect(resizeHandlePoint('ne', FRAME)).toEqual({ x: 386, y: 333 });
    expect(resizeHandlePoint('e', FRAME)).toEqual({ x: 386, y: 406.5 });
    expect(resizeHandlePoint('se', FRAME)).toEqual({ x: 386, y: 480 });
    expect(resizeHandlePoint('s', FRAME)).toEqual({ x: 201, y: 480 });
    expect(resizeHandlePoint('sw', FRAME)).toEqual({ x: 16, y: 480 });
    expect(resizeHandlePoint('w', FRAME)).toEqual({ x: 16, y: 406.5 });
  });
});

describe('resizeFromDrag', () => {
  const base = { startWidth: 370, startHeight: 147, minWidth: 40, minHeight: 24, dx: 0, dy: 0 };

  it('changes width from the east and west edges', () => {
    expect(resizeFromDrag({ ...base, dir: 'e', dx: 30 }).width).toBe(400);
    expect(resizeFromDrag({ ...base, dir: 'w', dx: 30 }).width).toBe(340);
    expect(resizeFromDrag({ ...base, dir: 'w', dx: -30 }).width).toBe(400);
    expect(resizeFromDrag({ ...base, dir: 'w', dx: 30 }).height).toBe(147);
  });

  it('changes height from the north and south edges', () => {
    expect(resizeFromDrag({ ...base, dir: 's', dy: 20 }).height).toBe(167);
    expect(resizeFromDrag({ ...base, dir: 'n', dy: 20 }).height).toBe(127);
    expect(resizeFromDrag({ ...base, dir: 'n', dy: 20 }).width).toBe(370);
  });

  it('changes both from corners', () => {
    expect(resizeFromDrag({ ...base, dir: 'se', dx: 10, dy: 5 })).toEqual({ width: 380, height: 152 });
    expect(resizeFromDrag({ ...base, dir: 'nw', dx: -10, dy: -5 })).toEqual({ width: 380, height: 152 });
  });

  it('clamps to the minimum size', () => {
    expect(resizeFromDrag({ ...base, dir: 'w', dx: 500 })).toEqual({ width: 40, height: 147 });
    expect(resizeFromDrag({ ...base, dir: 'n', dy: 500 })).toEqual({ width: 370, height: 24 });
  });

  it.each([
    { dir: 'e' as const, dx: 30, dy: 0, expected: { width: 130, height: 18.5 } },
    { dir: 's' as const, dx: 0, dy: 30, expected: { width: 100, height: 49 } },
  ])('leaves the other side of a small component alone when dragging $dir', ({ dir, dx, dy, expected }) => {
    expect(resizeFromDrag({ ...base, startWidth: 100, startHeight: 18.5, dir, dx, dy })).toEqual(expected);
  });

  it('leaves a width under the minimum alone when only the height changes', () => {
    expect(resizeFromDrag({ ...base, startWidth: 24, startHeight: 24, dir: 's', dy: 10 })).toEqual({
      width: 24,
      height: 34,
    });
  });
});
