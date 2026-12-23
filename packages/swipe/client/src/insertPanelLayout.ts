import type { InsertPlacement } from '../../shared/insertProps';
import type { IconName } from './Icon';
import { insertDestination, isComponentName } from './insertClient';
import { DEFAULT_COMPONENT_NAME, PLACEMENT_CHOICES } from './openUiPanel';

export type InsertSource = 'openui' | 'reusables' | 'luce';

export type InsertSourceButton = { source: InsertSource; icon: IconName; label: string; testID: string };

export const INSERT_SOURCES: ReadonlyArray<InsertSourceButton> = [
  { source: 'openui', icon: 'openui', label: 'Open UI', testID: 'insert-openui-toggle' },
  { source: 'reusables', icon: 'reusables', label: 'Reusables', testID: 'insert-reusables-toggle' },
  { source: 'luce', icon: 'luce', label: 'Luce', testID: 'insert-luce-toggle' },
];

// One search open at a time: tapping the open source closes it, tapping another switches.
export function toggleSource(current: InsertSource | null, source: InsertSource): InsertSource | null {
  return current === source ? null : source;
}

export type PlacementIconChoice = { placement: InsertPlacement; icon: IconName; label: string; testID: string };

const PLACEMENT_ICONS: Record<InsertPlacement, { icon: IconName; label: string }> = {
  start: { icon: 'placement-start', label: 'Insert at start' },
  end: { icon: 'placement-end', label: 'Insert at end' },
};

export const PLACEMENT_ICON_CHOICES: ReadonlyArray<PlacementIconChoice> = PLACEMENT_CHOICES.map(({ placement }) => ({
  placement,
  ...PLACEMENT_ICONS[placement],
  testID: `insert-placement-${placement}`,
}));

export function optionsInitiallyOpen(propsText: string, fileOverride: string): boolean {
  return propsText.trim().length > 0 || fileOverride.trim().length > 0;
}

export function insertTitle(parentName: string): string {
  return `Add inside ${parentName}`;
}

export function filePlaceholder(componentName: string, parentFile: string): string {
  const name = componentName.trim();
  return insertDestination(isComponentName(name) ? name : DEFAULT_COMPONENT_NAME, parentFile);
}
