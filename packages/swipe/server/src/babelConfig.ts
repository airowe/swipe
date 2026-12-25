import { isBuiltin } from 'node:module';
import { dirname, isAbsolute } from 'node:path';
import { parse } from '@babel/parser';
import { applyTextEdits, topLevelInsertion, type TextEdit } from './sourceText';

export type ModuleResolver = (name: string, fromDir: string) => string | null;

export type BabelConfigInput = {
  root: string;
  file: string;
  source: string;
  isExpo: boolean;
  resolveModule?: ModuleResolver;
};

export type BabelModuleCheck =
  | { status: 'resolved' }
  | { status: 'unresolved'; modules: string[] }
  | { status: 'unknown'; reason: string };

export type BabelAnalysis =
  | { status: 'present'; hasPlugin: true }
  | { status: 'missing'; hasPlugin: false }
  | { status: 'unknown'; hasPlugin: false; reason: string };

export type BabelEditPlan =
  | { ok: true; content: string }
  | { ok: false; manual: string };

const PLUGIN_LINES = [
  "const swipePluginModule = require('expo-swipe/babel');",
  'const swipePlugin = swipePluginModule.default ?? swipePluginModule;',
];

export function parseConfigSource(source: string, file: string): any | null {
  try {
    const ast = parse(source, {
      sourceType: 'unambiguous',
      sourceFilename: file,
      plugins: [
        'jsx',
        'typescript',
        'decorators-legacy',
        'classProperties',
        'classPrivateProperties',
        'classPrivateMethods',
        'importAttributes',
      ],
      errorRecovery: false,
    });
    return ast.program;
  } catch {
    return null;
  }
}

export function walkAst(node: any, visit: (node: any) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walkAst(child, visit);
    return;
  }
  if (typeof node.type === 'string') visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
    const value = node[key];
    if (value && typeof value === 'object') walkAst(value, visit);
  }
}

export function propertyKeyName(node: any): string | null {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return node.value;
  return null;
}

function isSwipeBabelSource(value: unknown): boolean {
  return typeof value === 'string' && value.replace(/\\/g, '/') === 'expo-swipe/babel';
}

function isSwipeRequire(node: any): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === 'require' &&
    node.arguments?.length === 1 &&
    isSwipeBabelSource(node.arguments[0]?.value)
  );
}

function containsSwipeRequire(node: any): boolean {
  let found = false;
  walkAst(node, (child) => {
    if (isSwipeRequire(child)) found = true;
  });
  return found;
}

function usesPlugin(node: any, pluginNames: Set<string>): boolean {
  const uses = (child: any): boolean => usesPlugin(child, pluginNames);
  switch (node?.type) {
    case undefined:
      return false;
    case 'StringLiteral':
      return isSwipeBabelSource(node.value);
    case 'Identifier':
      return pluginNames.has(node.name);
    case 'ArrayExpression':
      return node.elements.some(uses);
    case 'SpreadElement':
      return uses(node.argument);
    case 'LogicalExpression':
      return uses(node.left) || uses(node.right);
    case 'ConditionalExpression':
      return uses(node.consequent) || uses(node.alternate);
    case 'CallExpression':
      if (node.callee.type === 'MemberExpression') return uses(node.callee.object) || node.arguments.some(uses);
      return containsSwipeRequire(node);
    default:
      return containsSwipeRequire(node);
  }
}

function collectPluginNames(program: any): Set<string> {
  const resolved = new Set<string>();
  const declarators: any[] = [];
  walkAst(program, (node) => {
    if (node.type === 'ImportDeclaration' && isSwipeBabelSource(node.source?.value)) {
      for (const specifier of node.specifiers) resolved.add(specifier.local.name);
    }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      declarators.push(node);
    }
  });
  let changed = true;
  while (changed) {
    changed = false;
    for (const declarator of declarators) {
      const name = declarator.id.name;
      if (resolved.has(name)) continue;
      const init = declarator.init;
      if (isSwipeRequire(init)) {
        resolved.add(name);
        changed = true;
        continue;
      }
      let touches = false;
      walkAst(init, (node) => {
        if (node.type === 'CallExpression' && isSwipeRequire(node)) touches = true;
        if (node.type === 'Identifier' && resolved.has(node.name)) touches = true;
      });
      if (touches) {
        resolved.add(name);
        changed = true;
      }
    }
  }
  // Names bound to the module itself are not the plugin function; names derived
  // from them (for example `.default ?? module`) are. Keep both, matching is by
  // reference inside the plugins array.
  return resolved;
}

