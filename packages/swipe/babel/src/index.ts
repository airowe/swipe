import { basename, extname, isAbsolute, relative, sep } from 'node:path';
import type { ConfigAPI, NodePath, PluginObj } from '@babel/core';
import * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';
import { componentFunctions, rendersJsx, type FunctionNode } from './componentShape';
import { placeWriter } from '../../shared/usagePlace';
import { requiresDeclaration } from './requireCalls';
import { stampUsages } from './usageStamps';

export type SwipeBabelOptions = {
  root?: string;
  runtime?: string;
};

type SwipeImportEntry = {
  source: string;
  // null when the file only takes types from the module, or nothing at all: it
  // may not exist at runtime, so the wrapper must not load it.
  identifier: string | null;
  statement: t.ImportDeclaration;
};

type WrapContext = {
  filename: string;
  root: string;
  imports: readonly SwipeImportEntry[];
  code: string;
  components: ReadonlySet<t.Node>;
  requires: t.VariableDeclaration | null;
  // Wrapped function declarations, moved above the module's own statements so
  // code before the declaration can still use the function.
  hoisted: t.VariableDeclaration[];
};

const DEFAULT_RUNTIME = 'expo-swipe';
const RUNTIME_LOCAL = '__swipeWrap';
const USAGE_LOCAL = '__swipeUsage';
const REQUIRES_LOCAL = '__swipe_requires';
const COMPONENT_NAME = /^[A-Z]/;
const HOOK_NAME = /^use[A-Z]/;
// Every app has these, and a version may use more of them than the file does.
const ALWAYS_LOADED: ReadonlySet<string> = new Set(['react', 'react-native']);
// Expo Router files that run on the server and export no app components.
const SERVER_FILE = /\+(?:api|middleware|html)(?:\.\w+)*\.[jt]sx?$/;

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

function relativeFile(filename: string, root: string): string {
  return toPosix(relative(root, filename));
}

function fileComponentName(filename: string): string {
  return basename(filename, extname(filename));
}

function signatureOf(node: t.Node, code: string): string {
  if (node.start == null || node.end == null) return '';
  return hookSignature(code.slice(node.start, node.end));
}

function buildMetaObject(
  name: string,
  signature: string,
  context: WrapContext,
): t.ObjectExpression {
  const rel = relativeFile(context.filename, context.root);
  const stringProp = (key: string, value: string) =>
    t.objectProperty(t.identifier(key), t.stringLiteral(value));
  const importsArray = t.arrayExpression(
    context.imports.map((entry) =>
      t.objectExpression([
        stringProp('source', entry.source),
        t.objectProperty(t.identifier('module'), moduleReference(entry)),
      ]),
    ),
  );
  return t.objectExpression([
    stringProp('id', `${rel}#${name}`),
    stringProp('file', context.filename),
    stringProp('relativeFile', rel),
    stringProp('name', name),
    stringProp('signature', signature),
    t.objectProperty(t.identifier('imports'), importsArray),
    ...(context.requires ? [t.objectProperty(t.identifier('requires'), t.identifier(REQUIRES_LOCAL))] : []),
  ]);
}

function buildWrapCall(
  name: string,
  implementation: t.Expression,
  context: WrapContext,
  signatureNode: t.Node = implementation,
) {
  return t.callExpression(t.identifier(RUNTIME_LOCAL), [
    implementation,
    buildMetaObject(name, signatureOf(signatureNode, context.code), context),
  ]);
}

// A namespace import of a CommonJS module makes Metro copy all its exports again
// in each file, so the modules every app has are required. Other packages keep
// the import: require can resolve to a second copy of them.
function moduleReference(entry: SwipeImportEntry): t.Expression {
  if (ALWAYS_LOADED.has(entry.source)) {
    return t.callExpression(t.identifier('require'), [t.stringLiteral(entry.source)]);
  }
  return entry.identifier ? t.identifier(entry.identifier) : t.objectExpression([]);
}

function isTypeOnly(statement: t.ImportDeclaration): boolean {
  if (ALWAYS_LOADED.has(statement.source.value)) return false;
  return (
    statement.importKind === 'type' ||
    statement.specifiers.every((specifier) => specifier.type === 'ImportSpecifier' && specifier.importKind === 'type')
  );
}

function collectImports(program: t.Program): SwipeImportEntry[] {
  const statements = program.body.filter(
    (statement): statement is t.ImportDeclaration => statement.type === 'ImportDeclaration',
  );
  const runtime = new Map<string, string>();
  statements.forEach((statement, index) => {
    if (!isTypeOnly(statement)) runtime.set(statement.source.value, `__swipe_import_${index}`);
  });
  return statements.map((statement, index) => ({
    source: statement.source.value,
    identifier: isTypeOnly(statement)
      ? (runtime.get(statement.source.value) ?? null)
      : `__swipe_import_${index}`,
    statement,
  }));
}

