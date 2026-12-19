export const APP_ACTIONS = ['Theme', 'Navigation'] as const;

export type AppAction = (typeof APP_ACTIONS)[number];

export const THEME_DIRECTIONS = [
  'Light and warm',
  'Dark and high-contrast',
  'Soft pastel',
  'Bold and vivid',
] as const;

export const NAVIGATION_DIRECTIONS = [
  'Bottom tabs',
  'Drawer menu',
  'Stack with header menu',
  'Tabs with header menu',
] as const;

export type AppFileInfo = {
  relativeFile: string;
};

export type LayoutFileInfo = AppFileInfo & {
  name: string;
};

export type AppFilesInspection = {
  theme: AppFileInfo | null;
  layout: LayoutFileInfo | null;
};

export type CandidateFile = {
  relativeFile: string;
  source: string;
};

export type CandidateFileBase = CandidateFile & {
  baseSource: string | null;
};