function parseJsonConfig(source: string): any | null {
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
}

export function analyzeBabelConfig(source: string, file: string): BabelAnalysis {
  const lower = file.toLowerCase();
  if (lower.endsWith('.json') || lower === '.babelrc' || lower.endsWith('.babelrc')) {
    const parsed = parseJsonConfig(source);
    if (!parsed || typeof parsed !== 'object') {
      return { status: 'unknown', hasPlugin: false, reason: `${file} is not valid JSON` };
    }
    const plugins = Array.isArray(parsed.plugins) ? parsed.plugins : [];
    const found = plugins.some((entry: unknown) => {
      if (typeof entry === 'string') return isSwipeBabelSource(entry);
      if (Array.isArray(entry)) return isSwipeBabelSource(entry[0]);
      return false;
    });
    return found ? { status: 'present', hasPlugin: true } : { status: 'missing', hasPlugin: false };
  }
  const program = parseConfigSource(source, file);
  if (!program) {
    return { status: 'unknown', hasPlugin: false, reason: `could not parse ${file}` };
  }
  const pluginNames = collectPluginNames(program);
  let found = false;
  walkAst(program, (node) => {
    if (found) return;
    if (node.type === 'ObjectProperty' && propertyKeyName(node.key) === 'plugins') {
      if (usesPlugin(node.value, pluginNames)) found = true;
    }
  });
  return found ? { status: 'present', hasPlugin: true } : { status: 'missing', hasPlugin: false };
}

const BABEL_PLUGIN_PREFIX_RE = /^(?!@|module:|[^/]+\/|babel-plugin-)/;
const BABEL_PRESET_PREFIX_RE = /^(?!@|module:|[^/]+\/|babel-preset-)/;
const BABEL_PLUGIN_ORG_RE = /^(@babel\/)(?!plugin-|[^/]+\/)/;
const BABEL_PRESET_ORG_RE = /^(@babel\/)(?!preset-|[^/]+\/)/;
const OTHER_PLUGIN_ORG_RE = /^(@(?!babel\/)[^/]+\/)(?![^/]*babel-plugin(?:-|\/|$)|[^/]+\/)/;
const OTHER_PRESET_ORG_RE = /^(@(?!babel\/)[^/]+\/)(?![^/]*babel-preset(?:-|\/|$)|[^/]+\/)/;
const OTHER_ORG_DEFAULT_RE = /^(@(?!babel$)[^/]+)$/;
const EXACT_RE = /^module:/;

export function standardizeBabelName(kind: 'preset' | 'plugin', name: string): string {
  if (isAbsolute(name)) return name;
  const isPreset = kind === 'preset';
  return name
    .replace(isPreset ? BABEL_PRESET_PREFIX_RE : BABEL_PLUGIN_PREFIX_RE, `babel-${kind}-`)
    .replace(isPreset ? BABEL_PRESET_ORG_RE : BABEL_PLUGIN_ORG_RE, `$1${kind}-`)
    .replace(isPreset ? OTHER_PRESET_ORG_RE : OTHER_PLUGIN_ORG_RE, `$1babel-${kind}-`)
    .replace(OTHER_ORG_DEFAULT_RE, `$1/babel-${kind}`)
    .replace(EXACT_RE, '');
}

function isRequireResolveCall(node: any): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee?.type === 'MemberExpression' &&
    node.callee.object?.type === 'Identifier' &&
    node.callee.object.name === 'require' &&
    propertyKeyName(node.callee.property) === 'resolve'
  );
}

function evalStaticPath(
  node: any,
  root: string,
  resolveModule: ModuleResolver,
): string | null {
  if (!node) return null;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'Identifier' && node.name === '__dirname') return root;
  if (
    node.type === 'CallExpression' &&
    node.callee?.type === 'MemberExpression' &&
    propertyKeyName(node.callee.property) === 'dirname' &&
    node.arguments?.length === 1
  ) {
    const object = node.callee.object;
    const isPathObject =
      (object?.type === 'Identifier' && object.name === 'path') ||
      (object?.type === 'CallExpression' &&
        object.callee?.type === 'Identifier' &&
        object.callee.name === 'require' &&
        object.arguments?.length === 1 &&
        object.arguments[0]?.value === 'path');
    if (!isPathObject) return null;
    const inner = evalStaticPath(node.arguments[0], root, resolveModule);
    return inner ? dirname(inner) : null;
  }
  if (
    isRequireResolveCall(node) &&
    node.arguments?.length === 1 &&
    node.arguments[0]?.type === 'StringLiteral'
  ) {
    return resolveModule(node.arguments[0].value, root);
  }
  return null;
}

