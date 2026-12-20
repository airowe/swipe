import { describe, expect, it } from 'bun:test';
import manifest from './package.json';

describe('expo-swipe package manifest', () => {
  it('is version 0.4.0', () => {
    expect(manifest.version).toBe('0.4.0');
  });

  it('exposes the Expo entry point alongside the main and babel entries', () => {
    expect(manifest.exports['.']).toBeDefined();
    expect(manifest.exports['./expo']).toEqual({
      types: './dist/client/src/expo.d.ts',
      default: './dist/client/src/expo.js',
    });
    expect(manifest.exports['./babel']).toBeDefined();
  });

  it('treats expo and expo-ai as optional peers', () => {
    expect(manifest.peerDependencies.expo).toBeDefined();
    expect(manifest.peerDependencies['expo-ai']).toBeDefined();
    expect(manifest.peerDependenciesMeta.expo.optional).toBe(true);
    expect(manifest.peerDependenciesMeta['expo-ai'].optional).toBe(true);
    expect(manifest.peerDependencies.react).toBeDefined();
    expect(manifest.peerDependencies['react-native']).toBeDefined();
  });
});
