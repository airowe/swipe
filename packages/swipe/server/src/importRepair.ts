import { parse } from '@babel/parser';
import type * as t from '@babel/types';

// Model replies sometimes import one name twice (`import { useRef } from 'react'`
// next to `import { useCallback, useRef } from 'react'`), which fails to compile
// with "Identifier 'useRef' has already been declared". This merges the imports
// of each module that has such a duplicate into its first import, and returns the
// source unchanged when nothing is duplicated or the merge would not be safe.

type ImportKind = 'default' | 'namespace' | 'named';

type Binding = { module: string; kind: ImportKind; imported: string };

type NamedSpecifier = { imported: string; local: string; typeOnly: boolean };

type Span = { start: number; end: number };

type Edit = Span & { text: string };

function parseModule(source: string, errorRecovery: boolean): t.File {
  return parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'], errorRecovery });
}

function range(node: { start?: number | null; end?: number | null }): Span | null {
  return node.start != null && node.end != null ? { start: node.start, end: node.end } : null;
}

function importedText(source: string, specifier: t.ImportSpecifier): string | null {
  const span = range(specifier.imported);
  return span ? source.slice(span.start, span.end) : null;
}

function bindingOf(source: string, module: string, specifier: t.ImportDeclaration['specifiers'][number]): Binding | null {
  if (specifier.type === 'ImportDefaultSpecifier') return { module, kind: 'default', imported: 'default' };
  if (specifier.type === 'ImportNamespaceSpecifier') return { module, kind: 'namespace', imported: '*' };
  const imported = importedText(source, specifier);
  return imported === null ? null : { module, kind: 'named', imported };
}

function sameBinding(a: Binding, b: Binding): boolean {
  return a.module === b.module && a.kind === b.kind && a.imported === b.imported;
}

// The modules whose imports bind a local name more than once, or null when a
// name is bound to two different imports (which merging cannot fix).
function duplicatedModules(source: string, imports: readonly t.ImportDeclaration[]): Set<string> | null {
  const bindings = new Map<string, Binding>();
  const modules = new Set<string>();
  for (const declaration of imports) {
    for (const specifier of declaration.specifiers) {
      const binding = bindingOf(source, declaration.source.value, specifier);
      if (!binding) return null;
      const previous = bindings.get(specifier.local.name);
      if (!previous) {
        bindings.set(specifier.local.name, binding);
        continue;
      }
      if (!sameBinding(previous, binding)) return null;
      modules.add(binding.module);
    }
  }
  return modules;
}

function hasAttributes(declaration: t.ImportDeclaration): boolean {
  const { attributes, assertions, phase } = declaration as t.ImportDeclaration & {
    assertions?: unknown[];
    phase?: string | null;
  };
  return (attributes?.length ?? 0) > 0 || (assertions?.length ?? 0) > 0 || phase != null;
}

function hasCommentInside(comments: readonly t.Comment[], declaration: t.ImportDeclaration): boolean {
  const span = range(declaration);
  if (!span) return true;
  return comments.some((comment) => {
    const inner = range(comment);
    return inner === null || (inner.start >= span.start && inner.end <= span.end);
  });
}

function namedText(specifier: NamedSpecifier, inlineType: boolean): string {
  const name = specifier.imported === specifier.local ? specifier.local : `${specifier.imported} as ${specifier.local}`;
  return inlineType && specifier.typeOnly ? `type ${name}` : name;
}

