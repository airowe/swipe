import { join } from 'node:path';
import { parseConfigSource, walkAst } from './babelConfig';
import { applyTextEdits, topLevelInsertion, type TextEdit } from './sourceText';

export type RootAnalysis =
  | { status: 'present'; guarded: true; entry: string; file: string }
  | { status: 'unguarded'; guarded: false; entry: string; file: string }
  | { status: 'wrong-entry'; guarded: boolean; entry: string; expected: string; file: string }
  | { status: 'missing'; file: string }
  | { status: 'unknown'; reason: string; file: string };

export type RootEditPlan =
  | { ok: true; content: string }
  | { ok: false; manual: string };

const ROUTER_CANDIDATES = [
  'src/app/_layout.tsx',
  'src/app/_layout.jsx',
  'src/app/_layout.js',
  'src/app/_layout.ts',
  'app/_layout.tsx',
  'app/_layout.jsx',
  'app/_layout.js',
  'app/_layout.ts',
];

const APP_CANDIDATES = [
  'App.tsx',
  'App.jsx',
  'App.js',
  'App.ts',
  'src/App.tsx',
  'src/App.jsx',
  'src/App.js',
  'src/App.ts',
];

export function findRootComponent(
  root: string,
  exists: (path: string) => boolean,
  hasRouter: boolean,
): string | null {
  const candidates = [...(hasRouter ? ROUTER_CANDIDATES : []), ...APP_CANDIDATES];
  for (const candidate of candidates) {
    if (exists(join(root, candidate))) return candidate;
  }
  return null;
}

type Ancestor = any;

const SWIPE_ENTRIES: ReadonlySet<string> = new Set(['expo-swipe', 'expo-swipe/expo']);

function runtimeSpecifiers(statement: any): any[] {
  if (statement.importKind === 'type') return [];
  return (statement.specifiers ?? []).filter((specifier: any) => specifier.importKind !== 'type');
}

function referencesDev(node: any): boolean {
  let found = false;
  walkAst(node, (child) => {
    if (child.type === 'Identifier' && child.name === '__DEV__') found = true;
  });
  return found;
}

function isProviderImport(node: any, localNames: Set<string>, entries: Set<string>): string | null {
  if (node.type !== 'ImportDeclaration') return null;
  const source = node.source?.value;
  if (!SWIPE_ENTRIES.has(source)) return null;
  let found = false;
  for (const specifier of runtimeSpecifiers(node)) {
    if (specifier.type === 'ImportSpecifier') {
      const imported = specifier.imported?.name ?? specifier.imported?.value;
      if (imported === 'SwipeProvider') {
        localNames.add(specifier.local?.name ?? 'SwipeProvider');
        found = true;
      }
    }
  }
  if (found) {
    entries.add(source);
    return source;
  }
  return null;
}

function withoutTypes(node: any): any {
  return node?.type === 'TSAsExpression' || node?.type === 'ParenthesizedExpression' ? withoutTypes(node.expression) : node;
}

// The Swipe entry in `require('expo-swipe')`, or null for anything else.
function requiredEntry(node: any): string | null {
  const call = withoutTypes(node);
  if (call?.type !== 'CallExpression' || call.callee?.type !== 'Identifier' || call.callee.name !== 'require') return null;
  const source = call.arguments[0]?.value;
  return SWIPE_ENTRIES.has(source) ? source : null;
}

// The Swipe entry in `require('expo-swipe').SwipeProvider`, or null for anything else.
function requiredProviderEntry(node: any): string | null {
  const member = withoutTypes(node);
  if (member?.type !== 'MemberExpression' || member.computed || member.property?.name !== 'SwipeProvider') return null;
  return requiredEntry(member.object);
}

function collectRequiredProvider(node: any, localNames: Set<string>, entries: Set<string>): void {
  if (node.type !== 'VariableDeclarator') return;
  const memberEntry = requiredProviderEntry(node.init);
  if (memberEntry && node.id.type === 'Identifier') {
    localNames.add(node.id.name);
    entries.add(memberEntry);
  }
  const moduleEntry = requiredEntry(node.init);
  if (!moduleEntry || node.id.type !== 'ObjectPattern') return;
  for (const property of node.id.properties) {
    if (property.type !== 'ObjectProperty' || property.key?.name !== 'SwipeProvider') continue;
    if (property.value?.type !== 'Identifier') continue;
    localNames.add(property.value.name);
    entries.add(moduleEntry);
  }
}

function isGuardedByAncestors(ancestors: Ancestor[]): boolean {
  for (const ancestor of ancestors) {
    if (ancestor.type === 'ConditionalExpression' && referencesDev(ancestor.test)) return true;
    if (ancestor.type === 'IfStatement' && referencesDev(ancestor.test)) return true;
    if (ancestor.type === 'LogicalExpression' && referencesDev(ancestor.left)) return true;
  }
  return false;
}