function stringValueOf(node: any): string | null {
  if (!node) return null;
  if (node.type === 'StringLiteral') return node.value;
  if (
    node.type === 'TemplateLiteral' &&
    (node.expressions?.length ?? 0) === 0 &&
    (node.quasis?.length ?? 0) === 1
  ) {
    return node.quasis[0].value?.cooked ?? null;
  }
  return null;
}

function collectModuleSpecifiers(
  program: any,
  root: string,
  resolveModule: ModuleResolver,
  unresolved: string[],
): void {
  const addUnresolved = (name: string) => {
    if (!unresolved.includes(name)) unresolved.push(name);
  };
  const check = (name: string) => {
    if (!name || isBuiltin(name)) return;
    if (resolveModule(name, root) === null) addUnresolved(name);
  };
  const checkEntry = (element: any, kind: 'preset' | 'plugin') => {
    if (!element) return;
    if (element.type === 'ArrayExpression') {
      checkEntry(element.elements?.[0], kind);
      return;
    }
    const literal = stringValueOf(element);
    if (literal !== null) {
      check(standardizeBabelName(kind, literal));
    }
  };
  walkAst(program, (node) => {
    if (
      node.type === 'ImportDeclaration' ||
      ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source)
    ) {
      if (node.source?.type === 'StringLiteral') check(node.source.value);
    }
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'Identifier' &&
      node.callee.name === 'require' &&
      node.arguments?.length === 1 &&
      node.arguments[0]?.type === 'StringLiteral'
    ) {
      check(node.arguments[0].value);
    }
    if (isRequireResolveCall(node)) {
      const specifier = node.arguments?.[0]?.type === 'StringLiteral' ? node.arguments[0].value : null;
      if (!specifier || isBuiltin(specifier)) return;
      if (node.arguments?.length === 1) {
        check(specifier);
        return;
      }
      const options = node.arguments?.[1];
      const pathsProperty =
        options?.type === 'ObjectExpression'
          ? options.properties?.find(
              (prop: any) => prop.type === 'ObjectProperty' && propertyKeyName(prop.key) === 'paths',
            )
          : null;
      const paths = pathsProperty?.value;
      if (paths?.type === 'ArrayExpression') {
        const dirs: string[] = (paths.elements ?? [])
          .map((element: any) => evalStaticPath(element, root, resolveModule))
          .filter((dir: unknown): dir is string => typeof dir === 'string');
        if (dirs.length > 0 && !dirs.some((dir) => resolveModule(specifier, dir) !== null)) {
          addUnresolved(specifier);
        }
      }
    }
    if (
      node.type === 'ObjectProperty' &&
      (propertyKeyName(node.key) === 'presets' || propertyKeyName(node.key) === 'plugins') &&
      node.value?.type === 'ArrayExpression'
    ) {
      const kind = propertyKeyName(node.key) === 'presets' ? 'preset' : 'plugin';
      for (const element of node.value.elements ?? []) checkEntry(element, kind);
    }
  });
}

export function checkBabelModules(
  source: string,
  file: string,
  resolveModule: ModuleResolver,
  root = process.cwd(),
): BabelModuleCheck {
  const lower = file.toLowerCase();
  if (lower.endsWith('.json') || lower === '.babelrc' || lower.endsWith('.babelrc')) {
    const parsed = parseJsonConfig(source);
    if (!parsed || typeof parsed !== 'object') {
      return { status: 'unknown', reason: `${file} is not valid JSON` };
    }
    const unresolved: string[] = [];
    const check = (name: string) => {
      if (!name || isBuiltin(name)) return;
      if (resolveModule(name, root) === null && !unresolved.includes(name)) unresolved.push(name);
    };
    for (const [key, kind] of [
      ['presets', 'preset'],
      ['plugins', 'plugin'],
    ] as const) {
      const entries = Array.isArray(parsed[key]) ? parsed[key] : [];
      for (const entry of entries) {
        const literal =
          typeof entry === 'string' ? entry : Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : null;
        if (literal !== null) check(standardizeBabelName(kind, literal));
      }
    }
    return unresolved.length === 0 ? { status: 'resolved' } : { status: 'unresolved', modules: unresolved };
  }
  const program = parseConfigSource(source, file);
  if (!program) {
    return { status: 'unknown', reason: `could not parse ${file}` };
  }
  const unresolved: string[] = [];
  collectModuleSpecifiers(program, root, resolveModule, unresolved);
  return unresolved.length === 0 ? { status: 'resolved' } : { status: 'unresolved', modules: unresolved };
}

