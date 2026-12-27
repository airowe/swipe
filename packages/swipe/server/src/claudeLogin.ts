import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Runner } from './prMode';

export type ClaudeLogin = 'signed-in' | 'signed-out' | 'unknown';

export type ClaudeLoginDeps = {
  run: Runner;
  readFile: (path: string) => string | null;
  env: Record<string, string | undefined>;
};

const CLAUDE_STATUS_TIMEOUT_MS = 10_000;
const CUSTOM_HEADERS = 'ANTHROPIC_CUSTOM_HEADERS';
const LOGIN_SETTING = /ANTHROPIC_(?:API_KEY|AUTH_TOKEN|CUSTOM_HEADERS)|CLAUDE_CODE_(?:OAUTH_TOKEN|USE_)|apiKeyHelper/;

function mentionsLogin(file: string, deps: ClaudeLoginDeps): boolean {
  try {
    return LOGIN_SETTING.test(deps.readFile(file) ?? '');
  } catch {
    return true;
  }
}

function withParents(dir: string): string[] {
  const parent = dirname(dir);
  return parent === dir ? [dir] : [dir, ...withParents(parent)];
}

// `claude auth status` reports a login from custom headers (a gateway such as
// Nexus) or from project settings as signed out, although claude works.
function mayHaveUnreportedLogin(configDir: string, root: string, deps: ClaudeLoginDeps): boolean {
  const projectSettings = withParents(root).flatMap((dir) => [
    join(dir, '.claude', 'settings.json'),
    join(dir, '.claude', 'settings.local.json'),
  ]);
  return (
    Boolean(deps.env[CUSTOM_HEADERS]) ||
    [join(configDir, 'settings.json'), ...projectSettings].some((file) => mentionsLogin(file, deps))
  );
}

export async function claudeLogin(deps: ClaudeLoginDeps, root: string): Promise<ClaudeLogin> {
  const result = await deps.run('claude', ['auth', 'status'], { timeoutMs: CLAUDE_STATUS_TIMEOUT_MS });
  let status: { loggedIn?: unknown; configDirectory?: unknown } | null;
  try {
    status = JSON.parse(result.stdout);
  } catch {
    return 'unknown';
  }
  if (status?.loggedIn === true) return 'signed-in';
  if (status?.loggedIn !== false) return 'unknown';
  const configDir =
    typeof status.configDirectory === 'string'
      ? status.configDirectory
      : (deps.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'));
  return mayHaveUnreportedLogin(configDir, root, deps) ? 'unknown' : 'signed-out';
}
