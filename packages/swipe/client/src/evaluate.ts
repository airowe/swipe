import type { SwipeImpl, SwipeImport, SwipeRequire } from './types';

export type ModuleMap = Record<string, Record<string, unknown>>;
export type RequireFn = (source: string) => Record<string, unknown>;

function wrapModule(module: Record<string, unknown>): Record<string, unknown> {
  // Inherit from the namespace object instead of copying it so lazy native
  // module getters only fire for the exports a version actually reads.
  return Object.create(module, {
    __esModule: { value: true, enumerable: false },
    default: { value: module.default ?? module, enumerable: false },
  }) as Record<string, unknown>;
}

export function buildRequireMap(
  imports: readonly SwipeImport[],
  base: ModuleMap,
  requires: readonly SwipeRequire[] = [],
): RequireFn {
  const loaders = new Map(requires.map(({ source, load }) => [source, load]));
  const modules = new Map<string, Record<string, unknown>>();
  for (const [source, module] of Object.entries(base)) {
    if (module) modules.set(source, module);
  }
  for (const entry of imports) {
    if (entry.module) modules.set(entry.source, entry.module);
  }
  return (source: string) => {
    const load = loaders.get(source);
    // As the file gets it: an image is a number, not a module.
    if (load) return load() as Record<string, unknown>;
    const found = modules.get(source);
    if (!found) throw new Error(`Swipe: version imported unavailable module ${source}`);
    return wrapModule(found);
  };
}

export function evaluateModule(
  compiledCode: string,
  requireFn: RequireFn,
): Record<string, unknown> {
  const module = { exports: {} as Record<string, unknown> };
  const factory = new Function('require', 'module', 'exports', compiledCode);
  factory(requireFn, module, module.exports);
  return module.exports;
}

export function evaluateComponent(
  compiledCode: string,
  name: string,
  requireFn: RequireFn,
): SwipeImpl {
  const exports = evaluateModule(compiledCode, requireFn);
  const candidate = exports[name] ?? exports.default ?? exports;
  if (typeof candidate !== 'function') {
    throw new Error(`Swipe: version does not export a component named ${name}`);
  }
  return candidate as SwipeImpl;
}
