import type * as t from '@babel/types';
import { parseProgram } from './extract';
import {
  checkEditedSource,
  componentRootJsx,
  importEdit,
  indentBefore,
  insertJsxIntoComponent,
  jsxTagName,
} from './insertComponent';
import { defaultExportName, type RouterRoot } from './screenJob';
import { applyTextEdits, type TextEdit } from './sourceText';

export type HomeLinkPlan = { ok: true; source: string } | { ok: false; reason: string };

const LINK = { name: 'Link', source: 'expo-router' } as const;

// Roots that cannot take a link as a child: text, navigators and outlets.
const NO_LINK_ROOTS: ReadonlySet<string> = new Set(['Text', 'Stack', 'Tabs', 'Slot', 'Drawer']);

export function homeFileFor(dir: RouterRoot['dir']): string {
  return `${dir}/index.tsx`;
}

export function routeLabel(route: string): string {
  const words = route.split('-').join(' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} →`;
}

function isNode(value: unknown): value is t.Node {
  return typeof value === 'object' && value !== null && typeof (value as t.Node).type === 'string';
}

function jsxElements(node: t.Node): t.JSXElement[] {
  const found: t.JSXElement[] = [];
  const visit = (current: t.Node) => {
    if (current.type === 'JSXElement') found.push(current);
    for (const [key, value] of Object.entries(current)) {
      if (key === 'loc' || key.endsWith('Comments')) continue;
      for (const child of Array.isArray(value) ? value : [value]) {
        if (isNode(child)) visit(child);
      }
    }
  };
  visit(node);
  return found.sort((a, b) => a.start! - b.start!);
}

function isLinkElement(element: t.JSXElement): boolean {
  const name = element.openingElement.name;
  return name.type === 'JSXIdentifier' && name.name === LINK.name;
}

function hrefAttribute(element: t.JSXElement): t.JSXAttribute | null {
  for (const attribute of element.openingElement.attributes) {
    if (attribute.type === 'JSXAttribute' && attribute.name.type === 'JSXIdentifier' && attribute.name.name === 'href') {
      return attribute;
    }
  }
  return null;
}

function literalHref(attribute: t.JSXAttribute | null): string | null {
  const value = attribute?.value;
  if (!value) return null;
  if (value.type === 'StringLiteral') return value.value;
  if (value.type !== 'JSXExpressionContainer') return null;
  const expression = value.expression;
  if (expression.type === 'StringLiteral') return expression.value;
  if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0) {
    return expression.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

function soleTextChild(element: t.JSXElement): t.JSXText | null {
  const children = element.children.filter((child) => child.type !== 'JSXText' || child.value.trim() !== '');
  const [only] = children;
  return children.length === 1 && only.type === 'JSXText' ? only : null;
}

// Props that belong to one link and would be wrong on a copy of it.
const OWN_PROPS = /^(?:on[A-Z].*|accessibility.*|aria-.*|testID|id|nativeID|key|ref)$/;

function hasOwnProps(element: t.JSXElement): boolean {
  return element.openingElement.attributes.some(
    (attribute) =>
      attribute.type !== 'JSXAttribute' ||
      (attribute.name.type === 'JSXIdentifier' && OWN_PROPS.test(attribute.name.name)),
  );
}

// Elements that always render, so not those in a condition or a list.
function staticElements(root: t.JSXElement | t.JSXFragment): t.JSXElement[] {
  const nested = root.children.flatMap((child) =>
    child.type === 'JSXElement' || child.type === 'JSXFragment' ? staticElements(child) : [],
  );
  return root.type === 'JSXElement' ? [root, ...nested] : nested;
}

// A styled text link the home screen already renders, such as
// <Link href="/stats" style={styles.link}>Stats →</Link>.
function templateLink(root: t.JSXElement | t.JSXFragment): t.JSXElement | null {
  const candidates = staticElements(root).filter(
    (element) =>
      isLinkElement(element) &&
      !hasOwnProps(element) &&
      literalHref(hrefAttribute(element)) !== null &&
      soleTextChild(element) !== null,
  );
  return candidates[candidates.length - 1] ?? null;
}

function cloneLink(source: string, template: t.JSXElement, href: string, label: string): string {
  const start = template.start!;
  const text = soleTextChild(template)!;
  const raw = source.slice(text.start!, text.end!);
  const leading = raw.length - raw.trimStart().length;
  const trailing = raw.length - raw.trimEnd().length;
  const hrefValue = hrefAttribute(template)!.value!;
  const edits: TextEdit[] = [
    { at: hrefValue.start! - start, end: hrefValue.end! - start, text: `"${href}"` },
    { at: text.start! + leading - start, end: text.end! - trailing - start, text: label },
  ];
  return applyTextEdits(source.slice(start, template.end!), edits);
}

function rootProblem(source: string, root: t.JSXElement | t.JSXFragment): string | null {
  if (root.type !== 'JSXElement') return null;
  const tag = jsxTagName(source, root);
  if (tag === 'Redirect') return 'home screen redirects; add a link where you want it';
  if (NO_LINK_ROOTS.has(tag)) return `the home screen returns <${tag}>; add a link where you want it`;
  return null;
}

export function planHomeLink(input: { homeFile: string; homeSource: string; route: string }): HomeLinkPlan {
  const skip = (reason: string): HomeLinkPlan => ({ ok: false, reason });
  const { homeFile, homeSource, route } = input;
  if (route === 'index') return skip('the new route is the home screen');
  const href = `/${route}`;
  let program: t.Program;
  try {
    program = parseProgram(homeSource);
  } catch (error) {
    return skip(`could not parse ${homeFile}: ${(error as Error).message}`);
  }
  const componentName = defaultExportName(program);
  if (!componentName) return skip(`${homeFile} has no default export component`);
  if (jsxElements(program).some((element) => isLinkElement(element) && literalHref(hrefAttribute(element)) === href)) {
    return skip(`${homeFile} already links to ${href}`);
  }
  const root = componentRootJsx(program, componentName);
  if (typeof root === 'string') return skip(root);
  const problem = rootProblem(homeSource, root);
  if (problem) return skip(problem);
  const imported = importEdit(homeSource, program, LINK, homeFile);
  if (typeof imported === 'string') return skip(imported);

  const label = routeLabel(route);
  const template = imported === null ? templateLink(root) : null;
  if (!template) {
    const appended = insertJsxIntoComponent({
      source: homeSource,
      componentName,
      jsx: `<Link href="${href}">${label}</Link>`,
      importName: LINK.name,
      importSource: LINK.source,
      expandSelfClosing: false,
      fileLabel: homeFile,
    });
    return appended.ok ? appended : skip(appended.reason);
  }
  const clone = cloneLink(homeSource, template, href, label);
  const indent = indentBefore(homeSource, template.start!);
  const at = template.end!;
  const source = applyTextEdits(homeSource, [{ at, end: at, text: indent === null ? clone : `\n${indent}${clone}` }]);
  const broken = checkEditedSource({ source: homeSource, program }, source, componentName);
  return broken ? skip(broken) : { ok: true, source };
}
