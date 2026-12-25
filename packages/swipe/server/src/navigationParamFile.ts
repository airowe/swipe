import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { scanSource } from '../../shared/sourceScanner';
import { missingRouteNote, planExportedParamList, type ImportedParamList } from './navigationParamList';
import { resolveInsideRoot } from './security';
import { applyTextEdits } from './sourceText';

export type ParamFileEdit = { relativeFile: string; target: string; content: string };

export type ParamFileResult = { edit?: ParamFileEdit; note?: string };

type SourceFile = { relativeFile: string; target: string; source: string };

const SUFFIXES = ['.ts', '.tsx', '.d.ts', '/index.ts', '/index.tsx', '/index.d.ts', ''];
const MAX_REEXPORTS = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// tsconfig.json may have comments and trailing commas.
function parseTsconfig(text: string): unknown {
  return JSON.parse(scanSource(text).text.replace(/,(\s*[}\]])/g, '$1'));
}

async function pathAliases(root: string): Promise<Array<{ pattern: string; targets: string[] }>> {
  try {
    const config = parseTsconfig(await readFile(posix.join(root, 'tsconfig.json'), 'utf8'));
    const options = isRecord(config) && isRecord(config.compilerOptions) ? config.compilerOptions : {};
    const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl : '.';
    return Object.entries(isRecord(options.paths) ? options.paths : {}).map(([pattern, targets]) => ({
      pattern,
      targets: (Array.isArray(targets) ? targets : []).filter((item) => typeof item === 'string').map((item) => posix.join(baseUrl, item)),
    }));
  } catch {
    return [];
  }
}

function aliasTargets(source: string, { pattern, targets }: { pattern: string; targets: string[] }): string[] {
  const [prefix, suffix] = pattern.split('*');
  if (suffix === undefined) return source === pattern ? targets : [];
  if (!source.startsWith(prefix) || !source.endsWith(suffix)) return [];
  const matched = source.slice(prefix.length, source.length - suffix.length);
  return targets.map((target) => target.replace('*', () => matched));
}

async function readImported(root: string, fromFile: string, source: string): Promise<SourceFile | null> {
  const bases = source.startsWith('.')
    ? [posix.join(posix.dirname(fromFile), source)]
    : (await pathAliases(root)).flatMap((alias) => aliasTargets(source, alias));
  for (const relativeFile of bases.flatMap((base) => SUFFIXES.map((suffix) => `${base}${suffix}`))) {
    if (relativeFile.split('/').includes('node_modules')) continue;
    const target = await resolveInsideRoot(root, relativeFile);
    const text = target ? await readFile(target, 'utf8').catch(() => null) : null;
    if (target && text !== null) return { relativeFile, target, source: text };
  }
  return null;
}

// Plans the edit that adds the route to a param list the layout imports,
// through files that only re-export it.
export async function planParamFile(input: {
  root: string;
  layoutFile: string;
  paramList: ImportedParamList;
  routeName: string;
}): Promise<ParamFileResult> {
  const { root, paramList, routeName } = input;
  const byHand = { note: missingRouteNote(routeName, paramList.name, paramList.source) };
  let next = paramList;
  let fromFile = input.layoutFile;
  for (let hop = 0; hop < MAX_REEXPORTS; hop += 1) {
    const file = await readImported(root, fromFile, next.source);
    if (!file) return byHand;
    const plan = planExportedParamList(file.source, next.name, routeName);
    if (plan.kind === 'unchanged') return {};
    if (plan.kind === 'manual') return byHand;
    if (plan.kind === 'edit') {
      const { relativeFile, target, source } = file;
      return { edit: { relativeFile, target, content: applyTextEdits(source, [plan.edit]) } };
    }
    next = plan;
    fromFile = file.relativeFile;
  }
  return byHand;
}