export function analyzeRootComponent(input: {
  source: string;
  file: string;
  isExpo: boolean;
  hasExpoAi?: boolean;
}): RootAnalysis {
  const program = parseConfigSource(input.source, input.file);
  if (!program) {
    return { status: 'unknown', reason: `could not parse ${input.file}`, file: input.file };
  }
  const providerNames = new Set<string>();
  const entries = new Set<string>();
  walkAst(program, (node) => {
    isProviderImport(node, providerNames, entries);
    collectRequiredProvider(node, providerNames, entries);
  });
  const aliases = new Set<string>();
  walkAst(program, (node) => {
    if (
      node.type === 'VariableDeclarator' &&
      node.id?.type === 'Identifier' &&
      node.init &&
      referencesDev(node.init)
    ) {
      let referencesProvider = false;
      walkAst(node.init, (child) => {
        if (child.type === 'Identifier' && providerNames.has(child.name)) referencesProvider = true;
        const entry = requiredProviderEntry(child);
        if (entry) {
          referencesProvider = true;
          entries.add(entry);
        }
      });
      if (referencesProvider) aliases.add(node.id.name);
    }
  });
  let usageFound = false;
  let guarded = false;
  const visit = (node: any, ancestors: Ancestor[]): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, ancestors);
      return;
    }
    if (node.type === 'JSXOpeningElement' && node.name?.type === 'JSXIdentifier') {
      const name = node.name.name;
      if (providerNames.has(name)) {
        usageFound = true;
        if (isGuardedByAncestors(ancestors)) guarded = true;
      } else if (aliases.has(name)) {
        usageFound = true;
        guarded = true;
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
      const value = node[key];
      if (value && typeof value === 'object') visit(value, [...ancestors, node]);
    }
  };
  visit(program, []);
  if (!usageFound) return { status: 'missing', file: input.file };
  const entry = entries.has('expo-swipe/expo') ? 'expo-swipe/expo' : 'expo-swipe';
  const canUseExpoEntry = input.isExpo && (input.hasExpoAi ?? true);
  if (entry === 'expo-swipe/expo' && !canUseExpoEntry) {
    return {
      status: 'wrong-entry',
      guarded,
      entry,
      expected: 'expo-swipe',
      file: input.file,
    };
  }
  if (!guarded) return { status: 'unguarded', guarded: false, entry, file: input.file };
  return { status: 'present', guarded: true, entry, file: input.file };
}

function collectReturnsInFunction(fn: any): any[] {
  const returns: any[] = [];
  const visit = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (
      node !== fn &&
      (node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression' ||
        node.type === 'ClassMethod' ||
        node.type === 'ObjectMethod')
    ) {
      return;
    }
    if (node.type === 'ReturnStatement') returns.push(node);
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue;
      const value = node[key];
      if (value && typeof value === 'object') visit(value);
    }
  };
  visit(fn);
  return returns;
}

