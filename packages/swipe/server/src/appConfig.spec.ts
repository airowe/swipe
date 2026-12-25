import { describe, expect, it } from 'bun:test';
import { analyzeScheme, deriveScheme, planAppJsonSchemeEdit } from './appConfig';

const appJson = `{
  "expo": {
    "name": "My App",
    "slug": "my-app",
    "version": "1.0.0"
  }
}
`;

describe('analyzeScheme', () => {
  it('passes when expo.scheme is set in app.json', () => {
    expect(
      analyzeScheme({
        appJson: `{"expo":{"slug":"my-app","scheme":"myapp"}}`,
        dynamicConfig: null,
        isExpo: true,
      }),
    ).toEqual({ status: 'present', scheme: 'myapp', file: 'app.json' });
  });

  it('passes for a top-level scheme', () => {
    expect(
      analyzeScheme({ appJson: `{"name":"App","slug":"app","scheme":"app"}`, dynamicConfig: null, isExpo: true }),
    ).toEqual({ status: 'present', scheme: 'app', file: 'app.json' });
  });

  it('fails when app.json has no scheme', () => {
    expect(analyzeScheme({ appJson, dynamicConfig: null, isExpo: true })).toEqual({
      status: 'missing',
      reason: 'app.json has no expo.scheme',
      file: 'app.json',
    });
  });

  it('says it cannot tell when a dynamic config is used without a static scheme', () => {
    const result = analyzeScheme({ appJson, dynamicConfig: 'app.config.ts', isExpo: true });
    expect(result).toMatchObject({ status: 'unknown', reason: expect.stringContaining('app.config.ts') });
  });

  it('fails clearly when there is no Expo app config', () => {
    expect(analyzeScheme({ appJson: null, dynamicConfig: null, isExpo: true }).status).toBe('missing');
  });

  it('says it cannot tell for a bare React Native app without a URL scheme', () => {
    const result = analyzeScheme({ appJson: null, dynamicConfig: null, isExpo: false });
    expect(result).toMatchObject({ status: 'unknown', reason: expect.stringContaining('Info.plist') });
  });

  it('passes for a bare React Native app whose Info.plist registers a scheme', () => {
    const plist = `<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>myapp</string></array></dict></array>`;
    expect(
      analyzeScheme({ appJson: null, dynamicConfig: null, isExpo: false, infoPlist: plist }),
    ).toEqual({ status: 'present', scheme: 'myapp', file: 'Info.plist' });
  });
});

describe('deriveScheme', () => {
  it('uses the slug with URL-safe characters', () => {
    expect(deriveScheme(`{"expo":{"name":"My App","slug":"My App 2"}}`)).toBe('myapp2');
    expect(deriveScheme(`{"expo":{"name":"Swipe Shop"}}`)).toBe('swipeshop');
    expect(deriveScheme(`{"expo":{"name":"123 app"}}`)).toBe('app');
    expect(deriveScheme(`not json`)).toBeNull();
  });
});

describe('planAppJsonSchemeEdit', () => {
  it('inserts scheme into the expo object and preserves formatting', () => {
    const result = planAppJsonSchemeEdit(appJson);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.scheme).toBe('myapp');
    expect(result.content).toContain('    "name": "My App",\n    "slug": "my-app",\n    "version": "1.0.0",\n    "scheme": "myapp"\n');
    expect(result.content.startsWith('{\n  "expo": {')).toBe(true);
  });

  it('is idempotent', () => {
    const first = planAppJsonSchemeEdit(appJson);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = planAppJsonSchemeEdit(first.content);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.content).toBe(first.content);
    expect(second.scheme).toBe('myapp');
  });

  it('leaves unparseable app.json to the developer', () => {
    const result = planAppJsonSchemeEdit('{ not json');
    expect(result.ok).toBe(false);
  });
});

describe('an app.json that already has a scheme key', () => {
  it('uses the first scheme of a list and leaves the file alone', () => {
    const source = `{"expo":{"slug":"my-app","scheme":["shop","shop-dev"]}}`;
    expect(analyzeScheme({ appJson: source, dynamicConfig: null, isExpo: true })).toEqual({
      status: 'present',
      scheme: 'shop',
      file: 'app.json',
    });
    expect(planAppJsonSchemeEdit(source)).toEqual({ ok: true, content: source, scheme: 'shop' });
  });

  it.each([['""'], ['[]'], ['null'], ['42']])('does not add a second scheme key next to %s', (value) => {
    const result = planAppJsonSchemeEdit(`{"expo":{"slug":"my-app","scheme":${value}}}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.manual).toContain('expo.scheme');
  });

  it('writes CRLF into a CRLF file', () => {
    const result = planAppJsonSchemeEdit(appJson.replace(/\n/g, '\r\n'));
    if (!result.ok) throw new Error(result.manual);
    expect(result.content.replace(/\r\n/g, '')).not.toContain('\n');
    expect(JSON.parse(result.content).expo.scheme).toBe('myapp');
  });
});
