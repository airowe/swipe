import type * as t from '@babel/types';
import { parseProgram } from './extract';
import { indentBefore } from './insertComponent';
import { isBlankOrComment, lineEndAt, type TextEdit } from './sourceText';

export type ImportedParamList = { kind: 'imported'; name: string; source: string };

// Where the routes of a typed navigator are listed.
type ParamList =
  | { kind: 'members'; container: t.TSTypeLiteral | t.TSInterfaceBody; members: t.TSTypeElement[] }
  | ImportedParamList
  | { kind: 'open' }
  | { kind: 'unknown'; name: string };

export type ParamListPlan =
  | { kind: 'edit'; edit: TextEdit }
  | ImportedParamList
  | { kind: 'unchanged' }
  | { kind: 'manual'; name: string };

const MAX_ALIASES = 10;

// `ParamListBase` and `Record<string, ...>` accept a route of any name.
function acceptsAnyRoute(reference: string, type: t.TSTypeReference): boolean {
  if (reference === 'ParamListBase') return true;
  return reference === 'Record' && type.typeParameters?.params[0]?.type === 'TSStringKeyword';
}

function exportedStatement(statement: t.Statement): t.Statement {
  return statement.type === 'ExportNamedDeclaration' && statement.declaration ? statement.declaration : statement;
}

function importOf(program: t.Program, name: string): ParamList | null {
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      const specifier = statement.specifiers.find(({ local }) => local.name === name);
      if (specifier?.type !== 'ImportSpecifier') continue;
      return { kind: 'imported', name: nameOf(specifier.imported), source: statement.source.value };
    }
    if (statement.type !== 'ExportNamedDeclaration' || !statement.source) continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ExportSpecifier' && nameOf(specifier.exported) === name) {
        return { kind: 'imported', name: specifier.local.name, source: statement.source.value };
      }
    }
  }
  return null;
}

function nameOf(node: t.Identifier | t.StringLiteral): string {
  return node.type === 'Identifier' ? node.name : node.value;
}

function namedParamList(program: t.Program, name: string, depth = 0): ParamList {
  for (const declaration of program.body.map(exportedStatement)) {
    if (declaration.type === 'TSInterfaceDeclaration' && declaration.id.name === name) {
      return { kind: 'members', container: declaration.body, members: declaration.body.body };
    }
    if (declaration.type === 'TSTypeAliasDeclaration' && declaration.id.name === name) {
      return paramListOf(program, declaration.typeAnnotation, name, depth);
    }
  }
  return importOf(program, name) ?? { kind: 'unknown', name };
}

function paramListOf(program: t.Program, type: t.TSType, name: string, depth = 0): ParamList {
  if (type.type === 'TSTypeLiteral') return { kind: 'members', container: type, members: type.members };
  if (type.type === 'TSParenthesizedType') return paramListOf(program, type.typeAnnotation, name, depth);
  if (type.type === 'TSIntersectionType') {
    const literal = type.types.find((part) => part.type === 'TSTypeLiteral');
    return literal ? paramListOf(program, literal, name, depth) : { kind: 'unknown', name };
  }
  if (type.type !== 'TSTypeReference' || type.typeName.type !== 'Identifier') return { kind: 'unknown', name };
  const reference = type.typeName.name;
  if (acceptsAnyRoute(reference, type)) return { kind: 'open' };
  if (type.typeParameters || depth >= MAX_ALIASES) return { kind: 'unknown', name };
  return namedParamList(program, reference, depth + 1);
}

function hasRoute(members: readonly t.TSTypeElement[], routeName: string): boolean {
  return members.some(
    (member) =>
      member.type === 'TSIndexSignature' ||
      (member.type === 'TSPropertySignature' &&
        (member.key.type === 'Identifier' || member.key.type === 'StringLiteral') &&
        nameOf(member.key) === routeName),
  );
}

function addRoute(source: string, container: t.Node, members: readonly t.TSTypeElement[], routeName: string): TextEdit {
  const route = `${routeName}: undefined`;
  const last = members.at(-1);
  if (!last) {
    const at = container.start! + 1;
    const indent = indentBefore(source, container.end! - 1);
    return { at, end: at, text: indent === null ? ` ${route} ` : `\n${indent}  ${route};` };
  }
  const separator = /[;,]$/.exec(source.slice(last.start!, last.end!))?.[0] ?? '';
  const indent = indentBefore(source, last.start!);
  if (indent === null) {
    return { at: last.end!, end: last.end!, text: separator ? ` ${route}${separator}` : `; ${route}` };
  }
  const lineEnd = lineEndAt(source, last.end!);
  const at = isBlankOrComment(source.slice(last.end!, lineEnd)) ? lineEnd : last.end!;
  return { at, end: at, text: `\n${indent}${route}${separator}` };
}

function planEdit(source: string, list: ParamList, routeName: string): ParamListPlan {
  if (list.kind === 'imported') return list;
  if (list.kind === 'unknown') return { kind: 'manual', name: list.name };
  if (list.kind === 'open' || hasRoute(list.members, routeName)) return { kind: 'unchanged' };
  return { kind: 'edit', edit: addRoute(source, list.container, list.members, routeName) };
}

// Adds the route to the first type argument of `createNativeStackNavigator<...>()`.
export function planNavigatorParamList(
  source: string,
  program: t.Program,
  factory: t.CallExpression,
  routeName: string,
): ParamListPlan {
  const type = factory.typeParameters?.type === 'TSTypeParameterInstantiation' ? factory.typeParameters.params[0] : null;
  if (!type) return { kind: 'unchanged' };
  return planEdit(source, paramListOf(program, type, 'the navigator param list'), routeName);
}

// Adds the route to a param list that another file exports as `name`.
export function planExportedParamList(source: string, name: string, routeName: string): ParamListPlan {
  try {
    return planEdit(source, namedParamList(parseProgram(source), name), routeName);
  } catch {
    return { kind: 'manual', name };
  }
}

export function missingRouteNote(routeName: string, name: string, source?: string): string {
  return `add "${routeName}: undefined" to ${name}${source ? ` in ${source}` : ''}`;
}
