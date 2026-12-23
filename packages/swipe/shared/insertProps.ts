export type InsertPlacement = 'start' | 'end';
export type InsertPropValue = string | number | boolean;
export type InsertProps = Record<string, InsertPropValue>;
export type InsertOptions = { placement?: InsertPlacement; props?: InsertProps };

export const DEFAULT_PLACEMENT: InsertPlacement = 'end';
export const MAX_INSERT_PROPS = 12;
export const MAX_INSERT_PROP_VALUE_CHARS = 200;

const PROP_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const QUOTED = /^(["'])(.*)\1$/s;
// Plain JSX attribute strings decode entities and cannot escape quotes, so these go in braces.
const NEEDS_EXPRESSION = /["&\\{}<>\u0000-\u001f\u2028\u2029]/;

// React keeps key and ref for itself, and reserved words cannot be destructured as props.
const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'key',
  'ref',
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'implements', 'import',
  'in', 'instanceof', 'interface', 'let', 'new', 'null', 'package', 'private', 'protected', 'public',
  'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while',
  'with', 'yield',
]);

export function propNameProblem(name: string): string | null {
  if (!PROP_NAME.test(name)) return `${JSON.stringify(name)} is not a valid prop name (use letters, digits, _ or $, not starting with a digit)`;
  if (RESERVED_NAMES.has(name)) return `${name} cannot be used as a prop name`;
  return null;
}

function propValueProblem(name: string, value: unknown): string | null {
  if (typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? null : `${name} must be a finite number`;
  if (typeof value !== 'string') return `${name} must be a string, number or boolean`;
  if (value.length > MAX_INSERT_PROP_VALUE_CHARS) {
    return `${name} is too long (max ${MAX_INSERT_PROP_VALUE_CHARS} characters)`;
  }
  return null;
}

function tooManyProps(count: number): string {
  return `too many props (${count}; max ${MAX_INSERT_PROPS})`;
}

export function parsePropValue(raw: string): InsertPropValue {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (NUMBER.test(raw)) return Number(raw);
  const quoted = QUOTED.exec(raw);
  return quoted ? quoted[2] : raw;
}

export type ParsedInsertProps = { ok: true; props: InsertProps } | { ok: false; error: string };

// One `name=value` per line. Values are numbers, true/false, or strings; quote a
// value ("3", "true") to keep it a string.
export function parseInsertProps(text: string): ParsedInsertProps {
  const entries: Array<[string, InsertPropValue]> = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const fail = (error: string): ParsedInsertProps => ({ ok: false, error: `Line ${index + 1}: ${error}` });
    const equals = trimmed.indexOf('=');
    if (equals === -1) return fail('use name=value');
    const name = trimmed.slice(0, equals).trim();
    const raw = trimmed.slice(equals + 1).trim();
    const nameProblem = propNameProblem(name);
    if (nameProblem) return fail(nameProblem);
    if (seen.has(name)) return fail(`${name} is set twice`);
    if (!raw) return fail(`${name} needs a value (use "" for an empty string)`);
    const value = parsePropValue(raw);
    const valueProblem = propValueProblem(name, value);
    if (valueProblem) return fail(valueProblem);
    seen.add(name);
    entries.push([name, value]);
  }
  if (entries.length > MAX_INSERT_PROPS) return { ok: false, error: tooManyProps(entries.length) };
  return { ok: true, props: Object.fromEntries(entries) };
}

function isPlacement(value: unknown): value is InsertPlacement {
  return value === 'start' || value === 'end';
}

function validateProps(value: unknown): InsertProps | undefined | string {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'props must be an object';
  const entries = Object.entries(value);
  if (entries.length > MAX_INSERT_PROPS) return `props: ${tooManyProps(entries.length)}`;
  for (const [name, propValue] of entries) {
    const problem = propNameProblem(name) ?? propValueProblem(name, propValue);
    if (problem) return `props: ${problem}`;
  }
  return entries.length > 0 ? Object.fromEntries(entries as Array<[string, InsertPropValue]>) : undefined;
}

// Reads the optional placement and props of a POST /insert body. Fields that
// only restate the defaults (end, no props) are dropped.
export function parseInsertOptions(record: Record<string, unknown>): InsertOptions | string {
  const { placement } = record;
  if (placement !== undefined && !isPlacement(placement)) return "placement must be 'start' or 'end'";
  const props = validateProps(record.props);
  if (typeof props === 'string') return props;
  return {
    ...(placement === 'start' ? { placement } : {}),
    ...(props ? { props } : {}),
  };
}

function attribute(name: string, value: InsertPropValue): string {
  if (value === true) return name;
  if (typeof value !== 'string') return `${name}={${String(value)}}`;
  return NEEDS_EXPRESSION.test(value) ? `${name}={${JSON.stringify(value)}}` : `${name}="${value}"`;
}

export function insertJsx(componentName: string, props: InsertProps = {}): string {
  const attributes = Object.entries(props).map(([name, value]) => ` ${attribute(name, value)}`);
  return `<${componentName}${attributes.join('')} />`;
}

function literal(value: InsertPropValue): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

// The signature the generated component declares: every prop optional, typed
// from its value and defaulting to it.
export function insertPropsSignature(componentName: string, props: InsertProps): string {
  const entries = Object.entries(props);
  const defaults = entries.map(([name, value]) => `${name} = ${literal(value)}`).join(', ');
  const types = entries.map(([name, value]) => `${name}?: ${typeof value}`).join('; ');
  return `export function ${componentName}({ ${defaults} }: { ${types} })`;
}
