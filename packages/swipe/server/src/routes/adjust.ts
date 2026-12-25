import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { gitDiff, postRoutes, readJsonRequest, sendJson, type ServerContext } from '../http';
import {
  analyzeComponent,
  applyChanges,
  buildAdjustPrompt,
  describeChange,
  mergeDuplicateStyleKeys,
} from '../adjust';
import { extractCode, validateVersion } from '../extract';
import { writeResolvedFile } from '../atomicWrite';
import { resolveSourceFile } from '../security';
import { matchFileFormat } from '../sourceText';
import { countTokenUsage } from '../tokens';
import type { AdjustChange } from '../../../shared/adjust';
import {
  MAX_ALLOWED_IMPORTS,
  MAX_NAME_CHARS,
  MAX_RELATIVE_FILE_CHARS,
  MAX_SIGNATURE_CHARS,
  MAX_SOURCE_CHARS,
} from './fields';

const MAX_ADJUST_CHANGES = 200;

type AdjustBaseRequest = {
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  changes: AdjustChange[];
  baseSource?: string;
};

function parseAdjustInspect(body: unknown): { relativeFile: string; name: string } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  if (typeof record.name !== 'string' || !record.name) return 'name must be a string';
  if (record.name.length > MAX_NAME_CHARS) return 'name is too long';
  return { relativeFile: record.relativeFile, name: record.name };
}

function parseAdjustChanges(value: unknown): AdjustChange[] | string {
  if (!Array.isArray(value)) return 'changes must be an array';
  if (value.length > MAX_ADJUST_CHANGES) return `changes is too long (max ${MAX_ADJUST_CHANGES})`;
  const changes: AdjustChange[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return 'changes entries must be objects';
    const record = entry as Record<string, unknown>;
    if (record.kind === 'style') {
      if (typeof record.styleName !== 'string' || !record.styleName) return 'styleName must be a string';
      if (record.styleName.length > MAX_NAME_CHARS) return 'styleName is too long';
      if (typeof record.property !== 'string' || !record.property) return 'property must be a string';
      if (record.property.length > MAX_NAME_CHARS) return 'property is too long';
      if (typeof record.value !== 'string' && typeof record.value !== 'number') {
        return 'value must be a string or number';
      }
      if (typeof record.value === 'string' && record.value.length > 1000) return 'value is too long';
      changes.push({
        kind: 'style',
        styleName: record.styleName,
        property: record.property,
        value: record.value,
      });
    } else if (record.kind === 'reorder') {
      if (
        !Array.isArray(record.order) ||
        !record.order.every((value) => typeof value === 'number' && Number.isInteger(value))
      ) {
        return 'order must be an array of integers';
      }
      if (record.order.length > 1000) return 'order is too long';
      changes.push({ kind: 'reorder', order: record.order as number[] });
    } else {
      return 'change kind must be style or reorder';
    }
  }
  return changes;
}

function parseAdjustRequest(body: unknown): AdjustBaseRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  if (typeof record.name !== 'string' || !record.name) return 'name must be a string';
  if (record.name.length > MAX_NAME_CHARS) return 'name is too long';
  if (typeof record.signature !== 'string') return 'signature must be a string';
  if (record.signature.length > MAX_SIGNATURE_CHARS) return 'signature is too long';
  if (
    !Array.isArray(record.allowedImports) ||
    record.allowedImports.length > MAX_ALLOWED_IMPORTS ||
    !record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)
  ) {
    return 'allowedImports must contain strings';
  }
  const changes = parseAdjustChanges(record.changes);
  if (typeof changes === 'string') return changes;
  if (record.baseSource !== undefined && typeof record.baseSource !== 'string') {
    return 'baseSource must be a string';
  }
  if (typeof record.baseSource === 'string' && record.baseSource.length > MAX_SOURCE_CHARS) {
    return `baseSource is too long (max ${MAX_SOURCE_CHARS} characters)`;
  }
  return {
    relativeFile: record.relativeFile,
    name: record.name,
    signature: record.signature,
    allowedImports: record.allowedImports as string[],
    changes,
    ...(typeof record.baseSource === 'string' ? { baseSource: record.baseSource } : {}),
  };
}

