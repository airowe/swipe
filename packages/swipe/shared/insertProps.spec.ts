import { describe, expect, it } from 'bun:test';
import {
  MAX_INSERT_PROPS,
  MAX_INSERT_PROP_VALUE_CHARS,
  insertJsx,
  insertPropsSignature,
  parseInsertOptions,
  parseInsertProps,
  type InsertProps,
} from './insertProps';

function propsOf(text: string): InsertProps {
  const result = parseInsertProps(text);
  if (!result.ok) throw new Error(`expected props to parse: ${result.error}`);
  return result.props;
}

function errorOf(text: string): string {
  const result = parseInsertProps(text);
  if (result.ok) throw new Error('expected props to be rejected');
  return result.error;
}

function manyProps(count: number): Record<string, number> {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`p${index}`, index]));
}

describe('parseInsertProps', () => {
  it.each(['', '   ', '\n\n  \n'])('returns no props for blank input %p', (text) => {
    expect(propsOf(text)).toEqual({});
  });

  it('reads strings, numbers and booleans, one per line', () => {
    expect(propsOf('label=Today\ncount=3\nratio=-0.5\nenabled=true\nmuted=false')).toEqual({
      label: 'Today',
      count: 3,
      ratio: -0.5,
      enabled: true,
      muted: false,
    });
  });

  it.each([
    ['"3"', '3'],
    ["'true'", 'true'],
    ['""', ''],
    ['"Hello, world"', 'Hello, world'],
    ['Hello = world', 'Hello = world'],
    ['1e3', '1e3'],
  ])('keeps %p as the string %p', (raw, expected) => {
    expect(propsOf(`title=${raw}`)).toEqual({ title: expected });
  });

  it('trims whitespace around names and values and skips blank lines', () => {
    expect(propsOf('  label =  Today  \r\n\n count= 2 ')).toEqual({ label: 'Today', count: 2 });
  });

  it.each([
    ['label', 'Line 1: use name=value'],
    ['ok=1\n2label=x', 'Line 2: "2label" is not a valid prop name'],
    ['my-label=x', '"my-label" is not a valid prop name'],
    ['=x', '"" is not a valid prop name'],
    ['key=1', 'key cannot be used as a prop name'],
    ['class=x', 'class cannot be used as a prop name'],
    ['label=a\nlabel=b', 'Line 2: label is set twice'],
    ['label=', 'Line 1: label needs a value'],
    [`label=${'x'.repeat(MAX_INSERT_PROP_VALUE_CHARS + 1)}`, `label is too long (max ${MAX_INSERT_PROP_VALUE_CHARS} characters)`],
  ])('rejects %p', (text, expected) => {
    expect(errorOf(text)).toContain(expected);
  });

  it(`accepts ${MAX_INSERT_PROPS} props and rejects one more`, () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `p${index}=${index}`).join('\n');
    expect(Object.keys(propsOf(lines(MAX_INSERT_PROPS)))).toHaveLength(MAX_INSERT_PROPS);
    expect(errorOf(lines(MAX_INSERT_PROPS + 1))).toBe(`too many props (${MAX_INSERT_PROPS + 1}; max ${MAX_INSERT_PROPS})`);
  });
});

describe('insertJsx', () => {
  it('renders a bare self-closing tag without props', () => {
    expect(insertJsx('PromoBanner')).toBe('<PromoBanner />');
    expect(insertJsx('PromoBanner', {})).toBe('<PromoBanner />');
  });

  it('quotes strings, wraps numbers and false in braces, and writes true as a bare attribute', () => {
    expect(insertJsx('Badge', { label: 'Today', count: 3, enabled: true, muted: false })).toBe(
      '<Badge label="Today" count={3} enabled muted={false} />',
    );
  });

  it.each([
    ['say "hi"', 'label={"say \\"hi\\""}'],
    ['a & b', 'label={"a & b"}'],
    ['{x}', 'label={"{x}"}'],
    ['back\\slash', 'label={"back\\\\slash"}'],
    ['line\nbreak', 'label={"line\\nbreak"}'],
  ])('writes the string %p as an expression so it reaches the component unchanged', (value, expected) => {
    expect(insertJsx('Badge', { label: value })).toBe(`<Badge ${expected} />`);
  });
});

describe('insertPropsSignature', () => {
  it('declares every prop optional, typed from and defaulting to its value', () => {
    expect(insertPropsSignature('Badge', { label: 'Today', count: 3, enabled: true })).toBe(
      'export function Badge({ label = "Today", count = 3, enabled = true }: { label?: string; count?: number; enabled?: boolean })',
    );
  });
});

describe('parseInsertOptions', () => {
  it('returns no options when neither field is set', () => {
    expect(parseInsertOptions({})).toEqual({});
  });

  it('keeps start and drops the default end placement', () => {
    expect(parseInsertOptions({ placement: 'start' })).toEqual({ placement: 'start' });
    expect(parseInsertOptions({ placement: 'end' })).toEqual({});
  });

  it('keeps literal props and drops an empty props object', () => {
    expect(parseInsertOptions({ props: { label: 'Today', count: 3, enabled: true } })).toEqual({
      props: { label: 'Today', count: 3, enabled: true },
    });
    expect(parseInsertOptions({ props: {} })).toEqual({});
  });

  it.each([
    [{ placement: 'middle' }, "placement must be 'start' or 'end'"],
    [{ placement: 1 }, "placement must be 'start' or 'end'"],
    [{ props: [] }, 'props must be an object'],
    [{ props: 'label=x' }, 'props must be an object'],
    [{ props: null }, 'props must be an object'],
    [{ props: { 'bad-name': 1 } }, 'props: "bad-name" is not a valid prop name'],
    [{ props: { ref: 1 } }, 'props: ref cannot be used as a prop name'],
    [{ props: { label: { nested: true } } }, 'props: label must be a string, number or boolean'],
    [{ props: { label: null } }, 'props: label must be a string, number or boolean'],
    [{ props: manyProps(MAX_INSERT_PROPS + 1) }, `props: too many props (${MAX_INSERT_PROPS + 1}; max ${MAX_INSERT_PROPS})`],
  ])('rejects %p', (record, expected) => {
    const result = parseInsertOptions(record as Record<string, unknown>);
    expect(typeof result).toBe('string');
    expect(result as string).toContain(expected);
  });

  it(`accepts exactly ${MAX_INSERT_PROPS} props`, () => {
    expect(parseInsertOptions({ props: manyProps(MAX_INSERT_PROPS) })).toEqual({ props: manyProps(MAX_INSERT_PROPS) });
  });
});
