import type * as t from '@babel/types';
import { parseProgram } from './extract';
import { indentBefore, relativeImportPath } from './insertComponent';
import { missingRouteNote, planNavigatorParamList, type ImportedParamList } from './navigationParamList';
import { applyTextEdits, topLevelInsertion, type TextEdit } from './sourceText';

export type NavigationRegistrationInput = {
  layoutFile: string;
  layoutSource: string;
  screenName: string;
  route: string;
};

export type NavigationRegistrationPlan =
  // `paramList` names a type in another file that also has to list the route,
  // and `note` says what the user has to add by hand.
  | { ok: true; source: string; paramList?: ImportedParamList; note?: string }
  | { ok: false; reason: string };

const SCREENS_DIR = 'src/screens';

const NAVIGATOR_FACTORIES: ReadonlySet<string> = new Set([
  'createNativeStackNavigator',
  'createBottomTabNavigator',
  'createDrawerNavigator',
]);

const FACTORY_LIST = 'createNativeStackNavigator, createBottomTabNavigator or createDrawerNavigator';

export function navigationScreenFile(screenName: string): string {
  return `${SCREENS_DIR}/${screenName}.tsx`;
}

export function navigationRouteName(route: string): string {
  const pascal = route
    .split('-')
    .filter(Boolean)
    .map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
    .join('');
  return /^[0-9]/.test(pascal) ? `Route${pascal}` : pascal;
}

type FoundElement = { element: t.JSXElement; parent: t.Node | null };

function isNode(value: unknown): value is t.Node {
  return typeof value === 'object' && value !== null && typeof (value as t.Node).type === 'string';
}

function jsxElements(program: t.Program): FoundElement[] {
  const found: FoundElement[] = [];
  const visit = (node: t.Node, parent: t.Node | null) => {
    if (node.type === 'JSXElement') found.push({ element: node, parent });
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key.endsWith('Comments')) continue;
      for (const child of Array.isArray(value) ? value : [value]) {
        if (isNode(child)) visit(child, node);
      }
    }
  };
  visit(program, null);
  return found.sort((a, b) => a.element.start! - b.element.start!);
}

function memberTag(element: t.JSXElement): { object: string; property: string } | null {
  const name = element.openingElement.name;
  if (name.type !== 'JSXMemberExpression' || name.object.type !== 'JSXIdentifier') return null;
  return { object: name.object.name, property: name.property.name };
}

function isTag(element: t.JSXElement, object: string | null, property: string): boolean {
  const tag = memberTag(element);
  return tag !== null && tag.property === property && (object === null || tag.object === object);
}

function contains(outer: t.Node, inner: t.Node): boolean {
  return outer !== inner && outer.start! <= inner.start! && inner.end! <= outer.end!;
}

function tryParse(source: string): t.Program | null {
  try {
    return parseProgram(source);
  } catch {
    return null;
  }
}

// The object of the first <X.Navigator> the file renders, or null when it
// renders none (or does not parse).
export function reactNavigationNavigator(source: string): string | null {
  const program = tryParse(source);
  if (!program) return null;
  const navigator = jsxElements(program).find(({ element }) => isTag(element, null, 'Navigator'));
  return navigator ? memberTag(navigator.element)!.object : null;
}

// `const Tab = createBottomTabNavigator()` at the top level of the file.
function navigatorFactories(program: t.Program): Map<string, t.CallExpression> {
  const factories = new Map<string, t.CallExpression>();
  for (const statement of program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      const init = declarator.init;
      if (
        declarator.id.type === 'Identifier' &&
        init?.type === 'CallExpression' &&
        init.callee.type === 'Identifier' &&
        NAVIGATOR_FACTORIES.has(init.callee.name)
      ) {
        factories.set(declarator.id.name, init);
      }
    }
  }
  return factories;
}