// One import declaration that binds every name the given declarations bind, or
// null when they cannot be written as one.
function mergedImport(source: string, declarations: readonly t.ImportDeclaration[]): string | null {
  const [first] = declarations;
  const firstSpan = range(first);
  const sourceSpan = range(first.source);
  if (!firstSpan || !sourceSpan) return null;
  let defaultLocal: string | null = null;
  let namespaceLocal: string | null = null;
  const named = new Map<string, NamedSpecifier>();
  for (const declaration of declarations) {
    if (hasAttributes(declaration)) return null;
    const typeDeclaration = declaration.importKind === 'type';
    for (const specifier of declaration.specifiers) {
      if (specifier.type === 'ImportSpecifier') {
        const imported = importedText(source, specifier);
        if (imported === null) return null;
        const typeOnly = typeDeclaration || specifier.importKind === 'type';
        const key = `${imported} as ${specifier.local.name}`;
        const existing = named.get(key);
        if (existing) existing.typeOnly &&= typeOnly;
        else named.set(key, { imported, local: specifier.local.name, typeOnly });
        continue;
      }
      if (typeDeclaration) return null;
      const local = specifier.local.name;
      if (specifier.type === 'ImportDefaultSpecifier') {
        if (defaultLocal !== null && defaultLocal !== local) return null;
        defaultLocal = local;
      } else {
        if (namespaceLocal !== null && namespaceLocal !== local) return null;
        namespaceLocal = local;
      }
    }
  }
  if (namespaceLocal !== null && named.size > 0) return null;
  const allTypes = declarations.every((declaration) => declaration.importKind === 'type');
  const clauses: string[] = [];
  if (defaultLocal !== null) clauses.push(defaultLocal);
  if (namespaceLocal !== null) clauses.push(`* as ${namespaceLocal}`);
  if (named.size > 0) {
    const names = Array.from(named.values(), (specifier) => namedText(specifier, !allTypes));
    clauses.push(`{ ${names.join(', ')} }`);
  }
  const semicolon = source.slice(firstSpan.start, firstSpan.end).endsWith(';') ? ';' : '';
  const moduleText = source.slice(sourceSpan.start, sourceSpan.end);
  return `import ${allTypes ? 'type ' : ''}${clauses.join(', ')} from ${moduleText}${semicolon}`;
}

// The span to delete for a later duplicate: its whole line when it stands alone
// on it, otherwise the declaration and the spaces after it.
function removal(source: string, { start, end }: Span): Edit {
  let to = end;
  while (source[to] === ' ' || source[to] === '\t') to += 1;
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const aloneBefore = /^[ \t]*$/.test(source.slice(lineStart, start));
  const newline = source.startsWith('\r\n', to) ? 2 : source[to] === '\n' ? 1 : to === source.length ? 0 : -1;
  if (aloneBefore && newline >= 0) return { start: lineStart, end: to + newline, text: '' };
  return { start, end: to, text: '' };
}

function applyEdits(source: string, edits: readonly Edit[]): string {
  let output = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
  }
  return output;
}

function parses(source: string): boolean {
  try {
    parseModule(source, false);
    return true;
  } catch {
    return false;
  }
}

export function repairDuplicateImports(source: string): string {
  if (!/\bimport\b[\s\S]*\bimport\b/.test(source)) return source;
  let file: t.File;
  try {
    file = parseModule(source, true);
  } catch {
    return source;
  }
  const imports = file.program.body.filter(
    (statement): statement is t.ImportDeclaration =>
      statement.type === 'ImportDeclaration' && statement.specifiers.length > 0,
  );
  const modules = duplicatedModules(source, imports);
  if (!modules || modules.size === 0) return source;

  const comments = file.comments ?? [];
  const edits: Edit[] = [];
  for (const module of modules) {
    const declarations = imports.filter((declaration) => declaration.source.value === module);
    if (declarations.some((declaration) => hasCommentInside(comments, declaration))) return source;
    const merged = mergedImport(source, declarations);
    if (merged === null) return source;
    const spans = declarations.map(range);
    const [first, ...rest] = spans;
    if (!first || rest.some((span) => span === null)) return source;
    edits.push({ ...first, text: merged });
    for (const span of rest) if (span) edits.push(removal(source, span));
  }
  const repaired = applyEdits(source, edits);
  return parses(repaired) ? repaired : source;
}
