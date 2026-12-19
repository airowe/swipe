import { describe, expect, it } from 'bun:test';
import { childIndexAt, evenChildBands, insertionLineY, reorderTargetIndex } from './reorderDrag';

const FRAME = { top: 400, height: 150 };

describe('evenChildBands', () => {
  it('splits the frame evenly across the static children', () => {
    const bands = evenChildBands(FRAME.top, FRAME.height, 3);
    expect(bands).toEqual([
      { top: 400, bottom: 450 },
      { top: 450, bottom: 500 },
      { top: 500, bottom: 550 },
    ]);
  });
});

describe('childIndexAt', () => {
  const bands = evenChildBands(400, 150, 3);
  it('finds the child under a y position', () => {
    expect(childIndexAt(410, bands)).toBe(0);
    expect(childIndexAt(460, bands)).toBe(1);
    expect(childIndexAt(540, bands)).toBe(2);
    expect(childIndexAt(300, bands)).toBe(0);
    expect(childIndexAt(900, bands)).toBe(2);
  });
});

describe('reorderTargetIndex', () => {
  const bands = evenChildBands(400, 150, 3);
  it('moves the dragged child to the band under the pointer', () => {
    expect(reorderTargetIndex(2, 410, bands)).toBe(0);
    expect(reorderTargetIndex(0, 540, bands)).toBe(2);
    expect(reorderTargetIndex(1, 460, bands)).toBe(1);
    expect(reorderTargetIndex(0, 499, bands)).toBe(1);
  });
});

describe('insertionLineY', () => {
  const bands = evenChildBands(400, 150, 3);
  it('shows the line at the top edge when moving up and the bottom edge when moving down', () => {
    expect(insertionLineY(2, 0, bands)).toBe(400);
    expect(insertionLineY(0, 2, bands)).toBe(550);
    expect(insertionLineY(0, 1, bands)).toBe(500);
  });

  it('shows no line when the target is unchanged', () => {
    expect(insertionLineY(1, 1, bands)).toBeNull();
  });
});
