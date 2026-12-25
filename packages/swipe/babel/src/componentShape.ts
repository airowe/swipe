import type { NodePath } from '@babel/core';
import * as t from '@babel/types';

export type FunctionNode = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;

type Binding = NonNullable<ReturnType<NodePath['scope']['getBinding']>>;

// What a returned value says about the function that returns it:
// `never` can not be rendered, `empty` is null, and `unknown` could be anything.
type Verdict = 'never' | 'renders' | 'unknown' | 'empty';

const COMPONENT_NAME = /^[A-Z]/;
const HOOK_NAME = /^use(?:[A-Z]|$)/;
const RENDER_NAME = /^(?:render|children$)/;
const ELEMENT_FACTORIES: ReadonlySet<string> = new Set(['cloneElement', 'createElement', 'createPortal']);
const COMPONENT_FACTORIES: ReadonlySet<string> = new Set(['createContext', 'forwardRef', 'lazy', 'memo']);
const COMPONENT_WRAPPERS: ReadonlySet<string> = new Set(['forwardRef', 'memo']);
const COMPONENT_STATICS: ReadonlySet<string> = new Set(['defaultProps', 'displayName', 'propTypes']);
const ELEMENT_TYPES: ReadonlySet<string> = new Set(['Element', 'ReactElement', 'ReactNode', 'ReactPortal']);
const COMPONENT_TYPES: ReadonlySet<string> = new Set(['ComponentType', 'FC', 'FunctionComponent']);

const VERDICTS_BY_STRENGTH: readonly Verdict[] = ['never', 'renders', 'unknown', 'empty'];

function strongest(verdicts: readonly Verdict[]): Verdict {
  return VERDICTS_BY_STRENGTH.find((verdict) => verdicts.includes(verdict)) ?? 'unknown';
}

export function rendersJsx(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (child) => {
    if (child.type === 'JSXElement' || child.type === 'JSXFragment') found = true;
  });
  return found;
}

function propertyName(node: t.Node): string | null {
  if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return null;
  return !node.computed && node.property.type === 'Identifier' ? node.property.name : null;
}

function calleeName(callee: t.Node): string | null {
  return callee.type === 'Identifier' ? callee.name : propertyName(callee);
}

function functionPath(path: NodePath | null | undefined): NodePath<FunctionNode> | null {
  if (path?.isVariableDeclarator()) return functionPath(path.get('init') as NodePath);
  const isFunction =
    path?.isFunctionDeclaration() || path?.isFunctionExpression() || path?.isArrowFunctionExpression();
  return isFunction ? (path as NodePath<FunctionNode>) : null;
}

// Visits the function's own code, without the functions inside it.
function ownPaths(fn: NodePath<FunctionNode>): NodePath[] {
  const paths: NodePath[] = [];
  fn.traverse({
    enter(path) {
      if (path.isFunction()) path.skip();
      else paths.push(path);
    },
  });
  return paths;
}

function functionVerdict(fn: NodePath<FunctionNode>, seen: ReadonlySet<t.Node>): Verdict {
  if (seen.has(fn.node)) return 'unknown';
  const inside = new Set([...seen, fn.node]);
  const body = fn.get('body') as NodePath;
  if (!body.isBlockStatement()) return valueVerdict(body, inside);
  const returned = ownPaths(fn).flatMap((path) =>
    path.isReturnStatement() && path.node.argument ? [path.get('argument') as NodePath] : [],
  );
  return strongest(returned.map((value) => valueVerdict(value, inside)));
}

