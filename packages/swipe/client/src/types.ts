export type SwipeImport = {
  source: string;
  module: Record<string, unknown>;
};

export type SwipeMeta = {
  id: string;
  file: string;
  relativeFile: string;
  name: string;
  signature: string;
  imports: readonly SwipeImport[];
};

// React components accept arbitrary props; the host forwards them untouched.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SwipeImpl = (props: any) => unknown;