export function createBabelConfig(isExpo: boolean): string {
  if (isExpo) {
    return `const path = require('path');
const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;
const expoPreset = require.resolve('babel-preset-expo', {
  paths: [path.dirname(require.resolve('expo/package.json'))],
});

module.exports = function (api) {
  api.cache(true);
  return {
    presets: [expoPreset],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
`;
  }
  return `const swipePluginModule = require('expo-swipe/babel');
const swipePlugin = swipePluginModule.default ?? swipePluginModule;

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['module:@react-native/babel-preset'],
    plugins: [[swipePlugin, { root: __dirname }]],
  };
};
`;
}

function findConfigObject(program: any): any | null {
  let result: any = null;
  walkAst(program, (node) => {
    if (result) return;
    if (node.type === 'AssignmentExpression' && node.operator === '=') {
      const left = node.left;
      const isModuleExports =
        left?.type === 'MemberExpression' &&
        left.object?.type === 'Identifier' &&
        left.object.name === 'module' &&
        propertyKeyName(left.property) === 'exports';
      if (!isModuleExports) return;
      const right = node.right;
      if (right?.type === 'ObjectExpression') {
        result = right;
        return;
      }
      if (
        right?.type === 'FunctionExpression' ||
        right?.type === 'ArrowFunctionExpression'
      ) {
        if (right.body?.type === 'ObjectExpression') {
          result = right.body;
          return;
        }
        if (right.body?.type === 'BlockStatement') {
          const returns = (right.body.body ?? []).filter(
            (statement: any) => statement.type === 'ReturnStatement',
          );
          if (returns.length === 1 && returns[0].argument?.type === 'ObjectExpression') {
            result = returns[0].argument;
          }
        }
      }
    }
  });
  return result;
}

// Whether the object spreads anything after the property, or at all without one.
function spreadsAfter(object: any, property: any | null): boolean {
  const from = property ? object.properties.indexOf(property) : 0;
  return object.properties.slice(from).some((entry: any) => entry.type === 'SpreadElement');
}

function lineIndentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  const line = source.slice(lineStart, offset);
  const match = /^[ \t]*/.exec(line);
  return match ? match[0] : '';
}

// Reanimated and Worklets document that their plugin has to be listed last.
const LAST_PLUGINS = ['react-native-reanimated/plugin', 'react-native-worklets/plugin'];

function hasToBeLast(element: any): boolean {
  const name = element.type === 'ArrayExpression' ? element.elements?.[0] : element;
  return LAST_PLUGINS.includes(name?.value);
}

function appendArrayElement(
  source: string,
  array: any,
  elementText: string,
): TextEdit | null {
  const elements = array.elements ?? [];
  const open = array.start + 1;
  const close = array.end - 1;
  if (elements.length === 0) {
    const between = source.slice(open, close);
    if (between.trim() === '') {
      return { at: open, end: close, text: elementText };
    }
    return null;
  }
  const last = elements[elements.length - 1];
  if (!last || last.end == null) return null;
  if (hasToBeLast(last)) {
    const anchor = Math.min(last.start, ...(last.leadingComments ?? []).map((comment: any) => comment.start));
    const indent = source.slice(source.lastIndexOf('\n', anchor - 1) + 1, anchor);
    return { at: anchor, end: anchor, text: `${elementText},${indent.trim() === '' ? `\n${indent}` : ' '}` };
  }
  const betweenLastAndClose = source.slice(last.end, close);
  const hasTrailingComma = betweenLastAndClose.includes(',');
  const multiline = source.slice(array.start, array.end).includes('\n');
  if (!multiline) {
    if (hasTrailingComma) {
      const space = betweenLastAndClose.endsWith(' ') ? ' ' : '';
      return { at: last.end, end: last.end, text: `, ${elementText}${space}` };
    }
    return { at: last.end, end: last.end, text: `, ${elementText}` };
  }
  const elementIndent = lineIndentAt(source, last.start);
  const closeLineStart = source.lastIndexOf('\n', close - 1) + 1;
  if (hasTrailingComma) {
    return {
      at: closeLineStart,
      end: closeLineStart,
      text: `${elementIndent}${elementText},\n`,
    };
  }
  return {
    at: last.end,
    end: last.end,
    text: `,\n${elementIndent}${elementText},`,
  };
}