function valueVerdict(value: NodePath, seen: ReadonlySet<t.Node>): Verdict {
  const { node } = value;
  const verdictOf = (key: string) => valueVerdict(value.get(key) as NodePath, seen);
  switch (node.type) {
    case 'JSXElement':
    case 'JSXFragment':
      return 'renders';
    case 'NullLiteral':
      return 'empty';
    case 'ObjectExpression':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
    case 'ClassExpression':
    case 'NewExpression':
    case 'RegExpLiteral':
      return 'never';
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
    case 'TSTypeAssertion':
    case 'TypeCastExpression':
      return verdictOf('expression');
    case 'ConditionalExpression':
      return strongest([verdictOf('consequent'), verdictOf('alternate')]);
    case 'LogicalExpression':
      return node.operator === '&&' ? verdictOf('right') : strongest([verdictOf('left'), verdictOf('right')]);
    case 'AssignmentExpression':
      return verdictOf('right');
    case 'SequenceExpression':
      return verdictOf(`expressions.${node.expressions.length - 1}`);
    case 'ArrayExpression':
      return rendersJsx(node) ? 'renders' : 'unknown';
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return isElementLookup(value as NodePath<t.MemberExpression>) ? 'renders' : 'unknown';
    case 'CallExpression':
    case 'OptionalCallExpression':
      return callVerdict(value as NodePath<t.CallExpression>, seen);
    case 'Identifier':
      return bindingVerdict(value.scope.getBinding(node.name), seen);
    default:
      return 'unknown';
  }
}

// `props.icon`, `slots.children`, or `ICONS[name]` for an object of elements.
function isElementLookup({ node, scope }: NodePath<t.MemberExpression>): boolean {
  if (propertyName(node) === 'children') return true;
  if (node.object.type !== 'Identifier') return false;
  if (node.object.name === 'props') return true;
  const declarator = scope.getBinding(node.object.name)?.path.node;
  return (
    declarator?.type === 'VariableDeclarator' &&
    declarator.init?.type === 'ObjectExpression' &&
    declarator.init.properties.some((property) => property.type === 'ObjectProperty' && t.isJSX(property.value))
  );
}

function isDestructuredProps(binding: Binding): boolean {
  const { node } = binding.path;
  if (binding.kind === 'param') {
    return node.type === 'ObjectPattern' || (node.type === 'AssignmentPattern' && node.left.type === 'ObjectPattern');
  }
  return node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' && t.isIdentifier(node.init, { name: 'props' });
}

// `rows.push(<Row />)` on a list that is returned later.
function collectsJsx(binding: Binding): boolean {
  return binding.referencePaths.some((reference) => {
    const call = reference.parentPath?.isMemberExpression() ? reference.parentPath.parentPath : null;
    return call?.isCallExpression() === true && reference.key === 'object' && call.node.arguments.some(rendersJsx);
  });
}

function bindingVerdict(binding: Binding | undefined, seen: ReadonlySet<t.Node>): Verdict {
  if (!binding || seen.has(binding.identifier)) return 'unknown';
  if (isDestructuredProps(binding)) return 'renders';
  const { path } = binding;
  if (path.isFunctionDeclaration() || path.isClassDeclaration()) return 'never';
  if (!path.isVariableDeclarator() || path.node.id.type !== 'Identifier') return 'unknown';
  if (collectsJsx(binding)) return 'renders';
  const inside = new Set([...seen, binding.identifier]);
  const assigned = binding.constantViolations.flatMap((violation) =>
    violation.isAssignmentExpression() ? [violation.get('right') as NodePath] : [],
  );
  const values = path.node.init ? [path.get('init') as NodePath, ...assigned] : assigned;
  return strongest(values.map((value) => valueVerdict(value, inside)));
}

function callVerdict(call: NodePath<t.CallExpression>, seen: ReadonlySet<t.Node>): Verdict {
  const callee = call.get('callee') as NodePath;
  const name = calleeName(callee.node);
  if (name && COMPONENT_FACTORIES.has(name)) return 'never';
  if (name && (ELEMENT_FACTORIES.has(name) || RENDER_NAME.test(name))) return 'renders';
  const binding = callee.node.type === 'Identifier' ? call.scope.getBinding(callee.node.name) : undefined;
  const local = functionPath(callee) ?? functionPath(binding?.path);
  if (local) return functionVerdict(local, seen);
  if (name && COMPONENT_NAME.test(name) && (binding || callee.node.type !== 'Identifier')) return 'renders';
  if (t.isMemberExpression(callee.node) && calleeName(callee.node.object) === 'Children') return 'renders';
  return call.node.arguments.some(rendersJsx) || mapsToElements(call, seen) ? 'renders' : 'unknown';
}

// `items.map(renderItem)`
function mapsToElements(call: NodePath<t.CallExpression>, seen: ReadonlySet<t.Node>): boolean {
  return (call.get('arguments') as NodePath[]).some((argument) => {
    if (!argument.isIdentifier()) return false;
    const local = functionPath(call.scope.getBinding(argument.node.name)?.path);
    return local ? functionVerdict(local, seen) === 'renders' : RENDER_NAME.test(argument.node.name);
  });
}

