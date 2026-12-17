import type { ModuleMap } from './evaluate';

type ModuleExports = Record<string, unknown>;

export function baseModules(): ModuleMap {
  // Use the CommonJS module objects directly; namespace imports of
  // react-native are wrapped by Babel in a way that hides lazy exports.
  const React = require('react') as ModuleExports;
  const JsxRuntime = require('react/jsx-runtime') as ModuleExports;
  const ReactNative = require('react-native') as ModuleExports;
  return {
    react: React,
    'react/jsx-runtime': JsxRuntime,
    'react-native': ReactNative,
  };
}
