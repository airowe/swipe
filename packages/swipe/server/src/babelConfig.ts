import { parse } from '@babel/parser';

export type BabelConfigInput = {
  root: string;
  file: string;
  source: string;
  isExpo: boolean;
};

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

function propertyKeyName(node: any): string | null {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return node.value;
  return null;
}

function isSwipeBabelSource(value: unknown): boolean {
  return typeof value === 'string' && value.replace(/\\/g, '/').includes('expo-swipe/babel');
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

function arrayUsesPlugin(
  array: any,
  source: string,
  pluginNames: Set<string>,
): boolean {
  for (const element of array.elements ?? []) {
    if (!element) continue;
    if (element.type === 'StringLiteral' && isSwipeBabelSource(element.value)) return true;
    if (element.type === 'ArrayExpression') {
      if (arrayUsesPlugin(element, source, pluginNames)) return true;
      continue;
    }
    if (element.type === 'Identifier' && pluginNames.has(element.name)) return true;
    if (element.start != null && element.end != null && isSwipeBabelSource(source.slice(element.start, element.end))) {
      return true;
    }
  }
  return false;
}

function collectPluginNames(program: any): Set<string> {
  const resolved = new Set<string>();
  const declarators: any[] = [];
  walkAst(program, (node) => {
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
    if (node.type === 'ImportDeclaration' && isSwipeBabelSource(node.source?.value)) {
      for (const specifier of node.specifiers ?? []) {
        if (specifier.local?.name) pluginNames.add(specifier.local.name);
      }
    }
    if (
      node.type === 'ObjectProperty' &&
      propertyKeyName(node.key) === 'plugins' &&
      node.value?.type === 'ArrayExpression'
    ) {
      if (arrayUsesPlugin(node.value, source, pluginNames)) found = true;
    }
  });
  return found ? { status: 'present', hasPlugin: true } : { status: 'missing', hasPlugin: false };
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

function lineIndentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  const line = source.slice(lineStart, offset);
  const match = /^[ \t]*/.exec(line);
  return match ? match[0] : '';
}

type TextEdit = { start: number; end: number; text: string };

function applyEdits(source: string, edits: TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = source;
  for (const edit of sorted) {
    out = `${out.slice(0, edit.start)}${edit.text}${out.slice(edit.end)}`;
  }
  return out;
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
      return { start: open, end: close, text: elementText };
    }
    return null;
  }
  const last = elements[elements.length - 1];
  if (!last || last.end == null) return null;
  const betweenLastAndClose = source.slice(last.end, close);
  const hasTrailingComma = betweenLastAndClose.includes(',');
  const multiline = source.slice(array.start, array.end).includes('\n');
  if (!multiline) {
    if (hasTrailingComma) {
      const space = betweenLastAndClose.endsWith(' ') ? ' ' : '';
      return { start: last.end, end: last.end, text: `, ${elementText}${space}` };
    }
    return { start: last.end, end: last.end, text: `, ${elementText}` };
  }
  const elementIndent = lineIndentAt(source, last.start);
  const closeLineStart = source.lastIndexOf('\n', close - 1) + 1;
  if (hasTrailingComma) {
    return {
      start: closeLineStart,
      end: closeLineStart,
      text: `${elementIndent}${elementText},\n`,
    };
  }
  const closeIndent = lineIndentAt(source, close);
  return {
    start: last.end,
    end: last.end,
    text: `,\n${elementIndent}${elementText},${closeIndent ? '' : ''}`,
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
      return [{ start: open, end: close, text: ` ${key}: ${valueText} ` }];
    }
    return null;
  }
  const last = props[props.length - 1];
  if (last.end == null) return null;
  const multiline = source.slice(object.start, object.end).includes('\n');
  if (!multiline) {
    return [{ start: last.end, end: last.end, text: `, ${key}: ${valueText}` }];
  }
  const between = source.slice(last.end, close);
  const hasTrailingComma = between.includes(',');
  const propIndent = lineIndentAt(source, last.start);
  const closeLineStart = source.lastIndexOf('\n', close - 1) + 1;
  if (hasTrailingComma) {
    return [
      {
        start: closeLineStart,
        end: closeLineStart,
        text: `${propIndent}${key}: ${valueText},\n`,
      },
    ];
  }
  const edits: TextEdit[] = [
    { start: last.end, end: last.end, text: ',' },
    {
      start: closeLineStart,
      end: closeLineStart,
      text: `${propIndent}${key}: ${valueText},\n`,
    },
  ];
  return edits;
}

export function planBabelConfigEdit(input: BabelConfigInput): BabelEditPlan {
  const analysis = analyzeBabelConfig(input.source, input.file);
  if (analysis.status === 'present') return { ok: true, content: input.source };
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
  let pluginsProperty: any = null;
  for (const prop of configObject.properties ?? []) {
    if (prop.type === 'ObjectProperty' && propertyKeyName(prop.key) === 'plugins') {
      pluginsProperty = prop;
    }
  }
  if (pluginsProperty && pluginsProperty.value?.type !== 'ArrayExpression') {
    return {
      ok: false,
      manual: `The plugins value in ${input.file} is not an array literal. Add [swipePlugin, { root: __dirname }] to it manually.`,
    };
  }
  const edits: TextEdit[] = [];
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
  const missingLines: string[] = [];
  if (!hasRequire && !hasPluginModule) missingLines.push(PLUGIN_LINES[0]);
  if (!hasPluginBinding) missingLines.push(PLUGIN_LINES[1]);
  if (missingLines.length > 0) {
    edits.push({ start: 0, end: 0, text: `${missingLines.join('\n')}\n` });
  }
  const content = applyEdits(input.source, edits);
  const check = analyzeBabelConfig(content, input.file);
  if (check.status !== 'present') {
    return {
      ok: false,
      manual: `Could not verify the edit to ${input.file}. Add the Swipe Babel plugin manually.`,
    };
  }
  return { ok: true, content };
}