function insertObjectProperty(
  source: string,
  object: any,
  key: string,
  valueText: string,
): TextEdit[] | null {
  const props = object.properties ?? [];
  const open = object.start + 1;
  const close = object.end - 1;
  if (props.length === 0) {
    if (source.slice(open, close).trim() === '') {
      return [{ at: open, end: close, text: ` ${key}: ${valueText} ` }];
    }
    return null;
  }
  const last = props[props.length - 1];
  if (last.end == null) return null;
  const multiline = source.slice(object.start, object.end).includes('\n');
  if (!multiline) {
    return [{ at: last.end, end: last.end, text: `, ${key}: ${valueText}` }];
  }
  const between = source.slice(last.end, close);
  const hasTrailingComma = between.includes(',');
  const propIndent = lineIndentAt(source, last.start);
  const closeLineStart = source.lastIndexOf('\n', close - 1) + 1;
  if (hasTrailingComma) {
    return [
      {
        at: closeLineStart,
        end: closeLineStart,
        text: `${propIndent}${key}: ${valueText},\n`,
      },
    ];
  }
  const edits: TextEdit[] = [
    { at: last.end, end: last.end, text: ',' },
    {
      at: closeLineStart,
      end: closeLineStart,
      text: `${propIndent}${key}: ${valueText},\n`,
    },
  ];
  return edits;
}

function findPresetElements(program: any): any[] {
  const elements: any[] = [];
  walkAst(program, (node) => {
    if (
      node.type === 'ObjectProperty' &&
      propertyKeyName(node.key) === 'presets' &&
      node.value?.type === 'ArrayExpression'
    ) {
      for (const element of node.value.elements ?? []) {
        if (!element) continue;
        if (element.type === 'ArrayExpression') {
          if (element.elements?.[0]) elements.push(element.elements[0]);
        } else {
          elements.push(element);
        }
      }
    }
  });
  return elements;
}

