import type { NodePath } from '@babel/core';
import * as t from '@babel/types';

// Macros read the JSX they are given and must find it as it was written.
const MACRO_SOURCE = /(?:^|[./])macro$/;

function rootName(name: t.JSXOpeningElement['name']): string | null {
  if (name.type === 'JSXMemberExpression') return rootName(name.object);
  return name.type === 'JSXIdentifier' ? name.name : null;
}

function isComponent({ name }: t.JSXOpeningElement): boolean {
  return name.type === 'JSXMemberExpression' || (name.type === 'JSXIdentifier' && !/^[a-z]/.test(name.name));
}

function importSource(path: NodePath<t.JSXElement>): string | null {
  const name = rootName(path.node.openingElement.name);
  const statement = name ? path.scope.getBinding(name)?.path.parent : undefined;
  return statement?.type === 'ImportDeclaration' ? statement.source.value : null;
}

// Puts `stamp` around every JSX element that can be one of the app's components.
// Nothing is added to the element itself.
export function stampUsages(
  program: NodePath<t.Program>,
  options: { ignored: ReadonlySet<string>; stamp: (element: t.JSXElement, start: number) => t.Expression },
): number {
  const elements: NodePath<t.JSXElement>[] = [];
  program.traverse({
    JSXElement(path) {
      const source = importSource(path);
      if (source !== null && MACRO_SOURCE.test(source)) path.skip();
      else if (isComponent(path.node.openingElement) && !(source !== null && options.ignored.has(source))) elements.push(path);
    },
  });
  const known = elements.filter(({ node }) => node.start != null);
  for (const path of known.reverse()) {
    const stamped = options.stamp(path.node, path.node.start!);
    const inJsx = path.parent.type === 'JSXElement' || path.parent.type === 'JSXFragment' || path.parent.type === 'JSXAttribute';
    path.replaceWith(inJsx ? t.jsxExpressionContainer(stamped) : stamped);
  }
  return known.length;
}