function findDefaultComponent(program: any): { fn: any; returnArg: any } | null {
  let fn: any = null;
  let declarationName: string | null = null;
  for (const statement of program.body ?? []) {
    if (statement.type !== 'ExportDefaultDeclaration') continue;
    const declaration = statement.declaration;
    if (
      declaration.type === 'FunctionDeclaration' ||
      declaration.type === 'FunctionExpression' ||
      declaration.type === 'ArrowFunctionExpression'
    ) {
      fn = declaration;
    } else if (declaration.type === 'Identifier') {
      declarationName = declaration.name;
    }
  }
  if (!fn && declarationName) {
    for (const statement of program.body ?? []) {
      if (statement.type === 'FunctionDeclaration' && statement.id?.name === declarationName) {
        fn = statement;
      } else if (statement.type === 'VariableDeclaration') {
        for (const declarator of statement.declarations ?? []) {
          if (
            declarator.id?.type === 'Identifier' &&
            declarator.id.name === declarationName &&
            (declarator.init?.type === 'ArrowFunctionExpression' ||
              declarator.init?.type === 'FunctionExpression')
          ) {
            fn = declarator.init;
          }
        }
      }
    }
  }
  if (!fn) return null;
  if (
    (fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression') &&
    fn.body?.type !== 'BlockStatement'
  ) {
    if (fn.body?.type === 'JSXElement' || fn.body?.type === 'JSXFragment') {
      return { fn, returnArg: fn.body };
    }
    return null;
  }
  const returns = collectReturnsInFunction(fn);
  if (returns.length !== 1) return null;
  const argument = returns[0].argument;
  if (argument?.type !== 'JSXElement' && argument?.type !== 'JSXFragment') return null;
  return { fn, returnArg: argument };
}

function identifierExists(program: any, name: string): boolean {
  let found = false;
  walkAst(program, (node) => {
    if (node.type === 'Identifier' && node.name === name) found = true;
  });
  return found;
}

export function planRootComponentEdit(input: {
  source: string;
  file: string;
  isExpo: boolean;
  hasExpoAi?: boolean;
}): RootEditPlan {
  const analysis = analyzeRootComponent(input);
  if (analysis.status === 'present') return { ok: true, content: input.source };
  if (analysis.status === 'unknown') {
    return {
      ok: false,
      manual: `Could not parse ${input.file}. Wrap the root component in <SwipeProvider> behind __DEV__ manually (see docs/USING-IN-YOUR-APP.md step 3).`,
    };
  }
  if (analysis.status === 'unguarded') {
    return {
      ok: false,
      manual: `SwipeProvider is mounted in ${input.file} without a __DEV__ guard. Wrap it in __DEV__ ? <SwipeProvider>…</SwipeProvider> : … manually (see docs/USING-IN-YOUR-APP.md "Before you ship").`,
    };
  }
  if (analysis.status === 'wrong-entry') {
    const why = input.isExpo
      ? 'expo-ai is not installed, so expo-swipe/expo cannot bundle'
      : 'this is a bare React Native app';
    return {
      ok: false,
      manual: `${input.file} imports SwipeProvider from 'expo-swipe/expo', but ${why}. Change it to 'expo-swipe' (or install expo-ai) manually.`,
    };
  }
  const program = parseConfigSource(input.source, input.file);
  if (!program) {
    return { ok: false, manual: `Could not parse ${input.file}.` };
  }
  if (!input.file.match(/\.(tsx|jsx|js|ts)$/)) {
    return {
      ok: false,
      manual: `Unsupported root file ${input.file}. Wrap the root component in <SwipeProvider> behind __DEV__ manually.`,
    };
  }
  const component = findDefaultComponent(program);
  if (!component) {
    return {
      ok: false,
      manual: `Could not find a single default-exported function component returning JSX in ${input.file}. Wrap its return value in __DEV__ ? <SwipeProvider>…</SwipeProvider> : … manually (see docs/USING-IN-YOUR-APP.md step 3).`,
    };
  }
  const entry = input.isExpo && (input.hasExpoAi ?? true) ? 'expo-swipe/expo' : 'expo-swipe';
  const imports = (program.body ?? []).filter((s: any) => s.type === 'ImportDeclaration');
  const edits: TextEdit[] = [];

  let reactImport: any = null;
  for (const statement of imports) {
    if (statement.source?.value === 'react' && statement.importKind !== 'type') reactImport = statement;
  }
  let fragmentExpr = 'Fragment';
  const extraImports: string[] = [];
  if (reactImport) {
    const defaultSpec = runtimeSpecifiers(reactImport).find((s: any) => s.type === 'ImportDefaultSpecifier');
    const namespaceSpec = runtimeSpecifiers(reactImport).find((s: any) => s.type === 'ImportNamespaceSpecifier');
    const named = runtimeSpecifiers(reactImport).find(
      (s: any) =>
        s.type === 'ImportSpecifier' &&
        (s.imported?.name ?? s.imported?.value) === 'Fragment',
    );
    if (defaultSpec) {
      fragmentExpr = `${defaultSpec.local.name}.Fragment`;
    } else if (namespaceSpec) {
      fragmentExpr = `${namespaceSpec.local.name}.Fragment`;
    } else if (named) {
      fragmentExpr = named.local.name;
    } else {
      const namedSpecs = runtimeSpecifiers(reactImport).filter(
        (s: any) => s.type === 'ImportSpecifier',
      );
      if (namedSpecs.length > 0) {
        const last = namedSpecs[namedSpecs.length - 1];
        edits.push({ at: last.end, end: last.end, text: ', Fragment' });
      } else {
        extraImports.push("import { Fragment } from 'react';");
      }
    }
  } else {
    extraImports.push("import { Fragment } from 'react';");
  }

  const swipeImports = imports.filter((s: any) => SWIPE_ENTRIES.has(s.source?.value));
  const usesEntry = swipeImports.some((s: any) => s.source.value === entry && s.importKind !== 'type');
  const otherEntry = swipeImports.find((s: any) => s.source.value !== entry);
  if (otherEntry && !usesEntry) {
    return {
      ok: false,
      manual: `${input.file} imports from '${otherEntry.source.value}', which does not match this app type. Change it to '${entry}' manually.`,
    };
  }

  let alias = 'SwipeRoot';
  let suffix = 0;
  while (identifierExists(program, alias)) {
    suffix += 1;
    alias = `SwipeRoot${suffix}`;
  }
  // An import would keep Swipe's code in a production bundle. Metro drops this require with the branch.
  const guardLine = `const ${alias} = __DEV__ ? require('${entry}').SwipeProvider : ${fragmentExpr};`;

  const blockLines = [...extraImports, guardLine];
  edits.push(topLevelInsertion(program, input.source, blockLines.join('\n') + (imports.length > 0 ? '' : '\n')));
  const returnArg = component.returnArg;
  edits.push({ at: returnArg.start, end: returnArg.start, text: `<${alias}>` });
  edits.push({ at: returnArg.end, end: returnArg.end, text: `</${alias}>` });

  const content = applyTextEdits(input.source, edits);
  const check = analyzeRootComponent({
    source: content,
    file: input.file,
    isExpo: input.isExpo,
    ...(input.hasExpoAi !== undefined ? { hasExpoAi: input.hasExpoAi } : {}),
  });
  if (check.status !== 'present') {
    return {
      ok: false,
      manual: `Could not verify the edit to ${input.file}. Wrap the root component in <SwipeProvider> behind __DEV__ manually.`,
    };
  }
  return { ok: true, content };
}
