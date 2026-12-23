import { posix } from 'node:path';
import type { CandidateFile } from '../../shared/app';
import { FENCE } from './extract';
import { repairDuplicateImports } from './importRepair';

export type { CandidateFile } from '../../shared/app';

const FILE_MARKER = /^\s*\/\/\s*file:\s*(\S+)\s*$/;
const CODE_FILE = /\.(tsx?|jsx?)$/;

function normalizeRelative(path: string): string | null {
  let trimmed = path.trim().replace(/\\/g, '/');
  if (trimmed.startsWith('./')) trimmed = trimmed.slice(2);
  if (!trimmed || trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) return null;
  const normalized = posix.normalize(trimmed);
  if (normalized.startsWith('..') || normalized === '.' || normalized.startsWith('/')) return null;
  return normalized;
}

function markerIn(text: string): string | null {
  let found: string | null = null;
  for (const line of text.split('\n')) {
    const match = FILE_MARKER.exec(line);
    if (match) found = match[1];
  }
  return found;
}

function withRepairedImports(file: CandidateFile): CandidateFile {
  return CODE_FILE.test(file.relativeFile) ? { ...file, source: repairDuplicateImports(file.source) } : file;
}

// The files of a model reply, with duplicated imports merged in each code file.
export function parseCandidateFiles(reply: string, defaultRelativeFile: string): CandidateFile[] | string {
  const files = splitCandidateFiles(reply, defaultRelativeFile);
  return typeof files === 'string' ? files : files.map(withRepairedImports);
}

function splitCandidateFiles(reply: string, defaultRelativeFile: string): CandidateFile[] | string {
  const blocks: Array<{ path: string | null; source: string }> = [];
  let previousEnd = 0;
  for (const match of reply.matchAll(FENCE)) {
    const index = match.index ?? 0;
    const before = markerIn(reply.slice(previousEnd, index));
    previousEnd = index + match[0].length;
    let source = match[1].trim();
    let path = before;
    const firstNewline = source.indexOf('\n');
    const firstLine = firstNewline === -1 ? source : source.slice(0, firstNewline);
    const inside = FILE_MARKER.exec(firstLine);
    if (inside) {
      if (!path) path = inside[1];
      source = firstNewline === -1 ? '' : source.slice(firstNewline + 1).trim();
    }
    blocks.push({ path, source });
  }
  const defaultPath = normalizeRelative(defaultRelativeFile);
  if (!defaultPath) return `invalid file path: ${defaultRelativeFile}`;
  if (blocks.length === 0) {
    const source = reply.trim();
    if (!source) return 'reply was empty';
    return [{ relativeFile: defaultPath, source }];
  }
  const anyMarked = blocks.some((block) => block.path !== null);
  if (!anyMarked) {
    if (blocks.length > 1) return `reply has ${blocks.length} code blocks but no "// file: <path>" markers`;
    const { source } = blocks[0];
    if (!source) return 'reply was empty';
    return [{ relativeFile: defaultPath, source }];
  }
  const files: CandidateFile[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    const path = normalizeRelative(block.path ?? defaultPath);
    if (!path) return `invalid file path: ${block.path ?? defaultRelativeFile}`;
    if (seen.has(path)) return `duplicate file in reply: ${path}`;
    seen.add(path);
    if (!block.source) return `empty file in reply: ${path}`;
    files.push({ relativeFile: path, source: block.source });
  }
  return files;
}
