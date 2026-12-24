import { parse } from '@babel/parser';
import { eolOf } from './sourceText';

export type SchemeAnalysis =
  | { status: 'present'; scheme: string; file: string }
  | { status: 'missing'; reason: string; file?: string }
  | { status: 'unknown'; reason: string };

export type AppJsonEditPlan =
  | { ok: true; content: string; scheme: string }
  | { ok: false; manual: string };

function parseJsonObject(source: string): { object: any; shift: number } | null {
  const wrapped = `(${source})`;
  try {
    const ast = parse(wrapped, { sourceType: 'module' });
    const statement = ast.program.body[0];
    if (statement?.type !== 'ExpressionStatement' || statement.expression.type !== 'ObjectExpression') {
      return null;
    }
    return { object: statement.expression, shift: 1 };
  } catch {
    return null;
  }
}

function propertyKeyName(node: any): string | null {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return node.value;
  return null;
}

function findProperty(object: any, key: string): any | null {
  for (const prop of object.properties ?? []) {
    if (prop.type === 'ObjectProperty' && propertyKeyName(prop.key) === key) return prop;
  }
  return null;
}

function schemeValue(object: any): string | null {
  const value = findProperty(object, 'scheme')?.value;
  const first = value?.type === 'ArrayExpression' ? value.elements[0] : value;
  return first?.type === 'StringLiteral' && first.value.trim() ? first.value.trim() : null;
}

function schemeFromObject(object: any): string | null {
  const expo = findProperty(object, 'expo')?.value;
  return schemeValue(object) ?? (expo?.type === 'ObjectExpression' ? schemeValue(expo) : null);
}

export function deriveScheme(appJsonSource: string): string | null {
  const parsed = parseJsonObject(appJsonSource);
  if (!parsed) return null;
  const { object } = parsed;
  const expo = findProperty(object, 'expo');
  const scope = expo?.value?.type === 'ObjectExpression' ? expo.value : object;
  for (const key of ['slug', 'name']) {
    const prop = findProperty(scope, key);
    if (prop?.value?.type === 'StringLiteral' && typeof prop.value.value === 'string') {
      const cleaned = prop.value.value.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^[0-9]+/, '');
      if (cleaned) return cleaned;
    }
  }
  return null;
}

export function analyzeScheme(input: {
  appJson: string | null;
  dynamicConfig: string | null;
  isExpo: boolean;
  infoPlist?: string | null;
}): SchemeAnalysis {
  if (!input.isExpo) {
    const plist = input.infoPlist ?? '';
    const match = /CFBundleURLSchemes[\s\S]{0,200}?<string>([^<]+)<\/string>/.exec(plist);
    if (match) return { status: 'present', scheme: match[1].trim(), file: 'Info.plist' };
    return {
      status: 'unknown',
      reason: 'bare React Native app: pass --pair-scheme or register a URL scheme in Info.plist',
    };
  }
  if (input.appJson === null) {
    if (input.dynamicConfig) {
      return {
        status: 'unknown',
        reason: `${input.dynamicConfig} is evaluated at runtime; set expo.scheme in it (or pass --pair-scheme)`,
      };
    }
    return { status: 'missing', reason: 'no app.json found' };
  }
  const parsed = parseJsonObject(input.appJson);
  if (!parsed) {
    return { status: 'unknown', reason: 'could not parse app.json' };
  }
  const scheme = schemeFromObject(parsed.object);
  if (scheme) return { status: 'present', scheme, file: 'app.json' };
  if (input.dynamicConfig) {
    return {
      status: 'unknown',
      reason: `${input.dynamicConfig} is evaluated at runtime; set expo.scheme in it (or pass --pair-scheme)`,
    };
  }
  return { status: 'missing', reason: 'app.json has no expo.scheme', file: 'app.json' };
}

function insertIntoObject(
  source: string,
  object: any,
  shift: number,
  key: string,
  valueText: string,
): string | null {
  const props = object.properties ?? [];
  const open = object.start - shift + 1;
  const close = object.end - shift - 1;
  const keyText = JSON.stringify(key);
  if (props.length === 0) {
    if (source.slice(open, close).trim() !== '') return null;
    return `${source.slice(0, open)}${keyText}: ${valueText}${source.slice(close)}`;
  }
  const last = props[props.length - 1];
  const lastEnd = last.end - shift;
  const multiline = source.slice(object.start - shift, object.end - shift).includes('\n');
  if (!multiline) {
    return `${source.slice(0, lastEnd)}, ${keyText}: ${valueText}${source.slice(lastEnd)}`;
  }
  const lineStart = source.lastIndexOf('\n', last.start - shift - 1) + 1;
  const line = source.slice(lineStart, last.start - shift);
  const indentMatch = /^[ \t]*/.exec(line);
  const indent = indentMatch ? indentMatch[0] : '  ';
  return `${source.slice(0, lastEnd)},${eolOf(source)}${indent}${keyText}: ${valueText}${source.slice(lastEnd)}`;
}

export function planAppJsonSchemeEdit(source: string): AppJsonEditPlan {
  const parsed = parseJsonObject(source);
  if (!parsed) {
    return { ok: false, manual: 'Could not parse app.json. Set expo.scheme in it manually.' };
  }
  const existing = schemeFromObject(parsed.object);
  if (existing) return { ok: true, content: source, scheme: existing };
  const scheme = deriveScheme(source);
  if (!scheme) {
    return {
      ok: false,
      manual: 'app.json has no slug or name to derive a URL scheme from. Add expo.scheme manually.',
    };
  }
  const expo = findProperty(parsed.object, 'expo');
  let target = parsed.object;
  if (expo) {
    if (expo.value?.type !== 'ObjectExpression') {
      return { ok: false, manual: 'app.json expo value is not an object. Add expo.scheme manually.' };
    }
    target = expo.value;
  }
  const content = insertIntoObject(source, target, parsed.shift, 'scheme', JSON.stringify(scheme));
  if (!content) {
    return { ok: false, manual: 'Could not safely edit app.json. Add expo.scheme manually.' };
  }
  const check = analyzeScheme({ appJson: content, dynamicConfig: null, isExpo: true });
  if (check.status !== 'present') {
    return { ok: false, manual: 'Could not verify the edit to app.json. Add expo.scheme manually.' };
  }
  return { ok: true, content, scheme };
}