async function handleAdjustInspect(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const parsed = parseAdjustInspect(body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const resolved = await resolveSourceFile(ctx.root, parsed.relativeFile);
  if (!resolved.ok) {
    sendJson(res, 400, { error: resolved.error });
    return;
  }
  const { target } = resolved;
  let source: string;
  try {
    source = await readFile(target, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${parsed.relativeFile}` });
    return;
  }
  const inspectTokens = await ctx.tokenContextFor(parsed.relativeFile);
  sendJson(res, 200, {
    model: analyzeComponent(source, parsed.name, inspectTokens ?? undefined),
  });
}

async function handleAdjustPreview(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const request = parseAdjustRequest(body);
  if (typeof request === 'string') {
    sendJson(res, 400, { error: request });
    return;
  }
  const resolved = await resolveSourceFile(ctx.root, request.relativeFile);
  if (!resolved.ok) {
    sendJson(res, 400, { error: resolved.error });
    return;
  }
  const { target } = resolved;
  let source: string;
  try {
    source = await readFile(target, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
    return;
  }
  const previewTokens = await ctx.tokenContextFor(request.relativeFile);
  const previewAllowed = previewTokens
    ? [...request.allowedImports, previewTokens.importPath]
    : request.allowedImports;
  const result = applyChanges(source, request.name, request.changes, previewTokens ?? undefined);
  if (result.applied.length === 0) {
    sendJson(res, 200, {
      ok: false,
      baseSource: source,
      source,
      code: null,
      applied: result.applied,
      unsupported: result.unsupported,
    });
    return;
  }
  const check = validateVersion({
    code: result.source,
    name: request.name,
    allowedImports: previewAllowed,
    expectedSignature: request.signature,
    filename: request.relativeFile,
    originalSource: source,
    ...(previewTokens ? { tokenContext: previewTokens } : {}),
  });
  if (!check.ok) {
    sendJson(res, 422, { error: `edit failed checks: ${check.reason}` });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    baseSource: source,
    source: result.source,
    code: check.compiled,
    applied: result.applied,
    unsupported: result.unsupported,
    ...(previewTokens
      ? { tokenModule: { source: previewTokens.importPath, module: previewTokens.module } }
      : {}),
  });
}

async function handleAdjustKeep(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const body = read.body;
  const request = parseAdjustRequest(body);
  if (typeof request === 'string') {
    sendJson(res, 400, { error: request });
    return;
  }
  const resolved = await resolveSourceFile(root, request.relativeFile);
  if (!resolved.ok) {
    sendJson(res, 400, { error: resolved.error });
    return;
  }
  const { target } = resolved;
  let source: string;
  try {
    source = await readFile(target, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
    return;
  }
  if (request.baseSource !== undefined && source !== request.baseSource) {
    sendJson(res, 409, { error: `${request.relativeFile} changed since the preview` });
    return;
  }
  const keepTokens = await ctx.tokenContextFor(request.relativeFile);
  const keepAllowed = keepTokens
    ? [...request.allowedImports, keepTokens.importPath]
    : request.allowedImports;
  const deterministic = applyChanges(source, request.name, request.changes, keepTokens ?? undefined);
  let finalSource = deterministic.source;
  let method: 'ast' | 'nexus' = 'ast';
  if (deterministic.unsupported.length > 0) {
    method = 'nexus';
    const prompt = buildAdjustPrompt({
      name: request.name,
      source: finalSource,
      changes: deterministic.unsupported.map((entry) => entry.change),
      signature: request.signature,
      allowedImports: keepAllowed,
      ...(keepTokens ? { tokenExpressions: keepTokens.expressions } : {}),
    });
    let reply: string;
    try {
      reply = await ctx.ask(prompt, 'adjust');
    } catch (error) {
      sendJson(res, 502, { error: `The model request failed: ${(error as Error).message}` });
      return;
    }
    const code = mergeDuplicateStyleKeys(extractCode(reply), source, request.changes);
    const check = validateVersion({
      code,
      name: request.name,
      allowedImports: keepAllowed,
      expectedSignature: request.signature,
      filename: request.relativeFile,
      originalSource: source,
      ...(keepTokens ? { tokenContext: keepTokens } : {}),
    });
    if (!check.ok) {
      sendJson(res, 422, { error: `The model's edit failed checks: ${check.reason}` });
      return;
    }
    finalSource = matchFileFormat(source, check.source);
  } else {
    const check = validateVersion({
      code: finalSource,
      name: request.name,
      allowedImports: keepAllowed,
      expectedSignature: request.signature,
      filename: request.relativeFile,
      originalSource: source,
      ...(keepTokens ? { tokenContext: keepTokens } : {}),
    });
    if (!check.ok) {
      sendJson(res, 422, { error: `edit failed checks: ${check.reason}` });
      return;
    }
    finalSource = check.source;
  }
  // A model edit can take a minute: the device may have been revoked, and the file edited or replaced by a link.
  if (res.headersSent) return;
  const latest = await resolveSourceFile(root, request.relativeFile);
  const current = latest.ok && latest.target === target ? await readFile(target, 'utf8').catch(() => null) : null;
  if (current !== source) {
    sendJson(res, 409, { error: `${request.relativeFile} changed while the edit was being made` });
    return;
  }
  const prClean = await ctx.checkPrClean([request.relativeFile]);
  try {
    await writeResolvedFile(target, finalSource);
  } catch (error) {
    sendJson(res, 500, { error: `writing ${request.relativeFile} failed: ${(error as Error).message}` });
    return;
  }
  const diff = await gitDiff(root, request.relativeFile);
  if (diff) console.log(diff);
  const tokenUsage = keepTokens ? countTokenUsage(finalSource, keepTokens) : undefined;
  const pr = await ctx.recordPr(prClean, {
    kind: 'adjust',
    component: request.name,
    request: `Style edit: ${request.changes.map((change) => describeChange(change)).join('; ')}`,
    style: 'Style',
    files: [{ relativeFile: request.relativeFile, content: finalSource }],
    ...(tokenUsage ? { tokenUsage } : {}),
    ...(ctx.deviceFor(req) ? { device: ctx.deviceFor(req) } : {}),
  });
  sendJson(res, 200, {
    file: request.relativeFile,
    diff,
    method,
    ...(tokenUsage ? { tokenUsage } : {}),
    ...(pr ? { pullRequest: pr } : {}),
  });
}

export const handle = postRoutes({
  '/adjust/inspect': handleAdjustInspect,
  '/adjust/preview': handleAdjustPreview,
  '/adjust/keep': handleAdjustKeep,
});
