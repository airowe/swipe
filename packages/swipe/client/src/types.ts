export type SwipeImport = {
  source: string;
  module: Record<string, unknown>;
};

// A module the file gets with `require('...')`, loaded when a version asks for it.
export type SwipeRequire = {
  source: string;
  load: () => unknown;
};

export type SwipeMeta = {
  id: string;
  file: string;
  relativeFile: string;
  name: string;
  signature: string;
  imports: readonly SwipeImport[];
  requires?: readonly SwipeRequire[];
};

// React components accept arbitrary props; the host forwards them untouched.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SwipeImpl = (props: any) => unknown;