function topLevelBindings(program: t.Program): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      for (const specifier of statement.specifiers) names.add(specifier.local.name);
      continue;
    }
    const declaration =
      statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : statement;
    if (!declaration) continue;
    if ((declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') && declaration.id) {
      names.add(declaration.id.name);
    }
    if (declaration.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === 'Identifier') names.add(declarator.id.name);
      }
    }
  }
  return names;
}

function screenNameAttribute(element: t.JSXElement): string | null {
  for (const attribute of element.openingElement.attributes) {
    if (attribute.type !== 'JSXAttribute' || attribute.name.type !== 'JSXIdentifier' || attribute.name.name !== 'name') {
      continue;
    }
    const value = attribute.value;
    if (value?.type === 'StringLiteral') return value.value;
    if (value?.type === 'JSXExpressionContainer' && value.expression.type === 'StringLiteral') return value.expression.value;
  }
  return null;
}

// Registers a generated screen (default export) in a layout that renders
// exactly one React Navigation navigator. Anything else is left for the user
// with a reason, and Keep still writes the screen file.
export function planNavigationRegistration(input: NavigationRegistrationInput): NavigationRegistrationPlan {
  const { layoutFile, layoutSource, screenName } = input;
  const fail = (reason: string): NavigationRegistrationPlan => ({ ok: false, reason });
  const program = tryParse(layoutSource);
  if (!program) return fail(`${layoutFile} could not be parsed`);
  const elements = jsxElements(program);
  const navigators = elements.filter(({ element }) => isTag(element, null, 'Navigator'));
  if (navigators.length === 0) return fail(`${layoutFile} renders no navigator`);
  if (navigators.length > 1) {
    const nested = navigators.some((outer) => navigators.some((inner) => contains(outer.element, inner.element)));
    return fail(
      nested
        ? `${layoutFile} nests navigators; register ${screenName} in the one you want`
        : `${layoutFile} renders ${navigators.length} navigators; register ${screenName} in the one you want`,
    );
  }
  const navigator = navigators[0].element;
  const name = memberTag(navigator)!.object;
  const factory = navigatorFactories(program).get(name);
  if (!factory) return fail(`${name} is not made by ${FACTORY_LIST} in ${layoutFile}`);
  const screens = elements.filter(
    ({ element }) => isTag(element, name, 'Screen') && contains(navigator, element),
  );
  const last = screens[screens.length - 1];
  if (!last) return fail(`${name}.Navigator has no <${name}.Screen> to add the new screen after`);
  if (last.parent?.type !== 'JSXElement') return fail(`the <${name}.Screen> elements in ${layoutFile} are built in code`);
  if (topLevelBindings(program).has(screenName)) return fail(`${layoutFile} already has ${screenName}`);
  const routeName = navigationRouteName(input.route);
  if (screens.some(({ element }) => screenNameAttribute(element) === routeName)) {
    return fail(`${name}.Navigator already has a screen named "${routeName}"`);
  }
  const indent = indentBefore(layoutSource, last.element.start!);
  const screenJsx = `<${name}.Screen name="${routeName}" component={${screenName}} />`;
  const at = last.element.end!;
  const paramList = planNavigatorParamList(layoutSource, program, factory, routeName);
  const edits: TextEdit[] = [
    { at, end: at, text: indent === null ? ` ${screenJsx}` : `\n${indent}${screenJsx}` },
    topLevelInsertion(
      program,
      layoutSource,
      `import ${screenName} from '${relativeImportPath(layoutFile, navigationScreenFile(screenName))}';`,
    ),
    ...(paramList.kind === 'edit' ? [paramList.edit] : []),
  ];
  const source = applyTextEdits(layoutSource, edits);
  if (!tryParse(source)) return fail(`registering ${screenName} would leave ${layoutFile} unparseable`);
  return {
    ok: true,
    source,
    ...(paramList.kind === 'imported' ? { paramList } : {}),
    ...(paramList.kind === 'manual' ? { note: missingRouteNote(routeName, paramList.name) } : {}),
  };
}
