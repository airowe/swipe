import { basename, extname, isAbsolute, relative, sep } from 'node:path';
import type { ConfigAPI, NodePath, PluginObj } from '@babel/core';
import * as t from '@babel/types';
import { hookSignature } from '../../shared/hookSignature';

export type SwipeBabelOptions = {
  root?: string;
  runtime?: string;
};

type SwipeImportEntry = {
  source: string;
  identifier: string;
};

type WrapContext = {
  filename: string;
  root: string;
  imports: readonly SwipeImportEntry[];
  code: string;
};

const DEFAULT_RUNTIME = 'expo-swipe';
const RUNTIME_LOCAL = '__swipeWrap';
const COMPONENT_NAME = /^[A-Z]/;
// CommonJS modules that nearly every file imports. A namespace import of one
// makes Metro copy all its exports again in each file, so these are required.
// Other packages keep the import: require can resolve to a second copy of them.
const REQUIRED_MODULES = new Set(['react', 'react-native']);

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

function moduleReference(entry: SwipeImportEntry): t.Expression {
  return REQUIRED_MODULES.has(entry.source)
    ? t.callExpression(t.identifier('require'), [t.stringLiteral(entry.source)])
    : t.identifier(entry.identifier);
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

function collectImportSources(program: t.Program): SwipeImportEntry[] {
  const entries: SwipeImportEntry[] = [];
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    if (statement.specifiers.length === 0) continue;
    entries.push({ source: statement.source.value, identifier: '' });
  }
  return entries;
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

function wrapLocalBinding(
  bindingPath: NodePath,
  name: string,
  context: WrapContext,
): boolean {
  if (bindingPath.isFunctionDeclaration()) {
    if (bindingPath.node.id?.name !== name) return false;
    const wrapped = t.variableDeclaration('const', [
      t.variableDeclarator(
        t.identifier(name),
        buildWrapCall(
          name,
          functionDeclarationToExpression(bindingPath.node),
          context,
          bindingPath.node,
        ),
      ),
    ]);
    if (bindingPath.parentPath.isExportNamedDeclaration()) {
      bindingPath.parentPath.node.declaration = wrapped;
    } else {
      bindingPath.replaceWith(wrapped);
    }
    return true;
  }
  if (bindingPath.isVariableDeclarator()) {
    const init = bindingPath.node.init;
    if (!init || isWrappedCall(init)) return false;
    if (init.type !== 'ArrowFunctionExpression' && init.type !== 'FunctionExpression') return false;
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
          const context: WrapContext = {
            filename,
            root,
            imports: collectImportSources(programPath.node),
            code: state.file.code ?? '',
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

          // Namespace imports for the other modules, so the host receives them.
          let index = 0;
          for (const statement of programPath.get('body')) {
            if (statement.node.type !== 'ImportDeclaration') continue;
            if (statement.node.specifiers.length === 0) continue;
            const entry = context.imports[index];
            const identifier = `__swipe_import_${index}`;
            entry.identifier = identifier;
            index += 1;
            if (REQUIRED_MODULES.has(entry.source)) continue;
            statement.insertAfter(
              t.importDeclaration(
                [t.importNamespaceSpecifier(t.identifier(identifier))],
                t.stringLiteral(statement.node.source.value),
              ),
            );
          }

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
              const name =
                (declaration.type === 'FunctionDeclaration' ||
                declaration.type === 'FunctionExpression'
                  ? declaration.id?.name
                  : undefined) ?? fileComponentName(filename);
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
              const replaced = statement.replaceWithMultiple([
                wrappedDeclaration,
                t.exportDefaultDeclaration(t.identifier(tempName)),
              ]);
              const declarationPath = replaced[0];
              if (declarationPath?.isVariableDeclaration()) {
                declarationPath.scope.registerDeclaration(declarationPath);
              }
              wrappedNames.add(name);
            }
          }

          if (wrappedNames.size > 0) {
            programPath.unshiftContainer(
              'body',
              t.importDeclaration(
                [
                  t.importSpecifier(
                    t.identifier(RUNTIME_LOCAL),
                    t.identifier('swipeWrap'),
                  ),
                ],
                t.stringLiteral(runtime),
              ),
            );
          }
        },
      },
    },
  };
}
