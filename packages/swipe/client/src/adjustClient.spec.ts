import { describe, expect, it } from 'bun:test';
import { fetchAdjustModel, keepAdjust, keepDelete, previewAdjust } from './adjustClient';
import type { AdjustChange, AdjustModel } from '../../shared/adjust';

const MODEL: AdjustModel = {
  colors: [],
  spacingSupported: true,
  padding: { styleName: 'card', property: 'padding', value: 16, literal: true },
  gap: null,
  radius: null,
  width: null,
  height: null,
  borderWidth: null,
  shadow: null,
  reorder: { reorderable: false, reason: 'nope' },
};

const CHANGES: AdjustChange[] = [
  { kind: 'style', styleName: 'card', property: 'padding', value: 24 },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const BASE_INPUT = {
  serverUrl: 'http://127.0.0.1:4318',
  relativeFile: 'src/components/Card.tsx',
  name: 'Card',
  signature: '',
  allowedImports: ['react-native'],
  changes: CHANGES,
};

describe('adjust client', () => {
  it('fetches the adjust model', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ model: MODEL });
    }) as typeof fetch;
    const model = await fetchAdjustModel(
      'http://127.0.0.1:4318',
      { relativeFile: 'src/components/Card.tsx', name: 'Card' },
      fetchFn,
      'tok',
    );
    expect(model).toEqual(MODEL);
    expect(calls[0].url).toBe('http://127.0.0.1:4318/adjust/inspect');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toMatchObject({ 'x-swipe-token': 'tok' });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      relativeFile: 'src/components/Card.tsx',
      name: 'Card',
    });
  });

  it('posts preview changes without the server url or token in the body', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = {
      ok: true,
      baseSource: 'base',
      source: 'next',
      code: 'compiled',
      applied: CHANGES,
      unsupported: [],
    };
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(result);
    }) as typeof fetch;
    const preview = await previewAdjust({ ...BASE_INPUT, token: 'tok' }, fetchFn);
    expect(preview).toEqual(result);
    expect(calls[0].url).toBe('http://127.0.0.1:4318/adjust/preview');
    expect(calls[0].init?.headers).toMatchObject({ 'x-swipe-token': 'tok' });
    const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ relativeFile: BASE_INPUT.relativeFile, name: 'Card', changes: CHANGES });
    expect(body).not.toHaveProperty('serverUrl');
    expect(body).not.toHaveProperty('token');
  });

  it('surfaces the server error message when preview fails', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: 'edit failed checks: hook signature mismatch' }, 422)) as unknown as typeof fetch;
    await expect(previewAdjust(BASE_INPUT, fetchFn)).rejects.toThrow(
      'Swipe: adjust preview failed: edit failed checks: hook signature mismatch',
    );
  });

  it('posts the base source on keep and returns the file, diff and method', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ file: 'src/components/Card.tsx', diff: '+ x', method: 'ast' });
    }) as typeof fetch;
    const result = await keepAdjust({ ...BASE_INPUT, baseSource: 'base' }, fetchFn);
    expect(result).toEqual({ file: 'src/components/Card.tsx', diff: '+ x', method: 'ast' });
    expect(calls[0].url).toBe('http://127.0.0.1:4318/adjust/keep');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ baseSource: 'base', changes: CHANGES });
  });

  it('surfaces the server error message when keep fails', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: 'src/components/Card.tsx changed since the preview' }, 409)) as unknown as typeof fetch;
    await expect(keepAdjust(BASE_INPUT, fetchFn)).rejects.toThrow(
      'Swipe: adjust keep failed: src/components/Card.tsx changed since the preview',
    );
  });
});

describe('keepDelete', () => {
  it('posts the component to /delete and returns the written file and diff', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return jsonResponse({ file: 'src/screens/ShopScreen.tsx', diff: 'diff --git' });
    }) as unknown as typeof fetch;
    const result = await keepDelete(
      { serverUrl: BASE_INPUT.serverUrl, relativeFile: 'src/components/ProductCard.tsx', name: 'ProductCard', token: 'tok' },
      fetchFn,
    );
    expect(result).toEqual({ file: 'src/screens/ShopScreen.tsx', diff: 'diff --git' });
    expect(calls[0].url).toBe('http://127.0.0.1:4318/delete');
    expect(calls[0].body).toEqual({ relativeFile: 'src/components/ProductCard.tsx', name: 'ProductCard' });
  });

  it('throws the server error message when delete fails', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: 'No parent file renders <Card>.' }, 422)) as unknown as typeof fetch;
    await expect(
      keepDelete({ serverUrl: BASE_INPUT.serverUrl, relativeFile: 'src/Card.tsx', name: 'Card' }, fetchFn),
    ).rejects.toThrow('No parent file renders <Card>.');
  });
});
