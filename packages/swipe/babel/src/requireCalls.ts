import type { NodePath } from '@babel/core';
import * as t from '@babel/types';

type RequiredModule = { source: string; optional: boolean };

function literalSource({ node }: NodePath<t.CallExpression>): string | null {
  if (node.callee.type !== 'Identifier' || node.callee.name !== 'require' || node.arguments.length !== 1) return null;
  const [argument] = node.arguments;
  if (argument.type === 'StringLiteral') return argument.value;
  if (argument.type === 'TemplateLiteral' && argument.expressions.length === 0) {
    return argument.quasis[0].value.cooked ?? null;
  }
  return null;
}

// Metro lets a module be missing when its require is directly in a try block.
function isOptional(path: NodePath): boolean {
  const block = path.findParent((parent) => parent.isBlockStatement());
  return block?.key === 'block' && block.parentPath?.isTryStatement() === true;
}

function requiredModules(program: NodePath<t.Program>): RequiredModule[] {
  const optional = new Map<string, boolean>();
  program.traverse({
    CallExpression(path) {
      const source = literalSource(path);
      if (source === null || path.scope.hasBinding('require', true)) return;
      optional.set(source, isOptional(path) && (optional.get(source) ?? true));
    },
  });
  return [...optional].map(([source, isOptionalModule]) => ({ source, optional: isOptionalModule }));
}

function loader({ source, optional }: RequiredModule): t.ArrowFunctionExpression {
  const load = t.callExpression(t.identifier('require'), [t.stringLiteral(source)]);
  if (!optional) return t.arrowFunctionExpression([], load);
  const rethrow = t.catchClause(t.identifier('error'), t.blockStatement([t.throwStatement(t.identifier('error'))]));
  return t.arrowFunctionExpression(
    [],
    t.blockStatement([t.tryStatement(t.blockStatement([t.returnStatement(load)]), rethrow)]),
  );
}

// `const <name> = [{ source, load }]` for the modules a file gets with
// `require('...')`, or null when there are none.
export function requiresDeclaration(program: NodePath<t.Program>, name: string): t.VariableDeclaration | null {
  const modules = requiredModules(program);
  if (modules.length === 0) return null;
  const entries = modules.map((module) =>
    t.objectExpression([
      t.objectProperty(t.identifier('source'), t.stringLiteral(module.source)),
      t.objectProperty(t.identifier('load'), loader(module)),
    ]),
  );
  return t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.arrayExpression(entries))]);
}