export function planBabelConfigEdit(input: BabelConfigInput): BabelEditPlan {
  const analysis = analyzeBabelConfig(input.source, input.file);
  const moduleCheck = input.resolveModule
    ? checkBabelModules(input.source, input.file, input.resolveModule, input.root)
    : { status: 'resolved' as const };
  if (analysis.status === 'present' && moduleCheck.status !== 'unresolved') {
    return { ok: true, content: input.source };
  }
  const lower = input.file.toLowerCase();
  if (
    !lower.endsWith('.js') &&
    !lower.endsWith('.cjs')
  ) {
    return {
      ok: false,
      manual: `Add the Swipe Babel plugin to ${input.file} manually (or use a babel.config.js as shown in docs/USING-IN-YOUR-APP.md step 2): load require('expo-swipe/babel') and add [swipePlugin, { root: __dirname }] to plugins.`,
    };
  }
  if (analysis.status === 'unknown') {
    return {
      ok: false,
      manual: `Could not parse ${input.file} (${analysis.reason}). Add require('expo-swipe/babel') and [swipePlugin, { root: __dirname }] to its plugins manually.`,
    };
  }
  const program = parseConfigSource(input.source, input.file);
  if (!program) {
    return {
      ok: false,
      manual: `Could not parse ${input.file}. Add the Swipe Babel plugin manually.`,
    };
  }
  const configObject = findConfigObject(program);
  if (!configObject) {
    return {
      ok: false,
      manual: `Add the Swipe Babel plugin to ${input.file} manually: require('expo-swipe/babel') and add [swipePlugin, { root: __dirname }] to the returned plugins array. See docs/USING-IN-YOUR-APP.md step 2.`,
    };
  }
  const edits: TextEdit[] = [];
  const prefixLines: string[] = [];
  const needsPlugin = analysis.status !== 'present';
  if (needsPlugin) {
    let pluginsProperty: any = null;
    for (const prop of configObject.properties ?? []) {
      if (prop.type === 'ObjectProperty' && propertyKeyName(prop.key) === 'plugins') {
        pluginsProperty = prop;
      }
    }
    if (spreadsAfter(configObject, pluginsProperty)) {
      return {
        ok: false,
        manual: `${input.file} spreads another config, whose plugins could replace the edit or be replaced by it. Load require('expo-swipe/babel') and add [swipePlugin, { root: __dirname }] to the final plugins array manually. See docs/USING-IN-YOUR-APP.md step 2.`,
      };
    }
    if (pluginsProperty && pluginsProperty.value?.type !== 'ArrayExpression') {
      return {
        ok: false,
        manual: `The plugins value in ${input.file} is not an array literal. Add [swipePlugin, { root: __dirname }] to it manually.`,
      };
    }
    const pluginEntry = '[swipePlugin, { root: __dirname }]';
    if (pluginsProperty) {
      const edit = appendArrayElement(input.source, pluginsProperty.value, pluginEntry);
      if (!edit) {
        return {
          ok: false,
          manual: `Could not safely edit the plugins array in ${input.file}. Add [swipePlugin, { root: __dirname }] manually.`,
        };
      }
      edits.push(edit);
    } else {
      const propEdits = insertObjectProperty(input.source, configObject, 'plugins', `[${pluginEntry}]`);
      if (!propEdits) {
        return {
          ok: false,
          manual: `Could not safely edit ${input.file}. Add plugins: [[swipePlugin, { root: __dirname }]] manually.`,
        };
      }
      edits.push(...propEdits);
    }
    const hasRequire = /require\(\s*['"]expo-swipe\/babel['"]\s*\)/.test(input.source);
    const hasPluginModule = /\bswipePluginModule\b/.test(input.source);
    const hasPluginBinding = /\bswipePlugin\b/.test(input.source);
    if (!hasRequire && !hasPluginModule) prefixLines.push(PLUGIN_LINES[0]);
    if (!hasPluginBinding) prefixLines.push(PLUGIN_LINES[1]);
  }

  let rewritesPreset = false;
  if (input.resolveModule && moduleCheck.status === 'unresolved') {
    const expoPackage = input.isExpo ? input.resolveModule('expo/package.json', input.root) : null;
    const expoDir = expoPackage ? dirname(expoPackage) : null;
    for (const node of findPresetElements(program)) {
      const literal = stringValueOf(node);
      if (literal === null) continue;
      const standardized = standardizeBabelName('preset', literal);
      if (input.resolveModule(standardized, input.root) !== null) continue;
      if (
        standardized === 'babel-preset-expo' &&
        expoDir !== null &&
        input.resolveModule('babel-preset-expo', expoDir) !== null &&
        node.start != null &&
        node.end != null
      ) {
        edits.push({ at: node.start, end: node.end, text: 'expoPreset' });
        rewritesPreset = true;
      }
    }
    if (rewritesPreset) {
      const expoPresetLines: string[] = [];
      if (!/\bconst\s+path\s*=\s*require\(\s*['"]path['"]\s*\)/.test(input.source)) {
        expoPresetLines.push("const path = require('path');");
      }
      if (!/\bexpoPreset\b/.test(input.source)) {
        expoPresetLines.push(
          "const expoPreset = require.resolve('babel-preset-expo', { paths: [path.dirname(require.resolve('expo/package.json'))] });",
        );
      }
      prefixLines.unshift(...expoPresetLines);
    }
  }
  if (prefixLines.length > 0) {
    edits.push(topLevelInsertion(program, input.source, prefixLines.join('\n')));
  }
  const content = applyTextEdits(input.source, edits);
  const check = analyzeBabelConfig(content, input.file);
  if (check.status !== 'present') {
    return {
      ok: false,
      manual: `Could not verify the edit to ${input.file}. Add the Swipe Babel plugin manually.`,
    };
  }
  if (input.resolveModule) {
    const verified = checkBabelModules(content, input.file, input.resolveModule, input.root);
    if (verified.status === 'unresolved') {
      return {
        ok: false,
        manual: `Cannot resolve ${verified.modules.join(', ')} from ${input.root}. Install the missing package or resolve it through expo as shown in docs/USING-IN-YOUR-APP.md step 2, then add [swipePlugin, { root: __dirname }] to ${input.file}.`,
      };
    }
    if (verified.status === 'unknown') {
      return {
        ok: false,
        manual: `Could not verify the modules loaded by ${input.file} (${verified.reason}). Add the Swipe Babel plugin manually.`,
      };
    }
  }
  return { ok: true, content };
}