function callsHook(fn: NodePath<FunctionNode>): boolean {
  return ownPaths(fn).some(({ node }) => node.type === 'CallExpression' && HOOK_NAME.test(calleeName(node.callee) ?? ''));
}

function readsThis(fn: NodePath<FunctionNode>): boolean {
  if (fn.isArrowFunctionExpression()) return false;
  let found = false;
  fn.traverse({
    ThisExpression() {
      found = true;
    },
    MetaProperty() {
      found = true;
    },
    Function(path) {
      if (!path.isArrowFunctionExpression()) path.skip();
    },
    Class(path) {
      path.skip();
    },
  });
  return found;
}

function isConstructorUse({ parent, key }: NodePath): boolean {
  return (parent.type === 'NewExpression' && key === 'callee') || propertyName(parent) === 'prototype';
}

function isComponentUse(reference: NodePath): boolean {
  const { parent, key, parentPath } = reference;
  if (parent.type === 'JSXOpeningElement') return true;
  if (parent.type === 'CallExpression') return key !== 'callee' && COMPONENT_WRAPPERS.has(calleeName(parent.callee) ?? '');
  if (parent.type === 'JSXExpressionContainer') {
    const attribute = parentPath?.parent;
    return attribute?.type === 'JSXAttribute' && attribute.name.name === 'component';
  }
  return key === 'object' && COMPONENT_STATICS.has(propertyName(parent) ?? '');
}

function namesType(annotation: t.Node | null | undefined, names: ReadonlySet<string>): boolean {
  if (annotation?.type === 'TSTypeAnnotation') return namesType(annotation.typeAnnotation, names);
  if (annotation?.type === 'TSUnionType') return annotation.types.some((type) => namesType(type, names));
  if (annotation?.type !== 'TSTypeReference') return false;
  const { typeName } = annotation;
  const last = typeName.type === 'TSQualifiedName' ? typeName.right : typeName;
  return last.type === 'Identifier' && names.has(last.name);
}

function isTypedAsComponent(fn: NodePath<FunctionNode>): boolean {
  const { parent } = fn;
  return (
    namesType(fn.node.returnType, ELEMENT_TYPES) ||
    (parent.type === 'VariableDeclarator' && t.isIdentifier(parent.id) && namesType(parent.id.typeAnnotation, COMPONENT_TYPES))
  );
}

// A wrapped function calls hooks, so wrapping one that the app calls or
// constructs itself would crash the app. A function that gives no sign of
// being a component is left alone.
function isComponentFunction(fn: NodePath<FunctionNode>, binding: Binding | undefined): boolean {
  if (fn.node.async || fn.node.generator) return false;
  const references = binding?.referencePaths ?? [];
  if (readsThis(fn) || references.some(isConstructorUse)) return false;
  if (isTypedAsComponent(fn) || references.some(isComponentUse)) return true;
  const verdict = functionVerdict(fn, new Set());
  if (verdict === 'never') return false;
  return verdict !== 'unknown' || callsHook(fn);
}

function defaultExportPath(program: NodePath<t.Program>): NodePath<FunctionNode> | null {
  const statement = program.get('body').find((path) => path.isExportDefaultDeclaration());
  return functionPath(statement?.get('declaration') as NodePath | undefined);
}

// Read before anything is wrapped, because wrapping moves functions out of the
// scopes this looks names up in.
export function componentFunctions(program: NodePath<t.Program>): ReadonlySet<t.Node> {
  const { bindings } = program.scope;
  const found = new Set<t.Node>();
  const add = (fn: NodePath<FunctionNode> | null, binding: Binding | undefined) => {
    if (fn && isComponentFunction(fn, binding)) found.add(fn.node);
  };
  for (const [name, binding] of Object.entries(bindings)) {
    if (COMPONENT_NAME.test(name)) add(functionPath(binding.path), binding);
  }
  const exported = defaultExportPath(program);
  const ownName = exported?.isFunctionDeclaration() ? exported.node.id?.name : undefined;
  add(exported, ownName ? bindings[ownName] : undefined);
  return found;
}