// A default export may have any name or none, so a function without a
// component name counts only when it renders something.
function isDefaultComponent(
  node: FunctionNode,
  ownName: string | undefined,
  name: string,
  { components }: WrapContext,
): boolean {
  if (!components.has(node)) return false;
  if (ownName && COMPONENT_NAME.test(ownName)) return true;
  return !HOOK_NAME.test(name) && rendersJsx(node);
}

function isWrappedCall(node: t.Node | null | undefined): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === RUNTIME_LOCAL
  );
}

function functionDeclarationToExpression(
  declaration: t.FunctionDeclaration,
): t.FunctionExpression {
  const fnExpression = t.functionExpression(
    declaration.id,
    declaration.params,
    declaration.body,
    declaration.generator,
    declaration.async,
  );
  fnExpression.returnType = declaration.returnType;
  fnExpression.typeParameters = declaration.typeParameters;
  return fnExpression;
}

function hoistWrapped(name: string, declaration: t.FunctionDeclaration, context: WrapContext): void {
  context.hoisted.push(
    t.variableDeclaration('const', [
      t.variableDeclarator(
        t.identifier(name),
        buildWrapCall(name, functionDeclarationToExpression(declaration), context, declaration),
      ),
    ]),
  );
}

function runtimeImport(local: string, exported: string, runtime: string): t.ImportDeclaration {
  return t.importDeclaration([t.importSpecifier(t.identifier(local), t.identifier(exported))], t.stringLiteral(runtime));
}

function stampPlaces(program: NodePath<t.Program>, { filename, root, code }: WrapContext): boolean {
  const placeAt = placeWriter(relativeFile(filename, root), code);
  const stamp = (element: t.JSXElement, start: number) =>
    t.callExpression(t.identifier(USAGE_LOCAL), [element, t.stringLiteral(placeAt(start))]);
  return stampUsages(program, { ignored: ALWAYS_LOADED, stamp }) > 0;
}

function addToProgram(program: t.Program, runtime: string, context: WrapContext): void {
  const namespaces = new Map(
    context.imports
      .filter(({ statement }) => !isTypeOnly(statement) && !ALWAYS_LOADED.has(statement.source.value))
      .map(({ statement, identifier }) => [statement, identifier as string]),
  );
  const body = program.body.flatMap((statement): t.Statement[] => {
    const identifier = statement.type === 'ImportDeclaration' ? namespaces.get(statement) : undefined;
    if (statement.type !== 'ImportDeclaration' || !identifier) return [statement];
    return [
      statement,
      t.importDeclaration(
        [t.importNamespaceSpecifier(t.identifier(identifier))],
        t.stringLiteral(statement.source.value),
      ),
    ];
  });
  const afterImports = body.map(({ type }) => type).lastIndexOf('ImportDeclaration') + 1;
  program.body = [
    runtimeImport(RUNTIME_LOCAL, 'swipeWrap', runtime),
    ...body.slice(0, afterImports),
    ...(context.requires ? [context.requires] : []),
    ...context.hoisted,
    ...body.slice(afterImports),
  ];
}

function wrapLocalBinding(
  bindingPath: NodePath,
  name: string,
  context: WrapContext,
): boolean {
  if (bindingPath.isFunctionDeclaration()) {
    const { node } = bindingPath;
    if (node.id?.name !== name || !context.components.has(node)) return false;
    hoistWrapped(name, node, context);
    if (bindingPath.parentPath.isExportNamedDeclaration()) {
      bindingPath.parentPath.replaceWith(
        t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier(name), t.identifier(name))]),
      );
    } else {
      bindingPath.remove();
    }
    return true;
  }
  if (bindingPath.isVariableDeclarator()) {
    const init = bindingPath.node.init;
    if (!init || isWrappedCall(init)) return false;
    if (!context.components.has(init)) return false;
    bindingPath.node.init = buildWrapCall(name, init, context);
    return true;
  }
  return false;
}

