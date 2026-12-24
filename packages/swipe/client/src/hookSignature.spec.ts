import { describe, expect, it } from 'bun:test';
import { hookSignature } from './hookSignature';

describe('hookSignature', () => {
  it('gives the same signature to identical hook usage', () => {
    const a = `function Card({ title }) { const [n, setN] = useState(0); return title; }`;
    const b = `function Card({ title }) { const [n, setN] = useState(0); return title; }`;
    expect(hookSignature(a)).toBe(hookSignature(b));
  });

  it('treats single and double quoted strings the same', () => {
    expect(hookSignature(`function A() { const [s] = useState(''); }`)).toBe(
      hookSignature(`function B() { const [s] = useState(""); }`),
    );
  });

  it('ignores whitespace and comments', () => {
    const compact = `function A() { const [s] = useState('x', 2); }`;
    const spaced = `function A() {
      // initial state
      const [s] = useState(  'x' , 2 ); /* trailing */
    }`;
    expect(hookSignature(compact)).toBe(hookSignature(spaced));
  });

  it('differs when a hook is added', () => {
    const one = `function A() { const [s] = useState(0); }`;
    const two = `function B() { const [s] = useState(0); const r = useRef(null); }`;
    expect(hookSignature(one)).not.toBe(hookSignature(two));
  });

  it('differs when hook order changes', () => {
    const first = `function A() { useState(0); useEffect(() => {}); }`;
    const second = `function B() { useEffect(() => {}); useState(0); }`;
    expect(hookSignature(first)).not.toBe(hookSignature(second));
  });

  it('records custom hooks and member-expression hooks in order', () => {
    expect(
      hookSignature(`function A() { const t = useTheme(); const [s] = React.useState(1); }`),
    ).toBe('useTheme()|useState(1)');
  });

  it('does not treat plain identifiers as hooks', () => {
    expect(hookSignature(`function A() { user(1); use(2); }`)).toBe('');
  });

  it('keeps nested parentheses inside hook arguments intact', () => {
    expect(
      hookSignature(`function A() { const v = useMemo(() => compute(1, 2), [a]); }`),
    ).toBe('useMemo(() => compute(1, 2), [a])'.replace(/\s+/g, ''));
  });

  it('ignores TypeScript type arguments on hook calls', () => {
    expect(
      hookSignature(`function A() { const [n] = useState<Record<string, number>>({ a: 1 }); }`),
    ).toBe('useState({a:1})');
  });
});

describe('hooks with type arguments', () => {
  it.each([
    ['useRef<(value: string) => void>(null)', 'useRef(null)'],
    ['useState<(() => void) | null>(null)', 'useState(null)'],
    ['useState<Map<string, () => void>>(initial)', 'useState(initial)'],
    ["useState<'a)' | 'b>'>('a)')", 'useState("a)")'],
    ['useRef<{ run: (value: string) => void }>({ run })', 'useRef({run})'],
    ['React.useRef<(value: string) => void>(null)', 'useRef(null)'],
  ])('counts %s', (call, expected) => {
    expect(hookSignature(`const a = ${call}; const [b] = useState(1);`)).toBe(`${expected}|useState(1)`);
  });

  it('does not take a comparison for a call', () => {
    expect(hookSignature('const a = useful < limit; const [b] = useState(1);')).toBe('useState(1)');
  });
});
