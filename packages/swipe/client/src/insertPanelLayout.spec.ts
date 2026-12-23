import { describe, expect, it } from 'bun:test';
import { PLACEMENT_CHOICES } from './openUiPanel';
import {
  INSERT_SOURCES,
  PLACEMENT_ICON_CHOICES,
  filePlaceholder,
  insertTitle,
  optionsInitiallyOpen,
  toggleSource,
  type InsertSource,
} from './insertPanelLayout';

describe('INSERT_SOURCES', () => {
  it('lists Open UI, Reusables and Luce in order with their icons, labels and test IDs', () => {
    expect(INSERT_SOURCES).toEqual([
      { source: 'openui', icon: 'openui', label: 'Open UI', testID: 'insert-openui-toggle' },
      { source: 'reusables', icon: 'reusables', label: 'Reusables', testID: 'insert-reusables-toggle' },
      { source: 'luce', icon: 'luce', label: 'Luce', testID: 'insert-luce-toggle' },
    ]);
  });
});

describe('toggleSource', () => {
  it.each<[InsertSource | null, InsertSource, InsertSource | null]>([
    [null, 'openui', 'openui'],
    [null, 'luce', 'luce'],
    ['openui', 'openui', null],
    ['reusables', 'reusables', null],
    ['openui', 'reusables', 'reusables'],
    ['reusables', 'luce', 'luce'],
    ['luce', 'openui', 'openui'],
  ])('from %p tapping %p opens %p', (current, tapped, expected) => {
    expect(toggleSource(current, tapped)).toBe(expected);
  });
});

describe('PLACEMENT_ICON_CHOICES', () => {
  it('covers every placement choice, in the same order', () => {
    expect(PLACEMENT_ICON_CHOICES.map((choice) => choice.placement)).toEqual(
      PLACEMENT_CHOICES.map((choice) => choice.placement),
    );
  });

  it('gives each placement its icon, spoken label and test ID', () => {
    expect(PLACEMENT_ICON_CHOICES).toEqual([
      { placement: 'start', icon: 'placement-start', label: 'Insert at start', testID: 'insert-placement-start' },
      { placement: 'end', icon: 'placement-end', label: 'Insert at end', testID: 'insert-placement-end' },
    ]);
  });
});

describe('optionsInitiallyOpen', () => {
  it.each([
    ['', '', false],
    ['   ', '\n', false],
    ['label=Today', '', true],
    ['', 'src/ui/Banner.tsx', true],
    ['count=3', 'src/ui/Banner.tsx', true],
  ])('props %p and file %p open Options: %p', (propsText, fileOverride, expected) => {
    expect(optionsInitiallyOpen(propsText, fileOverride)).toBe(expected);
  });
});

describe('insertTitle', () => {
  it.each([
    ['HabitCard', 'Add inside HabitCard'],
    ['App', 'Add inside App'],
  ])('titles the panel for parent %p', (parentName, expected) => {
    expect(insertTitle(parentName)).toBe(expected);
  });
});

describe('filePlaceholder', () => {
  it.each([
    ['PromoBanner', 'src/screens/Home.tsx', 'src/components/PromoBanner.tsx'],
    ['PromoBanner', 'app/index.tsx', 'components/PromoBanner.tsx'],
    ['  PromoBanner  ', 'src/screens/Home.tsx', 'src/components/PromoBanner.tsx'],
    ['', 'src/screens/Home.tsx', 'src/components/NewComponent.tsx'],
    ['promoBanner', 'app/index.tsx', 'components/NewComponent.tsx'],
    ['Promo-Banner', 'src/screens/Home.tsx', 'src/components/NewComponent.tsx'],
  ])('name %p in %p suggests %p', (componentName, parentFile, expected) => {
    expect(filePlaceholder(componentName, parentFile)).toBe(expected);
  });
});