export default function swipeBabelPlugin(api: ConfigAPI): PluginObj {
  const isProduction = api.env('production');
  return {
    name: 'swipe',
    visitor: {
      Program: {
        enter(programPath, state) {
          if (isProduction) return;
          const opts = (state.opts ?? {}) as SwipeBabelOptions;
          const filename = state.filename;
          if (!filename) return;
          const root = opts.root ?? process.cwd();
          const rel = relative(root, filename);
          if (rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('node_modules')) {
            return;
          }
          if (SERVER_FILE.test(filename)) return;
          const context: WrapContext = {
            filename,
            root,
            imports: collectImports(programPath.node),
            code: state.file.code ?? '',
            components: componentFunctions(programPath),
            requires: requiresDeclaration(programPath, REQUIRES_LOCAL),
            hoisted: [],
          };
          const runtime = opts.runtime ?? DEFAULT_RUNTIME;

          let wrapImported = false;
          for (const statement of programPath.node.body) {
            if (statement.type !== 'ImportDeclaration') continue;
            if (statement.specifiers.some((s) => s.local.name === RUNTIME_LOCAL)) {
              wrapImported = true;
            }
          }
          if (wrapImported) return;

          const wrappedNames = new Set<string>();

          for (const statement of programPath.get('body')) {
            if (statement.isExportNamedDeclaration()) {
              const declaration = statement.node.declaration;
              if (declaration?.type === 'FunctionDeclaration') {
                const name = declaration.id?.name;
                if (!name || !COMPONENT_NAME.test(name)) continue;
                if (wrapLocalBinding(statement.get('declaration') as NodePath, name, context)) {
                  wrappedNames.add(name);
                }
              } else if (declaration?.type === 'VariableDeclaration') {
                const declaratorPaths = (statement.get('declaration') as NodePath)
                  .get('declarations') as NodePath[];
                for (const declaratorPath of declaratorPaths) {
                  const name =
                    declaratorPath.node.type === 'VariableDeclarator' &&
                    declaratorPath.node.id.type === 'Identifier'
                      ? declaratorPath.node.id.name
                      : null;
                  if (!name || !COMPONENT_NAME.test(name)) continue;
                  if (wrapLocalBinding(declaratorPath, name, context)) {
                    wrappedNames.add(name);
                  }
                }
              } else if (statement.node.specifiers.length > 0) {
                for (const specifier of statement.node.specifiers) {
                  if (specifier.type !== 'ExportSpecifier') continue;
                  const local = specifier.local.name;
                  if (!COMPONENT_NAME.test(local) || wrappedNames.has(local)) continue;
                  const binding = programPath.scope.getBinding(local);
                  if (!binding) continue;
                  if (wrapLocalBinding(binding.path, local, context)) {
                    wrappedNames.add(local);
                  }
                }
              }
            } else if (statement.isExportDefaultDeclaration()) {
              const declaration = statement.node.declaration;
              if (declaration.type === 'Identifier') {
                const local = declaration.name;
                if (!COMPONENT_NAME.test(local) || wrappedNames.has(local)) continue;
                const binding = programPath.scope.getBinding(local);
                if (!binding) continue;
                if (wrapLocalBinding(binding.path, local, context)) {
                  wrappedNames.add(local);
                }
                continue;
              }
              if (
                declaration.type !== 'FunctionDeclaration' &&
                declaration.type !== 'ArrowFunctionExpression' &&
                declaration.type !== 'FunctionExpression'
              ) {
                continue;
              }
              const ownName =
                declaration.type === 'ArrowFunctionExpression' ? undefined : declaration.id?.name;
              const name = ownName ?? fileComponentName(filename);
              if (!isDefaultComponent(declaration, ownName, name, context)) continue;
              if (declaration.type === 'FunctionDeclaration' && ownName) {
                hoistWrapped(ownName, declaration, context);
                statement.replaceWith(t.exportDefaultDeclaration(t.identifier(ownName)));
                wrappedNames.add(ownName);
                continue;
              }
              const implementation =
                declaration.type === 'FunctionDeclaration'
                  ? functionDeclarationToExpression(declaration)
                  : declaration;
              const tempName = '__swipe_default';
              const wrappedDeclaration = t.variableDeclaration('const', [
                t.variableDeclarator(
                  t.identifier(tempName),
                  buildWrapCall(name, implementation, context, declaration),
                ),
              ]);
              statement.replaceWithMultiple([
                wrappedDeclaration,
                t.exportDefaultDeclaration(t.identifier(tempName)),
              ]);
              wrappedNames.add(name);
            }
          }

          if (wrappedNames.size === 0) return;
          addToProgram(programPath.node, runtime, context);
          programPath.scope.crawl();
          if (stampPlaces(programPath, context)) {
            programPath.node.body.unshift(runtimeImport(USAGE_LOCAL, 'swipeUsage', runtime));
            programPath.scope.crawl();
          }
        },
      },
    },
  };
}
