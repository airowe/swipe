import { describe, expect, it } from 'bun:test';
import { brewCommand, installAdvice, type InstallableTool } from './installAdvice';

const TOOLS: Array<[InstallableTool, string]> = [
  ['cloudflared', 'https://pkg.cloudflare.com'],
  ['gh', 'https://github.com/cli/cli/blob/trunk/docs/install_linux.md'],
  ['whisper-cpp', 'https://github.com/ggml-org/whisper.cpp'],
];

describe('installAdvice', () => {
  it.each(TOOLS)('gives the Homebrew command for %s on macOS', (tool) => {
    expect(brewCommand(tool, 'darwin')).toBe(`brew install ${tool}`);
    expect(installAdvice(tool, 'darwin')).toBe(`Install it with 'brew install ${tool}'`);
  });

  it.each(TOOLS)('points to the install page for %s on Linux', (tool, page) => {
    expect(brewCommand(tool, 'linux')).toBeNull();
    expect(installAdvice(tool, 'linux')).toBe(`Install it from ${page}`);
  });
});
