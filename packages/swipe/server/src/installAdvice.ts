export type InstallableTool = 'cloudflared' | 'gh' | 'whisper-cpp';

const INSTALL_PAGES: Record<InstallableTool, string> = {
  cloudflared: 'https://pkg.cloudflare.com',
  gh: 'https://github.com/cli/cli/blob/trunk/docs/install_linux.md',
  'whisper-cpp': 'https://github.com/ggml-org/whisper.cpp',
};

export function brewCommand(tool: InstallableTool, platform: NodeJS.Platform = process.platform): string | null {
  return platform === 'darwin' ? `brew install ${tool}` : null;
}

export function installAdvice(tool: InstallableTool, platform: NodeJS.Platform = process.platform): string {
  const brew = brewCommand(tool, platform);
  return brew ? `Install it with '${brew}'` : `Install it from ${INSTALL_PAGES[tool]}`;
}
